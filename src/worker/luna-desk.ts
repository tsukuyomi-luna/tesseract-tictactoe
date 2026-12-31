import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";

import type { LunaAvailability } from "./protocol.ts";

/** 呼び出しの窓口は全体で1つだけ置き、同時に1局しか受けないことをここで保証する。 */
export const DESK_NAME = "luna";

/** ホストは20秒ごとに ping を送る。2回続けて届かなければ、つながっていないとみなす。 */
const HOST_SILENCE_MS = 60_000;
/** ホストが呼び出しを受け取ったと返すまで。 */
const ACKNOWLEDGE_MS = 15_000;
/** 受け取ってからルナが席に着くまで。 */
const ARRIVE_MS = 150_000;
/** 席に着いてからと、ルナが一手指してから、次の一手まで。相手の長考を含む。 */
export const LEASE_MS = 15 * 60_000;
/** ルナの接続が切れてから、同じ席に戻るまで。 */
export const RECONNECT_MS = 60_000;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const ACTIVE_KEY = "active";
const LEDGER_KEY = "ledger";

const LimitSchema = v.pipe(v.string(), v.digits(), v.toNumber(), v.maxValue(100));
/** 受ける回数の上限。ホストが接続するときに決める。 */
const HostTermsSchema = v.object({ daily: LimitSchema, perCaller: LimitSchema });

const HostAttachmentSchema = v.strictObject({
	daily: v.number(),
	perCaller: v.number(),
	connectedAt: v.number(),
});
const HostMessageSchema = v.strictObject({ type: v.literal("ringing"), callId: v.string() });

const ActiveSchema = v.strictObject({
	callId: v.string(),
	roomId: v.string(),
	deadline: v.number(),
});
type ActiveCall = v.InferOutput<typeof ActiveSchema>;

const LedgerSchema = v.strictObject({
	day: v.string(),
	total: v.number(),
	callers: v.record(v.string(), v.number()),
});
type Ledger = v.InferOutput<typeof LedgerSchema>;

export type LunaCall = { callId: string; roomId: string; caller: string };

/** ルナを呼び出す窓口。ホストの接続、進行中の1件、その日の回数を持つ。 */
export class LunaDesk extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	/** ホストを受け入れる。古い接続が残っていれば新しい方に替える。 */
	override fetch(request: Request): Response {
		const terms = v.safeParse(
			HostTermsSchema,
			Object.fromEntries(new URL(request.url).searchParams),
		);
		if (!terms.success) return new Response("Invalid limits.", { status: 400 });

		for (const previous of this.ctx.getWebSockets()) previous.close(1000, "Replaced.");
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({ ...terms.output, connectedAt: Date.now() });
		return new Response(null, { status: 101, webSocket: client });
	}

	override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
		const message = v.safeParse(v.pipe(v.string(), v.parseJson(), HostMessageSchema), data);
		if (!message.success) {
			ws.close(1008, "Invalid message.");
			return;
		}
		await this.extend(message.output.callId, ARRIVE_MS);
	}

	availability(caller: string): LunaAvailability {
		const host = this.#host();
		if (host == null) return "offline";
		if (this.#active() != null) return "busy";
		const ledger = this.#ledger();
		if (ledger.total >= host.terms.daily) return "daily-limit";
		if ((ledger.callers[caller] ?? 0) >= host.terms.perCaller) return "caller-limit";
		return "available";
	}

	/** 受けられれば回数を数えてホストへ知らせ、`available` を返す。 */
	async request({ callId, roomId, caller }: LunaCall): Promise<LunaAvailability> {
		const availability = this.availability(caller);
		const host = this.#host();
		if (availability !== "available" || host == null) return availability;

		const ledger = this.#ledger();
		this.ctx.storage.kv.put(LEDGER_KEY, {
			...ledger,
			total: ledger.total + 1,
			callers: { ...ledger.callers, [caller]: (ledger.callers[caller] ?? 0) + 1 },
		} satisfies Ledger);
		await this.#hold({ callId, roomId, deadline: Date.now() + ACKNOWLEDGE_MS });
		host.socket.send(JSON.stringify({ type: "call", callId }));
		return "available";
	}

	/** 呼び出しが続いていれば、呼ばれた部屋の Durable Object の ID を返す。 */
	roomOf(callId: string): string | null {
		const active = this.#active();
		return active?.callId === callId ? active.roomId : null;
	}

	async extend(callId: string, durationMs: number): Promise<void> {
		const active = this.#active();
		if (active?.callId !== callId) return;
		await this.#hold({ ...active, deadline: Date.now() + durationMs });
	}

	async finish(callId: string): Promise<void> {
		if (this.#active()?.callId !== callId) return;
		this.ctx.storage.kv.delete(ACTIVE_KEY);
		await this.ctx.storage.deleteAlarm();
	}

	/** 期限までに来なかったか、戻らなかった呼び出しを終わらせる。 */
	override async alarm(): Promise<void> {
		const active = this.#active();
		if (active == null) return;
		if (Date.now() < active.deadline) {
			await this.ctx.storage.setAlarm(active.deadline);
			return;
		}
		const room = this.env.ROOMS.get(this.env.ROOMS.idFromString(active.roomId));
		await room.endLunaVisit(active.callId);
		await this.finish(active.callId);
	}

	async #hold(active: ActiveCall): Promise<void> {
		this.ctx.storage.kv.put(ACTIVE_KEY, active);
		await this.ctx.storage.setAlarm(active.deadline);
	}

	#active(): ActiveCall | null {
		const stored = this.ctx.storage.kv.get(ACTIVE_KEY);
		return stored === undefined ? null : v.parse(ActiveSchema, stored);
	}

	#ledger(): Ledger {
		const day = new Date(Date.now() + JST_OFFSET_MS).toISOString().slice(0, 10);
		const stored = this.ctx.storage.kv.get(LEDGER_KEY);
		const ledger = stored === undefined ? null : v.parse(LedgerSchema, stored);
		return ledger?.day === day ? ledger : { day, total: 0, callers: {} };
	}

	/** 通信が黙って途切れた接続を除くため、最後の ping の時刻を確かめる。 */
	#host() {
		for (const socket of this.ctx.getWebSockets()) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			const terms = v.parse(HostAttachmentSchema, socket.deserializeAttachment());
			const heardAt =
				this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? terms.connectedAt;
			if (Date.now() - heardAt <= HOST_SILENCE_MS) return { socket, terms };
		}
		return null;
	}
}
