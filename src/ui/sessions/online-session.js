import { createGame, play } from "../../domain/game.js";

/**
 * @typedef {import('../../domain/game.js').Game} Game
 * @typedef {import('../../worker/protocol.ts').RoomView} RoomView
 * @typedef {import('../../worker/protocol.ts').ServerMessage} ServerMessage
 * @typedef {import('../../worker/protocol.ts').ClientMessage} ClientMessage
 * @typedef {import('../../worker/protocol.ts').RejectReason} RejectReason
 * @typedef {'connecting' | 'open' | 'reconnecting' | 'offline' | 'full' | 'taken-over' | 'left'} ConnectionStatus
 */

/** 席を離れたまま放置されないよう、指数的に間隔を空けて数回だけ自動で再接続する。 */
const RECONNECT_DELAYS_MS = Object.freeze([1000, 2000, 4000, 8000]);
/** 通信経路の途中で無通信の接続が切られないよう、短い間隔で生存確認を送る。 */
const HEARTBEAT_INTERVAL_MS = 25_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
/** サーバーの close code（src/worker/protocol.ts の CLOSE_CODES）と対応させる。 */
/** @type {ReadonlyMap<number, ConnectionStatus>} */
const FINAL_CLOSE_STATUS = new Map([
	[4001, "full"],
	[4002, "taken-over"],
	[4003, "left"],
]);
const SERVER_MESSAGE_TYPES = Object.freeze(["welcome", "room", "rejected"]);
const SEAT_KEY_PREFIX = "tesseract-tictactoe/seat/";

/**
 * 合言葉の部屋に WebSocket でつなぎ、サーバーが配る盤面を手元で再生する。
 *
 * @param {{passphrase: string, size: 3 | 4}} options 合言葉は正規化済みのもの
 * @param {() => void} onChange
 */
export function startOnlineSession({ passphrase, size }, onChange) {
	const seatKey = SEAT_KEY_PREFIX + passphrase;
	/** @type {WebSocket | null} */
	let socket = null;
	/** @type {ConnectionStatus} */
	let status = "connecting";
	/** @type {'player' | 'spectator' | null} */
	let role = null;
	/** @type {0 | 1 | null} */
	let seat = null;
	/** @type {RoomView | null} */
	let room = null;
	let game = createGame(size);
	let movePending = false;
	/** @type {RejectReason | null} */
	let rejection = null;
	let attempt = 0;
	/** @type {number | undefined} */
	let retryTimer;
	/** @type {number | undefined} */
	let heartbeatTimer;
	/** @type {number | undefined} */
	let pongTimer;

	function connect() {
		window.clearTimeout(retryTimer);
		const url = new URL(`/api/rooms/${encodeURIComponent(passphrase)}`, location.href);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const current = new WebSocket(url);
		socket = current;

		current.addEventListener("open", () => {
			send({ type: "join", size, token: localStorage.getItem(seatKey) });
			heartbeatTimer = window.setInterval(() => {
				current.send("ping");
				pongTimer = window.setTimeout(() => current.close(), HEARTBEAT_TIMEOUT_MS);
			}, HEARTBEAT_INTERVAL_MS);
		});
		current.addEventListener("message", (event) => {
			if (event.data === "pong") {
				window.clearTimeout(pongTimer);
				return;
			}
			if (typeof event.data !== "string") throw new TypeError("Expected a text message.");
			/** @type {unknown} */
			const message = JSON.parse(event.data);
			if (!isServerMessage(message)) throw new TypeError("Unexpected message from the room.");
			receive(message);
		});
		current.addEventListener("close", (event) => {
			window.clearInterval(heartbeatTimer);
			window.clearTimeout(pongTimer);
			if (socket !== current) return;
			socket = null;
			movePending = false;
			handleClose(event.code);
		});
	}

	/** @param {number} code */
	function handleClose(code) {
		const final = FINAL_CLOSE_STATUS.get(code);
		if (final !== undefined) {
			status = final;
			if (final === "left") localStorage.removeItem(seatKey);
		} else if (attempt < RECONNECT_DELAYS_MS.length) {
			status = "reconnecting";
			retryTimer = window.setTimeout(connect, RECONNECT_DELAYS_MS[attempt]);
			attempt += 1;
		} else {
			status = "offline";
		}
		onChange();
	}

	/** @param {ServerMessage} message */
	function receive(message) {
		switch (message.type) {
			case "welcome":
				attempt = 0;
				status = "open";
				role = message.role;
				if (message.role === "player") {
					seat = message.seat;
					localStorage.setItem(seatKey, message.token);
				} else {
					seat = null;
				}
				break;
			case "room":
				rejection = null;
				break;
			case "rejected":
				rejection = message.reason;
				break;
			default: {
				/** @type {never} */
				const unexpected = message;
				throw new Error(`Unexpected server message: ${JSON.stringify(unexpected)}.`);
			}
		}
		movePending = false;
		applyRoom(message.room);
		onChange();
	}

	/** @param {RoomView} next */
	function applyRoom(next) {
		const continues =
			room != null &&
			room.round === next.round &&
			room.size === next.size &&
			next.moves.length >= game.moves.length &&
			game.moves.every((move, index) => move.cell === next.moves[index]);
		let base = continues ? game : createGame(next.size);
		for (const cell of next.moves.slice(base.moves.length)) base = play(base, cell);
		game = base;
		room = next;
	}

	/** @param {ClientMessage} message */
	function send(message) {
		if (socket?.readyState !== WebSocket.OPEN) throw new Error("The room connection is not open.");
		socket.send(JSON.stringify(message));
	}

	function ownMark() {
		return room == null || seat == null ? null : room.seats[seat].mark;
	}

	connect();
	return {
		kind: /** @type {const} */ ("online"),
		passphrase,
		get game() {
			return game;
		},
		get viewer() {
			return ownMark();
		},
		get status() {
			return status;
		},
		get role() {
			return role;
		},
		get room() {
			return room;
		},
		get rejection() {
			return rejection;
		},
		/** 呼び出したルナの様子。呼んでいなければ null。 */
		get luna() {
			return room?.luna ?? null;
		},
		get opponentIsLuna() {
			return room?.luna?.state === "seated" && room.luna.seat !== seat;
		},
		get waitingForOpponent() {
			return room?.seats.some((entry) => !entry.claimed) ?? false;
		},
		get wantsRematch() {
			return room != null && seat != null && room.seats[seat].wantsRematch;
		},
		get opponentWantsRematch() {
			return room != null && seat != null && room.seats[seat === 0 ? 1 : 0].wantsRematch;
		},
		get opponentConnected() {
			return room != null && seat != null && room.seats[seat === 0 ? 1 : 0].connected;
		},
		canPlay() {
			return (
				status === "open" &&
				role === "player" &&
				!movePending &&
				!this.waitingForOpponent &&
				game.status === "playing" &&
				game.turn === ownMark()
			);
		},
		/** @param {number} cell */
		play(cell) {
			movePending = true;
			send({ type: "move", cell, ply: game.moves.length });
			onChange();
		},
		rematch() {
			send({ type: "rematch" });
		},
		callLuna() {
			send({ type: "call-luna" });
		},
		leave() {
			if (socket?.readyState === WebSocket.OPEN) {
				send({ type: "leave" });
				return;
			}
			localStorage.removeItem(seatKey);
			status = "left";
			socket?.close();
			socket = null;
			window.clearTimeout(retryTimer);
			onChange();
		},
		retry() {
			attempt = 0;
			status = "connecting";
			connect();
			onChange();
		},
		dispose() {
			window.clearTimeout(retryTimer);
			const current = socket;
			socket = null;
			current?.close(1000, "Closed by the player.");
		},
	};
}

/**
 * 同一オリジンの自前のサーバーが protocol.ts の形で送るため、種類と盤面の有無だけを確かめる。
 *
 * @param {unknown} value
 * @returns {value is ServerMessage}
 */
function isServerMessage(value) {
	return (
		typeof value === "object" &&
		value != null &&
		"type" in value &&
		typeof value.type === "string" &&
		SERVER_MESSAGE_TYPES.includes(value.type) &&
		"room" in value &&
		typeof value.room === "object"
	);
}
