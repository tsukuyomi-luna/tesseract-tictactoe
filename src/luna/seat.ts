import { createGame, play } from "../domain/game.js";
import type { Game } from "../domain/game.js";
import type { ClientMessage, RoomView, SeatIndex, ServerMessage } from "../worker/protocol.ts";
import { parseServerMessage } from "../worker/server-message.ts";
import { authorization, endpoint } from "./settings.ts";

const PING_INTERVAL_MS = 20_000;
const SILENCE_LIMIT_MS = 50_000;
/** 窓口は、接続が切れたルナの席を60秒残す。 */
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 16_000];
/** CLOSE_CODES のうち、つなぎ直しても席に戻れないもの。 */
const FINAL_CODES = new Set([1008, 4001, 4002, 4003, 4004]);

/** 呼ばれた部屋の席。切れたら席トークンで戻り、戻れなくなれば `onGone` を呼ぶ。 */
export class Seat {
	readonly #callId: string;
	readonly #onChange: () => void;
	readonly #onGone: (reason: string) => void;
	#socket: WebSocket | null = null;
	#token: string | null = null;
	#attempt = 0;
	#gone = false;
	index: SeatIndex | null = null;
	room: RoomView | null = null;
	rejection: string | null = null;
	/** 席に着き直すたびに増える。送った手が届いたか分からなくなったことを知るために使う。 */
	arrivals = 0;

	constructor(callId: string, onChange: () => void, onGone: (reason: string) => void) {
		this.#callId = callId;
		this.#onChange = onChange;
		this.#onGone = onGone;
		this.#connect();
	}

	get game(): Game {
		const { size, moves } = this.#seated().room;
		return moves.reduce((game, cell) => play(game, cell), createGame(size));
	}

	get mine() {
		const { room, index } = this.#seated();
		return room.seats[index];
	}

	get opponent() {
		const { room, index } = this.#seated();
		return room.seats[index === 0 ? 1 : 0];
	}

	send(message: ClientMessage): void {
		if (this.#socket?.readyState !== WebSocket.OPEN)
			throw new Error("部屋につなぎ直している。少し待ってからもう一度");
		this.rejection = null;
		this.#socket.send(JSON.stringify(message));
	}

	#seated() {
		if (this.room == null || this.index == null) throw new Error("まだ席に着いていない");
		return { room: this.room, index: this.index };
	}

	#connect(): void {
		const socket = new WebSocket(endpoint(`/api/luna/calls/${this.#callId}`), {
			headers: authorization(),
		});
		this.#socket = socket;
		let heardAt = Date.now();
		const heartbeat = setInterval(() => {
			if (Date.now() - heardAt > SILENCE_LIMIT_MS) socket.close();
			else if (socket.readyState === WebSocket.OPEN) socket.send("ping");
		}, PING_INTERVAL_MS);

		socket.addEventListener("open", () => {
			// 部屋はもうあるので、盤の大きさは使われない。
			this.send({ type: "join", size: 4, token: this.#token });
		});
		socket.addEventListener("message", ({ data }) => {
			heardAt = Date.now();
			if (data !== "pong") this.#receive(parseServerMessage(String(data)));
		});
		// 失敗の詳細は続けて届く close で扱う。
		socket.addEventListener("error", () => {});
		socket.addEventListener("close", ({ code }) => {
			clearInterval(heartbeat);
			this.#reconnect(code);
		});
	}

	#receive(message: ServerMessage): void {
		this.room = message.room;
		if (message.type === "welcome" && message.role === "player") {
			this.#attempt = 0;
			this.arrivals += 1;
			this.index = message.seat;
			this.#token = message.token;
		}
		if (message.type === "rejected") this.rejection = message.reason;
		this.#onChange();
	}

	#reconnect(code: number): void {
		if (this.#gone) return;
		// 一度も座れていなければ、呼び出しが終わっている見込みが高い。
		const limit = this.index == null ? 2 : RECONNECT_DELAYS_MS.length;
		if (FINAL_CODES.has(code) || this.#attempt >= limit) {
			this.#gone = true;
			this.#onGone(`部屋との接続が終わった（${code}）`);
			return;
		}
		setTimeout(() => this.#connect(), RECONNECT_DELAYS_MS[this.#attempt]);
		this.#attempt += 1;
	}
}
