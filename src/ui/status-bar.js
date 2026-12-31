import { byId } from "./dom.js";

/**
 * @typedef {ReturnType<typeof import('./sessions/local-session.js').startLocalSession>} LocalSession
 * @typedef {ReturnType<typeof import('./sessions/online-session.js').startOnlineSession>} OnlineSession
 * @typedef {LocalSession | OnlineSession} Session
 */

const MARK_TEXT = Object.freeze({ O: "○", X: "×" });

/** @type {Readonly<Record<import('./sessions/online-session.js').RejectReason, string>>} */
const REJECTION_TEXT = Object.freeze({
	"not-a-player": "観戦中は置けません",
	"waiting-for-opponent": "相手がまだいません",
	"not-your-turn": "相手の番です",
	"stale-move": "盤面が更新されました",
	"illegal-move": "そこには置けません",
	"game-in-progress": "対局中です",
	"game-over": "対局は終わっています",
	"already-voted": "相手の同意を待っています",
	"luna-unavailable": "ルナは今来られません",
});

/**
 * 手番の表示、オンラインの部屋の情報、接続待ちの案内。
 */
export function createStatusBar() {
	const turn = byId("turn", HTMLDivElement);
	const turnMark = byId("turn-mark", HTMLSpanElement);
	const turnLabel = byId("turn-label", HTMLSpanElement);
	const roomChip = byId("room-chip", HTMLDivElement);
	const roomWord = byId("room-word", HTMLSpanElement);
	const watchers = byId("room-watchers", HTMLSpanElement);
	const lobby = byId("lobby", HTMLDivElement);
	const lobbyWord = byId("lobby-word", HTMLParagraphElement);
	const lobbyState = byId("lobby-state", HTMLParagraphElement);
	const retry = byId("retry", HTMLButtonElement);
	const copy = byId("copy-invite", HTMLButtonElement);
	const notice = byId("notice", HTMLDivElement);

	/** @param {Session | null} session */
	function render(session) {
		renderTurn(session);
		const online = session?.kind === "online" ? session : null;
		roomChip.hidden = online == null;
		lobby.hidden = online == null || lobbyText(online) == null;
		notice.hidden = true;
		if (online == null) return;

		roomWord.textContent = online.passphrase;
		const spectators = online.room?.spectators ?? 0;
		watchers.textContent = spectators > 0 ? `観戦 ${spectators}` : "";
		if (online.role === "spectator") watchers.textContent = `観戦中 · ${spectators}`;

		lobbyWord.textContent = online.passphrase;
		lobbyState.textContent = lobbyText(online) ?? "";
		lobby.dataset["state"] = online.status;
		retry.hidden = online.status !== "offline";
		copy.hidden = !online.waitingForOpponent || online.status !== "open";

		const message = noticeText(online);
		notice.hidden = message == null;
		notice.textContent = message ?? "";
	}

	/** @param {Session | null} session */
	function renderTurn(session) {
		const game = session?.game;
		turn.dataset["player"] = "";
		turnMark.textContent = "";
		const seated =
			session?.kind !== "online" || (session.status === "open" && !session.waitingForOpponent);
		if (session == null || game == null || !seated) {
			turnLabel.textContent = "";
			return;
		}
		if (game.status === "draw") {
			turnLabel.textContent = "引き分け";
			return;
		}
		const mark = game.winner ?? game.turn;
		turn.dataset["player"] = mark;
		turnMark.textContent = MARK_TEXT[mark];
		turnLabel.textContent = turnText(session);
	}

	return { render };
}

/** @param {Session} session */
function turnText(session) {
	const game = session.game;
	const viewer = session.viewer;
	if (game.status === "won") {
		if (viewer == null) return "の勝ち";
		return game.winner === viewer ? "あなたの勝ち" : "あなたの負け";
	}
	if (session.kind === "online") {
		if (session.role === "spectator" || viewer == null) return "の番";
		if (game.turn === viewer) return "あなたの番";
		return session.opponentIsLuna ? "ルナの番" : "相手の番";
	}
	if (session.kind === "cpu") return session.thinking ? "CPU が考え中" : "あなたの番";
	return "の番";
}

/**
 * 盤の上に重ねて、対局を始められない理由を示す。始められるときは null。
 *
 * @param {OnlineSession} session
 */
function lobbyText(session) {
	switch (session.status) {
		case "connecting":
			return "接続しています";
		case "reconnecting":
			return null;
		case "offline":
			return "接続できません";
		case "full":
			return "満員で入れません";
		case "taken-over":
			return "別の画面でこの席が開かれました";
		case "left":
			return null;
		case "open":
			return session.waitingForOpponent ? waitingText(session) : null;
		default: {
			/** @type {never} */
			const unexpected = session.status;
			throw new Error(`Unexpected status: ${String(unexpected)}.`);
		}
	}
}

/** @param {OnlineSession} session */
function waitingText(session) {
	switch (session.luna?.state) {
		case "calling":
			return "ルナを呼んでいます";
		case "missed":
			return "ルナは来られませんでした";
		case "left":
			return "ルナは帰りました";
		case "seated":
		case undefined:
			return "相手を待っています";
		default: {
			/** @type {never} */
			const unexpected = session.luna;
			throw new Error(`Unexpected Luna state: ${JSON.stringify(unexpected)}.`);
		}
	}
}

/** @param {OnlineSession} session */
function noticeText(session) {
	if (session.status === "reconnecting") return "再接続しています";
	if (session.status !== "open" || session.waitingForOpponent) return null;
	if (session.rejection != null) return REJECTION_TEXT[session.rejection];
	if (session.role === "player" && !session.opponentConnected)
		return session.opponentIsLuna ? "ルナの接続が切れています" : "相手の接続が切れています";
	return null;
}
