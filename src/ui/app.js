import { createGame } from "../domain/game.js";
import { toCoordinate } from "../domain/geometry.js";
import { describeLine } from "../domain/lines.js";
import { normalizePassphrase, PassphraseError } from "../domain/passphrase.js";
import { createBoardView } from "./board/board-view.js";
import { createControls } from "./controls.js";
import { byId } from "./dom.js";
import { createFinale } from "./finale.js";
import { attachKeyboard } from "./keyboard.js";
import { createLunaCall } from "./luna-call.js";
import { createLunaSeat } from "./luna-seat.js";
import { createResultPanel, resultTitle } from "./result-panel.js";
import { startLocalSession } from "./sessions/local-session.js";
import { startOnlineSession } from "./sessions/online-session.js";
import { createSetupSheet } from "./setup-sheet.js";
import { createStatusBar } from "./status-bar.js";
import {
	AXIS_NAMES,
	initialView,
	moveCursor,
	withAxis,
	withCursor,
	withSlice,
} from "./view-state.js";

/**
 * @typedef {import('./status-bar.js').Session} Session
 * @typedef {import('./setup-sheet.js').Setup} Setup
 * @typedef {import('../domain/lines.js').LineShape} LineShape
 * @typedef {import('./finale.js').FinaleState} FinaleState
 */

const ROOM_PARAM = "room";
/** 対局を始める前に、空の盤を背景として見せる。 */
const IDLE_GAME = createGame(4);
const COPIED_LABEL_MS = 2000;

export function startApp() {
	const app = byId("app", HTMLDivElement);
	const canvas = byId("board", HTMLCanvasElement);

	/** @type {ReturnType<typeof createBoardView>} */
	let board;
	try {
		board = createBoardView({
			canvas,
			overlay: byId("overlay", HTMLDivElement),
			onPick: pickFromBoard,
		});
	} catch (error) {
		showStartupError();
		throw error;
	}

	/** @type {Session | null} */
	let session = null;
	let view = initialView();
	let display = { emptyOpacity: 0.42, ghosts: true };
	let result = noResult();
	/** @type {FinaleState} */
	let finaleState = "none";
	let seenMoves = 0;

	const controls = createControls({
		onAxis: changeAxis,
		onSlice: changeSlice,
		onConfirm: confirm,
	});
	const status = createStatusBar();
	const lunaSeat = createLunaSeat();
	const lunaCall = createLunaCall();
	const resultPanel = createResultPanel({
		onReplay: () => playFinale(false),
		onNext: nextGame,
		onLine: focusLine,
	});
	const setup = createSetupSheet({ onStart: begin });
	const finale = createFinale({
		setView(axis, slice) {
			view = Object.freeze({ axis, slice, cursor: null });
			render();
		},
		reveal(cells) {
			result = { ...result, revealed: cells };
			render();
		},
		orient: (fromCell, toCell, duration) => board.orientAlong(fromCell, toCell, duration),
		reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
		onState(state) {
			finaleState = state;
			app.dataset["finale"] = state;
			render();
		},
	});

	attachKeyboard({
		axis: changeAxis,
		slice: changeSlice,
		move(direction) {
			if (session == null || finaleState === "running") return;
			view = moveCursor(view, direction, size());
			render();
		},
		confirm,
		undo,
		resetView: () => board.resetView(),
		escape() {
			if (finaleState === "running") finale.skip();
			else changeCursor(null);
		},
	});
	wireMenu();
	wireOnlineButtons();
	byId("new-game", HTMLButtonElement).addEventListener("click", () =>
		setup.open({ dismissible: session != null }),
	);
	byId("skip-finale", HTMLButtonElement).addEventListener("click", () => finale.skip());

	render();
	const invitation = new URL(location.href).searchParams.get(ROOM_PARAM);
	if (invitation == null) setup.open({ dismissible: false });
	else joinInvitation(invitation);

	/** @param {string} phrase */
	function joinInvitation(phrase) {
		try {
			begin({ mode: "online", size: 4, passphrase: normalizePassphrase(phrase) });
		} catch (error) {
			if (!(error instanceof PassphraseError)) throw error;
			setup.open({ dismissible: false, passphrase: phrase });
		}
	}

	/** @param {Setup} choice */
	function begin(choice) {
		session?.dispose();
		finale.reset();
		result = noResult();
		view = initialView();
		seenMoves = 0;
		if (choice.mode === "online") {
			session = startOnlineSession(choice, onSessionChange);
			setRoomParam(choice.passphrase);
		} else {
			session = startLocalSession(choice, onSessionChange);
			setRoomParam(null);
		}
		board.resetView();
		onSessionChange();
	}

	function onSessionChange() {
		if (session == null) return;
		if (session.kind === "online" && session.status === "left") {
			endSession();
			return;
		}
		const witnessed = session.game.moves.length - seenMoves <= 1;
		followOpponent(session);
		trackResult(session, witnessed);
		render();
	}

	/**
	 * 相手の着手が見えるよう、選択していなければその断面を開く。
	 *
	 * @param {Session} current
	 */
	function followOpponent(current) {
		const { game } = current;
		const latest = game.moves.at(-1);
		const arrived = game.moves.length > seenMoves && latest !== undefined;
		seenMoves = game.moves.length;
		if (!arrived || current.viewer == null || latest.player === current.viewer) {
			if (view.cursor != null && game.board[view.cursor] != null)
				view = withCursor(view, null, size());
			return;
		}
		if (view.cursor == null || game.board[view.cursor] != null)
			view = Object.freeze({
				...view,
				cursor: null,
				slice: toCoordinate(latest.cell, size())[view.axis],
			});
	}

	/**
	 * @param {Session} current
	 * @param {boolean} witnessed 決着の一手を見ていたか。再接続などで途中から開いた終局は最終状態だけを示す。
	 */
	function trackResult(current, witnessed) {
		const { game } = current;
		if (game.status !== "won") {
			if (result.key != null) {
				result = noResult();
				finale.reset();
			}
			return;
		}
		const key = `${current.kind === "online" ? (current.room?.round ?? 0) : 0}:${game.moves.length}`;
		if (key === result.key) return;
		result = {
			key,
			shapes: game.winningLines.map((id) => describeLine(game.geometry, id)),
			activeLine: 0,
			revealed: new Set(),
		};
		view = withCursor(view, null, size());
		playFinale(!witnessed);
	}

	/** @param {boolean} immediately */
	function playFinale(immediately) {
		if (result.shapes.length === 0) return;
		const ordered = [
			result.shapes[result.activeLine],
			...result.shapes.filter((_, index) => index !== result.activeLine),
		];
		finale.play(ordered, view.axis);
		if (immediately) finale.skip();
	}

	/** @param {number} index */
	function focusLine(index) {
		result = { ...result, activeLine: index };
		playFinale(false);
	}

	function render() {
		const game = session?.game ?? IDLE_GAME;
		const ended = game.status !== "playing";
		const winning = new Set(result.shapes.flatMap((shape) => shape.cells));
		const latest = latestMove(game);
		const running = finaleState === "running";

		board.show({
			game,
			axis: view.axis,
			slice: view.slice,
			cursor: view.cursor,
			latest,
			emptyOpacity: display.emptyOpacity,
			ghosts: display.ghosts,
			highlight: winning.size === 0 ? null : { cells: winning, visible: result.revealed },
			lines: result.shapes.map((shape) => shape.cells),
		});
		controls.render({
			size: game.geometry.size,
			view,
			cursorCoordinate: view.cursor == null ? null : toCoordinate(view.cursor, game.geometry.size),
			canConfirm: canConfirm(),
			axisMotions: ended && result.shapes.length > 0 ? result.shapes[result.activeLine].axes : null,
			locked: running,
		});
		const sliceTag = byId("slice-tag", HTMLParagraphElement);
		sliceTag.className = `slice-tag axis-${AXIS_NAMES[view.axis]}`;
		sliceTag.textContent = `${AXIS_NAMES[view.axis]} = ${view.slice}`;
		canvas.setAttribute("aria-description", `着手数 ${game.moves.length}`);
		status.render(session);
		const online = session?.kind === "online" ? session : null;
		lunaSeat.render(online);
		lunaCall.render(online);
		app.dataset["phase"] = session == null ? "setup" : ended ? "ended" : "playing";
		byId("confirm", HTMLButtonElement).hidden = ended;
		byId("finale-bar", HTMLDivElement).hidden = !running;
		resultPanel.render(ended && !running && session != null ? resultFrame(session) : null);
		renderMenu();
	}

	/** @param {Session} current */
	function resultFrame(current) {
		const next =
			current.kind === "online" ? onlineNext(current) : { label: "もう一局", disabled: false };
		return {
			title: resultTitle(current, result),
			shapes: result.shapes,
			activeLine: result.activeLine,
			next,
		};
	}

	/** @param {import('./status-bar.js').OnlineSession} current */
	function onlineNext(current) {
		if (current.role !== "player") return { label: "再戦を待っています", disabled: true };
		if (current.wantsRematch) return { label: "相手の同意を待っています", disabled: true };
		if (current.opponentWantsRematch) return { label: "再戦に応じる", disabled: false };
		return { label: "再戦する", disabled: false };
	}

	/**
	 * 視点の主の相手が置いた最新の手。視点がなければ最後の手。
	 *
	 * @param {import('../domain/game.js').Game} game
	 */
	function latestMove(game) {
		const viewer = session?.viewer ?? null;
		const move = game.moves.findLast((entry) => viewer == null || entry.player !== viewer);
		return move?.cell ?? null;
	}

	function canConfirm() {
		return (
			session != null &&
			finaleState !== "running" &&
			view.cursor != null &&
			session.game.board[view.cursor] == null &&
			session.canPlay()
		);
	}

	function size() {
		return session?.game.geometry.size ?? 4;
	}

	/** @param {number} cell */
	function pickFromBoard(cell) {
		if (session == null || finaleState === "running") return;
		if (session.game.status !== "playing" || session.game.board[cell] != null) return;
		changeCursor(cell);
	}

	/** @param {number | null} cell */
	function changeCursor(cell) {
		view = withCursor(view, cell, size());
		render();
	}

	/** @param {number} axis */
	function changeAxis(axis) {
		if (finaleState === "running") return;
		view = withAxis(view, axis, size());
		render();
	}

	/** @param {number} slice */
	function changeSlice(slice) {
		if (finaleState === "running" || slice > size()) return;
		view = withSlice(view, slice);
		render();
	}

	function confirm() {
		if (session == null || view.cursor == null || !canConfirm()) return;
		const cell = view.cursor;
		view = withCursor(view, null, size());
		session.play(cell);
	}

	function undo() {
		if (session == null || session.kind === "online" || !session.canUndo()) return;
		session.undo();
	}

	function nextGame() {
		if (session == null) return;
		if (session.kind === "online") session.rematch();
		else session.restart();
	}

	function endSession() {
		session?.dispose();
		session = null;
		finale.reset();
		result = noResult();
		view = initialView();
		setRoomParam(null);
		render();
		setup.open({ dismissible: false });
	}

	function wireMenu() {
		const menu = byId("menu", HTMLDivElement);
		const opacity = byId("empty-opacity", HTMLInputElement);
		const ghosts = byId("ghosts", HTMLInputElement);
		opacity.addEventListener("input", () => {
			display = { ...display, emptyOpacity: Number(opacity.value) / 100 };
			render();
		});
		ghosts.addEventListener("change", () => {
			display = { ...display, ghosts: ghosts.checked };
			render();
		});
		const closing = () => menu.hidePopover();
		byId("undo", HTMLButtonElement).addEventListener("click", () => {
			undo();
			closing();
		});
		byId("restart", HTMLButtonElement).addEventListener("click", () => {
			if (session != null && session.kind !== "online") session.restart();
			closing();
		});
		byId("open-setup", HTMLButtonElement).addEventListener("click", () => {
			closing();
			setup.open({ dismissible: session != null });
		});
		byId("reset-view", HTMLButtonElement).addEventListener("click", () => {
			board.resetView();
			closing();
		});
		byId("menu-copy-invite", HTMLButtonElement).addEventListener("click", (event) => {
			if (event.currentTarget instanceof HTMLButtonElement) copyInvite(event.currentTarget);
		});
		byId("menu-leave", HTMLButtonElement).addEventListener("click", () => {
			closing();
			leave();
		});
	}

	function renderMenu() {
		const online = session?.kind === "online";
		for (const item of document.querySelectorAll("#menu [data-local]")) {
			if (item instanceof HTMLElement) item.hidden = session == null || online;
		}
		for (const item of document.querySelectorAll("#menu [data-online]")) {
			if (item instanceof HTMLElement) item.hidden = !online;
		}
		// CPU 対局では CPU の応手も一緒に戻るので、一手とは書かない。
		byId("undo-label", HTMLSpanElement).textContent =
			session?.kind === "cpu" ? "自分の手からやり直す" : "一手戻す";
		byId("undo", HTMLButtonElement).disabled =
			session == null ||
			session.kind === "online" ||
			!session.canUndo() ||
			finaleState === "running";
	}

	function wireOnlineButtons() {
		byId("copy-invite", HTMLButtonElement).addEventListener("click", (event) => {
			if (event.currentTarget instanceof HTMLButtonElement) copyInvite(event.currentTarget);
		});
		byId("leave", HTMLButtonElement).addEventListener("click", leave);
		byId("retry", HTMLButtonElement).addEventListener("click", () => {
			if (session?.kind === "online") session.retry();
		});
	}

	function leave() {
		if (session?.kind !== "online") return;
		if (session.status === "open") session.leave();
		else endSession();
	}

	/** @param {HTMLButtonElement} button */
	function copyInvite(button) {
		if (session?.kind !== "online") return;
		const url = new URL(location.pathname, location.origin);
		url.searchParams.set(ROOM_PARAM, session.passphrase);
		const original = button.textContent;
		navigator.clipboard.writeText(url.href).then(
			() => {
				button.textContent = "コピーしました";
			},
			() => {
				button.textContent = "コピーできませんでした";
			},
		);
		window.setTimeout(() => {
			button.textContent = original;
		}, COPIED_LABEL_MS);
	}

	/** @param {string | null} passphrase */
	function setRoomParam(passphrase) {
		const url = new URL(location.href);
		if (passphrase == null) url.searchParams.delete(ROOM_PARAM);
		else url.searchParams.set(ROOM_PARAM, passphrase);
		history.replaceState(null, "", url);
	}

	function showStartupError() {
		const message = document.createElement("p");
		message.className = "startup-error";
		message.setAttribute("role", "alert");
		message.textContent =
			"盤面を表示できません。WebGL2 に対応したブラウザーで、ハードウェアアクセラレーションを有効にして開き直してください。";
		byId("stage", HTMLElement).replaceChildren(message);
		byId("turn-label", HTMLSpanElement).textContent = "ゲームを開始できません";
		for (const control of document.querySelectorAll("button, input")) {
			if (control instanceof HTMLButtonElement || control instanceof HTMLInputElement)
				control.disabled = true;
		}
	}
}

/**
 * 決着した対局の列と、演出で今見せている勝ち列のセル。
 *
 * @returns {{key: string | null, shapes: readonly LineShape[], activeLine: number, revealed: ReadonlySet<number>}}
 */
function noResult() {
	return { key: null, shapes: [], activeLine: 0, revealed: new Set() };
}
