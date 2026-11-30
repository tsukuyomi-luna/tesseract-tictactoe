import { applyAction, otherSeat, reconcile, record } from "../usecases/online.js";
import { acceptsKey, isPublicKey, saveRoom, sign, signalingId, verify } from "./room.js";

/** @typedef {import('peerjs').DataConnection} Connection */
/** @typedef {import('./room.js').Room} Room */

const networkError =
	"接続できません。ホストが元のタブで部屋を開いているか確認し、回線を変更して再接続してください。";
const CONNECTION_TIMEOUT_MS = 20000;

/** @param {Room} room @param {(message:string,ready:boolean)=>void} update */
export function connectRoom(room, update) {
	const peer =
		room.seat === "host" ? new window.peerjs.Peer(signalingId(room)) : new window.peerjs.Peer();
	let stopped = false;
	/** @type {Connection|null} */
	let active = null;
	let ready = false;
	const seat = room.seat;
	/** @type {Set<()=>void>} */
	const disposers = new Set();
	const startup = window.setTimeout(() => fail(networkError), CONNECTION_TIMEOUT_MS);
	function stop() {
		if (stopped) return;
		stopped = true;
		ready = false;
		window.clearTimeout(startup);
		for (const dispose of disposers) dispose();
		peer.destroy();
	}
	/** @param {string} message */
	function fail(message) {
		if (!stopped) {
			stop();
			update(message, false);
		}
	}

	/** @param {Room['state']} state */
	function persist(state) {
		saveRoom({ ...room, state });
		room.state = state;
	}
	/** @param {Connection} conn */
	function attach(conn) {
		if (stopped) {
			conn.close();
			return;
		}
		let closed = false;
		const isClosed = () => closed || stopped;
		const nonce = crypto.randomUUID();
		let stage = "hello";
		let remoteKey = "";
		const firstJoin = room.opponentKey == null;
		const timer = window.setTimeout(() => end(networkError), CONNECTION_TIMEOUT_MS);
		function dispose() {
			closed = true;
			window.clearTimeout(timer);
			disposers.delete(dispose);
			conn.close();
		}
		disposers.add(dispose);
		/** @param {string} message */
		function end(message) {
			if (closed || stopped) return;
			const wasActive = conn === active;
			if (wasActive) {
				active = null;
				ready = false;
			}
			dispose();
			if (wasActive || seat === "guest" || (active == null && stage !== "rejected"))
				update(message, false);
		}
		/** @param {unknown} data */
		async function receive(data) {
			if (closed || stopped) return;
			if (stage === "rejected") return;
			if (!record(data)) throw new Error("Invalid packet.");
			if (data["type"] === "full" && (stage === "hello" || stage === "proof") && seat === "guest") {
				end("参加できません。この部屋にはすでに対局相手がいます。");
				return;
			}
			if (
				stage === "hello" &&
				data["type"] === "hello" &&
				isPublicKey(data["key"]) &&
				typeof data["nonce"] === "string" &&
				/^[\da-f-]{36}$/u.test(data["nonce"])
			) {
				if ((active && active !== conn) || !(await acceptsKey(room, data["key"]))) {
					if (isClosed()) return;
					await conn.send({ type: "full" });
					stage = "rejected";
					return;
				}
				remoteKey = data["key"];
				const proof = await sign(room, data["nonce"], remoteKey);
				if (isClosed()) return;
				stage = "proof";
				await conn.send({ type: "proof", proof });
				return;
			}
			if (
				stage === "proof" &&
				data["type"] === "proof" &&
				(await verify(room, nonce, remoteKey, data["proof"]))
			) {
				if (isClosed()) return;
				if (
					(active && active !== conn) ||
					(room.opponentKey != null && room.opponentKey !== remoteKey)
				) {
					await conn.send({ type: "full" });
					stage = "rejected";
					return;
				}
				active = conn;
				saveRoom({ ...room, opponentKey: remoteKey });
				room.opponentKey = remoteKey;
				stage = "history";
				await conn.send({ type: "history", journal: room.state.journal });
				return;
			}
			if (stage === "history" && data["type"] === "history") {
				const state = reconcile(room.state, seat, data["journal"]);
				if (firstJoin && state.journal[otherSeat(seat)].length > 0)
					throw new Error("Unexpected opening history.");
				persist(state);
				stage = "playing";
				window.clearTimeout(timer);
				ready = true;
				update("接続済み", true);
				return;
			}
			if (stage === "playing" && data["type"] === "action") {
				persist(applyAction(room.state, otherSeat(seat), data["action"]));
				update("接続済み", true);
				return;
			}
			throw new Error("Invalid packet.");
		}
		let queue = Promise.resolve();
		conn.on("open", () => {
			if (isClosed()) return;
			if (active != null || (seat === "guest" && conn.peer !== signalingId(room))) {
				stage = "rejected";
				void Promise.resolve(conn.send({ type: "full" })).catch(() => dispose());
			} else
				void Promise.resolve(conn.send({ type: "hello", key: room.publicKey, nonce })).catch(() =>
					end(networkError),
				);
		});
		conn.on("data", (data) => {
			queue = queue
				.then(() => receive(data))
				.catch(() =>
					end("対局データまたは本人確認が一致しません。元のタブから再接続してください。"),
				);
		});
		conn.on("close", () => end("相手との接続が切れました。元のタブから再接続してください。"));
		conn.on("iceStateChanged", (state) => {
			if (state === "disconnected" || state === "failed") end(networkError);
		});
		conn.on("error", () => end(networkError));
	}
	peer.on("open", () => {
		if (stopped) return;
		window.clearTimeout(startup);
		if (seat === "host") update("招待を待っています", false);
		else attach(peer.connect(signalingId(room), { reliable: true }));
	});
	peer.on("connection", (conn) => {
		if (seat === "host") attach(conn);
		else conn.close();
	});
	peer.on("disconnected", () => fail(networkError));
	peer.on("error", (error) =>
		fail(
			error.type === "peer-unavailable"
				? "部屋が見つかりません。ホストに部屋を開き直してもらい、再接続してください。"
				: networkError,
		),
	);
	return {
		stop,
		/** @param {number|null} cell */
		act(cell) {
			if (!ready || active == null || !active.open) return;
			const action = { round: room.state.round, ply: room.state.game.moves.length, cell };
			const next = applyAction(room.state, seat, action);
			try {
				persist(next);
				void Promise.resolve(active.send({ type: "action", action })).catch(() =>
					fail(networkError),
				);
				update("接続済み", true);
			} catch {
				fail(networkError);
			}
		},
	};
}
