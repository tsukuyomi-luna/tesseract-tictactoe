import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";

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

const AttachmentSchema = v.variant("role", [
	v.object({ role: v.literal("pending") }),
	v.object({ role: v.literal("player"), seat: v.picklist([0, 1]) }),
	v.object({ role: v.literal("spectator") }),
]);
type Attachment = v.InferOutput<typeof AttachmentSchema>;

/** 合言葉ごとに1つ作られ、盤面・席・接続を持つ部屋。 */
export class GameRoom extends DurableObject<Env> {
	#room: Room | null;
	readonly #rates = new WeakMap<WebSocket, { startedAt: number; count: number }>();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		const stored = ctx.storage.kv.get(STORAGE_KEY);
		this.#room = stored === undefined ? null : restoreRoom(v.parse(RoomRecordSchema, stored));
		// 生存確認の ping は DO を起こさずにランタイムが応答する。
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
	}

	override async fetch(): Promise<Response> {
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({ role: "pending" } satisfies Attachment);
		await this.#keepAlive();
		return new Response(null, { status: 101, webSocket: client });
	}

	override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
		const message = this.#readMessage(ws, data);
		if (message == null) return;

		const attachment = attachmentOf(ws);
		if (message.type === "join") {
			if (attachment.role !== "pending") {
				ws.close(1008, "Already joined.");
				return;
			}
			this.#join(ws, message);
			return;
		}
		if (attachment.role === "pending") {
			ws.close(1008, "Join first.");
			return;
		}
		if (message.type === "leave") {
			this.#leave(ws, attachment);
			return;
		}
		if (attachment.role !== "player") {
			this.#send(ws, { type: "rejected", reason: "not-a-player", room: this.#view() });
			return;
		}
		try {
			this.#update(this.#act(this.#current(), attachment.seat, message));
		} catch (error) {
			if (!(error instanceof RoomRuleError)) throw error;
			this.#send(ws, { type: "rejected", reason: error.reason, room: this.#view() });
		}
	}

	override async webSocketClose(ws: WebSocket): Promise<void> {
		// 閉じた接続を在室数から外してから、残りの参加者へ知らせる。
		ws.serializeAttachment({ role: "pending" } satisfies Attachment);
		this.#broadcast();
		await this.#keepAlive();
	}

	override async alarm(): Promise<void> {
		if (this.ctx.getWebSockets().length > 0) {
			await this.#keepAlive();
			return;
		}
		this.#room = null;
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

	#join(ws: WebSocket, message: Extract<ClientMessage, { type: "join" }>): void {
		const room = this.#room ?? createRoom(message.size);
		const resumedSeat = message.token == null ? null : seatWithToken(room.record, message.token);

		if (message.token != null && resumedSeat != null) {
			for (const other of this.#socketsOf(resumedSeat))
				detach(other, CLOSE_CODES.seatTakenOver, "Seat resumed elsewhere.");
			this.#welcomePlayer(ws, room, resumedSeat, message.token, true);
			return;
		}

		const token = crypto.randomUUID();
		const claimed = claimSeat(room, token);
		if (claimed != null) {
			this.#welcomePlayer(ws, claimed.room, claimed.seat, token, false);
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
		seat: SeatIndex,
		token: string,
		resumed: boolean,
	): void {
		ws.serializeAttachment({ role: "player", seat } satisfies Attachment);
		this.#update(room, ws);
		this.#send(ws, { type: "welcome", role: "player", seat, token, resumed, room: this.#view() });
	}

	#leave(ws: WebSocket, attachment: Attachment): void {
		detach(ws, CLOSE_CODES.left, "Left the room.");
		if (attachment.role === "player") this.#update(releaseSeat(this.#current(), attachment.seat));
		else this.#broadcast();
	}

	#act(room: Room, seat: SeatIndex, message: ClientMessage): Room {
		switch (message.type) {
			case "move":
				return playMove(room, seat, message.cell, message.ply);
			case "rematch":
				return voteRematch(room, seat);
			case "join":
			case "leave":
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
			if (ws !== except && attachmentOf(ws).role !== "pending") this.#send(ws, message);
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
	ws.serializeAttachment({ role: "pending" } satisfies Attachment);
	ws.close(code, reason);
}

function attachmentOf(ws: WebSocket): Attachment {
	return v.parse(AttachmentSchema, ws.deserializeAttachment());
}
