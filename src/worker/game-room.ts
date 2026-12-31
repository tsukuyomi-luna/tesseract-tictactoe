import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";

import { CALLER_HEADER, LUNA_CALL_HEADER } from "./luna-access.ts";
import { DESK_NAME, LEASE_MS, RECONNECT_MS } from "./luna-desk.ts";
import { activeCallId, isLunaSeat, LunaVisitSchema, viewOfVisit } from "./luna-visit.ts";
import type { LunaVisit } from "./luna-visit.ts";
import { CLOSE_CODES, ClientMessageSchema, MAX_MESSAGE_BYTES } from "./protocol.ts";
import type { ClientMessage, RoomView, SeatIndex, ServerMessage } from "./protocol.ts";
import {
	claimSeat,
	createRoom,
	markOf,
	playMove,
	releaseSeat,
	restoreRoom,
	RoomRecordSchema,
	RoomRuleError,
	SEATS,
	seatWithToken,
	voteRematch,
} from "./room-rules.ts";
import type { Room } from "./room-rules.ts";

/** 端末のスリープや回線の切り替えから戻るまで、席と盤面を残しておく時間。 */
export const ROOM_IDLE_TTL_MS = 60 * 60 * 1000;
/** 2人の対局と配信の見物に足り、1部屋への同時接続を抑えられる人数。 */
export const MAX_SPECTATORS = 16;
/** 人の操作では届かない頻度だけを切る。 */
const RATE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 20;

const STORAGE_KEY = "room";
const VISIT_KEY = "luna";

const AttachmentSchema = v.variant("role", [
	v.object({
		role: v.literal("pending"),
		caller: v.optional(v.string(), ""),
		lunaCall: v.optional(v.nullable(v.string()), null),
	}),
	v.object({
		role: v.literal("player"),
		seat: v.picklist([0, 1]),
		caller: v.optional(v.string(), ""),
	}),
	v.object({ role: v.literal("detached") }),
	v.object({ role: v.literal("spectator") }),
]);
type Attachment = v.InferOutput<typeof AttachmentSchema>;

/** 合言葉ごとに1つ作られ、盤面・席・接続を持つ部屋。 */
export class GameRoom extends DurableObject<Env> {
	#room: Room | null;
	#visit: LunaVisit | null;
	readonly #rates = new WeakMap<WebSocket, { startedAt: number; count: number }>();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const stored = ctx.storage.kv.get(STORAGE_KEY);
		this.#room = stored === undefined ? null : restoreRoom(v.parse(RoomRecordSchema, stored));
		const visit = ctx.storage.kv.get(VISIT_KEY);
		this.#visit = visit === undefined ? null : v.parse(LunaVisitSchema, visit);
		// 生存確認の ping は DO を起こさずにランタイムが応答する。
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	override async fetch(request: Request): Promise<Response> {
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({
			role: "pending",
			caller: request.headers.get(CALLER_HEADER) ?? "",
			lunaCall: request.headers.get(LUNA_CALL_HEADER),
		} satisfies Attachment);
		await this.#keepAlive();
		return new Response(null, { status: 101, webSocket: client });
	}

	override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
		const message = this.#readMessage(ws, data);
		if (message == null) return;

		const attachment = attachmentOf(ws);
		if (attachment.role === "detached") return;
		if (message.type === "join") {
			if (attachment.role !== "pending") {
				ws.close(1008, "Already joined.");
				return;
			}
			if (attachment.lunaCall == null) await this.#join(ws, message, attachment.caller);
			else await this.#seatLuna(ws, attachment.lunaCall, message.token);
			return;
		}
		if (attachment.role === "pending") {
			ws.close(1008, "Join first.");
			return;
		}
		if (message.type === "leave") {
			await this.#leave(ws, attachment);
			return;
		}
		if (attachment.role !== "player") {
			this.#send(ws, { type: "rejected", reason: "not-a-player", room: this.#view() });
			return;
		}
		if (message.type === "call-luna") {
			await this.#callLuna(ws, attachment.seat, attachment.caller);
			return;
		}
		if (message.type === "say") {
			this.#say(ws, attachment.seat, message.text);
			return;
		}
		try {
			this.#update(this.#act(this.#current(), attachment.seat, message));
		} catch (error) {
			if (!(error instanceof RoomRuleError)) throw error;
			this.#send(ws, { type: "rejected", reason: error.reason, room: this.#view() });
			return;
		}
		if (isLunaSeat(this.#visit, attachment.seat))
			await this.#desk().extend(this.#visit.callId, LEASE_MS);
	}

	override async webSocketClose(ws: WebSocket): Promise<void> {
		const attachment = attachmentOf(ws);
		// 閉じた接続を在室数から外してから、残りの参加者へ知らせる。
		ws.serializeAttachment({ role: "detached" } satisfies Attachment);
		this.#broadcast();
		await this.#keepAlive();

		if (
			attachment.role === "player" &&
			isLunaSeat(this.#visit, attachment.seat) &&
			this.#socketsOf(attachment.seat).length === 0
		)
			await this.#desk().extend(this.#visit.callId, RECONNECT_MS);
	}

	/** 呼び出しの窓口が期限切れを知らせる。来ていなければ来られなかったことにし、席にいれば空ける。 */
	endLunaVisit(callId: string): void {
		const visit = this.#visit;
		if (activeCallId(visit) !== callId) return;
		if (visit?.state !== "seated") {
			this.#setVisit({ state: "missed" });
			this.#broadcast();
			return;
		}
		for (const ws of this.#socketsOf(visit.seat))
			detach(ws, CLOSE_CODES.callEnded, "The call has ended.");
		this.#setVisit({ state: "left", remark: visit.remark });
		this.#update(releaseSeat(this.#current(), visit.seat));
	}

	override async alarm(): Promise<void> {
		if (this.ctx.getWebSockets().length > 0) {
			await this.#keepAlive();
			return;
		}
		this.#room = null;
		this.#visit = null;
		await this.ctx.storage.deleteAll();
	}

	#readMessage(ws: WebSocket, data: string | ArrayBuffer): ClientMessage | null {
		if (typeof data !== "string") {
			ws.close(1003, "Text messages only.");
			return null;
		}
		if (new TextEncoder().encode(data).byteLength > MAX_MESSAGE_BYTES) {
			ws.close(1009, "Message too large.");
			return null;
		}
		if (!this.#withinRate(ws)) {
			ws.close(1008, "Too many messages.");
			return null;
		}
		let json: unknown;
		try {
			json = JSON.parse(data);
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			ws.close(1008, "Malformed JSON.");
			return null;
		}
		const parsed = v.safeParse(ClientMessageSchema, json);
		if (!parsed.success) {
			ws.close(1008, "Invalid message.");
			return null;
		}
		return parsed.output;
	}

	#withinRate(ws: WebSocket): boolean {
		const now = Date.now();
		const rate = this.#rates.get(ws);
		if (rate === undefined || now - rate.startedAt >= RATE_WINDOW_MS) {
			this.#rates.set(ws, { startedAt: now, count: 1 });
			return true;
		}
		rate.count += 1;
		return rate.count <= MAX_MESSAGES_PER_WINDOW;
	}

	async #join(
		ws: WebSocket,
		message: Extract<ClientMessage, { type: "join" }>,
		caller: string,
	): Promise<void> {
		const room = this.#room ?? createRoom(message.size);
		const resumedSeat = message.token == null ? null : seatWithToken(room.record, message.token);

		if (message.token != null && resumedSeat != null) {
			for (const other of this.#socketsOf(resumedSeat))
				detach(other, CLOSE_CODES.seatTakenOver, "Seat resumed elsewhere.");
			this.#welcomePlayer(ws, room, { seat: resumedSeat, token: message.token, caller }, true);
			return;
		}

		const token = crypto.randomUUID();
		const claimed = claimSeat(room, token);
		if (claimed != null) {
			// 人が座ったら、呼び出し中のルナは来なくてよい。
			const callId = activeCallId(this.#visit);
			if (this.#visit?.state !== "seated") this.#setVisit(null);
			this.#welcomePlayer(ws, claimed.room, { seat: claimed.seat, token, caller }, false);
			if (this.#visit == null && callId != null) await this.#desk().finish(callId);
			return;
		}

		if (this.#spectatorCount() >= MAX_SPECTATORS) {
			ws.close(CLOSE_CODES.roomFull, "Room is full.");
			return;
		}
		ws.serializeAttachment({ role: "spectator" } satisfies Attachment);
		this.#update(room);
		this.#send(ws, { type: "welcome", role: "spectator", room: this.#view() });
	}

	#welcomePlayer(
		ws: WebSocket,
		room: Room,
		{ seat, token, caller }: { seat: SeatIndex; token: string; caller: string },
		resumed: boolean,
	): void {
		ws.serializeAttachment({ role: "player", seat, caller } satisfies Attachment);
		this.#update(room, ws);
		this.#send(ws, { type: "welcome", role: "player", seat, token, resumed, room: this.#view() });
	}

	async #leave(ws: WebSocket, attachment: Attachment): Promise<void> {
		detach(ws, CLOSE_CODES.left, "Left the room.");
		if (attachment.role !== "player") {
			this.#broadcast();
			return;
		}
		const visit = this.#visit;
		const lunaLeft = isLunaSeat(visit, attachment.seat);
		if (lunaLeft) this.#setVisit({ state: "left", remark: visit.remark });
		else if (visit?.state === "calling") this.#setVisit(null);
		this.#update(releaseSeat(this.#current(), attachment.seat));

		if (lunaLeft || visit?.state === "calling") await this.#desk().finish(visit.callId);
	}

	/** 空いた席の相手としてルナを呼ぶ。窓口の返事を待つ間も、部屋には呼び出し中と知らせる。 */
	async #callLuna(ws: WebSocket, seat: SeatIndex, caller: string): Promise<void> {
		if (this.#visit?.state === "calling") return;
		if (this.#current().record.tokens[seat === 0 ? 1 : 0] != null) {
			this.#send(ws, { type: "rejected", reason: "luna-unavailable", room: this.#view() });
			return;
		}

		const callId = crypto.randomUUID();
		this.#setVisit({ state: "calling", callId });
		this.#broadcast();
		let accepted = false;
		try {
			const answer = await this.#desk().request({ callId, roomId: this.ctx.id.toString(), caller });
			accepted = answer === "available";
		} finally {
			if (!accepted && activeCallId(this.#visit) === callId) {
				this.#setVisit(null);
				this.#broadcast();
			}
		}
		if (!accepted) {
			if (ws.readyState === WebSocket.OPEN)
				this.#send(ws, { type: "rejected", reason: "luna-unavailable", room: this.#view() });
			return;
		}
		// 返事を待つ間に席が埋まるか無人になっていれば、呼び出しを取り下げる。
		if (activeCallId(this.#visit) !== callId) await this.#desk().finish(callId);
	}

	async #seatLuna(ws: WebSocket, callId: string, token: string | null): Promise<void> {
		const visit = this.#visit;
		if (activeCallId(visit) !== callId) {
			ws.close(CLOSE_CODES.callEnded, "The call has ended.");
			return;
		}
		const room = this.#current();
		if (visit?.state === "seated") {
			if (token == null || seatWithToken(room.record, token) !== visit.seat) {
				ws.close(1008, "The seat is taken.");
				return;
			}
			for (const other of this.#socketsOf(visit.seat))
				detach(other, CLOSE_CODES.seatTakenOver, "Seat resumed elsewhere.");
			this.#welcomePlayer(ws, room, { seat: visit.seat, token, caller: "" }, true);
		} else {
			const newToken = crypto.randomUUID();
			const claimed = claimSeat(room, newToken);
			if (claimed == null) {
				ws.close(CLOSE_CODES.roomFull, "Room is full.");
				return;
			}
			const { seat } = claimed;
			this.#setVisit({ state: "seated", callId, seat, remark: null });
			this.#welcomePlayer(ws, claimed.room, { seat, token: newToken, caller: "" }, false);
		}
		await this.#desk().extend(callId, LEASE_MS);
	}

	/** ひとことを出せるのは、席に着いているルナだけ。 */
	#say(ws: WebSocket, seat: SeatIndex, text: string | null): void {
		if (!isLunaSeat(this.#visit, seat)) {
			ws.close(1008, "Only Luna can speak.");
			return;
		}
		this.#setVisit({ ...this.#visit, remark: text });
		this.#broadcast();
	}

	#setVisit(visit: LunaVisit | null): void {
		this.#visit = visit;
		if (visit == null) this.ctx.storage.kv.delete(VISIT_KEY);
		else this.ctx.storage.kv.put(VISIT_KEY, visit);
	}

	#desk() {
		return this.env.LUNA_DESK.getByName(DESK_NAME);
	}

	#act(room: Room, seat: SeatIndex, message: ClientMessage): Room {
		switch (message.type) {
			case "move":
				return playMove(room, seat, message.cell, message.ply);
			case "rematch":
				return voteRematch(room, seat);
			case "join":
			case "leave":
			case "call-luna":
			case "say":
				throw new Error(`Message ${message.type} is handled before game actions.`);
			default: {
				const unexpected: never = message;
				throw new Error(`Unexpected message: ${JSON.stringify(unexpected)}.`);
			}
		}
	}

	/** 状態を保存し、指定した接続以外の参加者へ配る。指定した接続には呼び出し側が welcome を送る。 */
	#update(room: Room, except?: WebSocket): void {
		this.#room = room;
		this.ctx.storage.kv.put(STORAGE_KEY, room.record);
		this.#broadcast(except);
	}

	#broadcast(except?: WebSocket): void {
		if (this.#room == null) return;
		const message: ServerMessage = { type: "room", room: this.#view() };
		for (const ws of this.ctx.getWebSockets()) {
			if (ws !== except && isJoined(ws)) this.#send(ws, message);
		}
	}

	#send(ws: WebSocket, message: ServerMessage): void {
		ws.send(JSON.stringify(message));
	}

	#view(): RoomView {
		const { record } = this.#current();
		const [first, second] = SEATS.map((seat) => ({
			mark: markOf(record, seat),
			claimed: record.tokens[seat] != null,
			connected: this.#socketsOf(seat).length > 0,
			wantsRematch: record.rematch[seat],
		}));
		return {
			size: record.size,
			round: record.round,
			moves: record.moves,
			seats: [first, second],
			spectators: this.#spectatorCount(),
			luna: viewOfVisit(this.#visit),
		};
	}

	#current(): Room {
		if (this.#room == null) throw new Error("Room has not been created.");
		return this.#room;
	}

	#socketsOf(seat: SeatIndex): WebSocket[] {
		return this.ctx.getWebSockets().filter((ws) => {
			const attachment = attachmentOf(ws);
			return attachment.role === "player" && attachment.seat === seat;
		});
	}

	#spectatorCount(): number {
		return this.ctx.getWebSockets().filter((ws) => attachmentOf(ws).role === "spectator").length;
	}

	/** 最後の接続から一定時間後に部屋を消す。接続が残っていれば alarm で延長する。 */
	async #keepAlive(): Promise<void> {
		await this.ctx.storage.setAlarm(Date.now() + ROOM_IDLE_TTL_MS);
	}
}

/** 在室数と配信の対象から外してから閉じる。 */
function detach(ws: WebSocket, code: number, reason: string): void {
	ws.serializeAttachment({ role: "detached" } satisfies Attachment);
	ws.close(code, reason);
}

function isJoined(ws: WebSocket): boolean {
	const { role } = attachmentOf(ws);
	return role === "player" || role === "spectator";
}

function attachmentOf(ws: WebSocket): Attachment {
	return v.parse(AttachmentSchema, ws.deserializeAttachment());
}
