import { byId } from "./dom.js";

/**
 * @typedef {import('./status-bar.js').OnlineSession} OnlineSession
 * @typedef {import('../worker/protocol.ts').LunaAvailability} Availability
 */

/** 開いたまま放置された画面が無料枠を使い切らない間隔で、来られるようになったかを確かめ直す。 */
const REFRESH_INTERVAL_MS = 60_000;

/** @type {readonly Availability[]} */
const AVAILABILITIES = Object.freeze([
	"available",
	"offline",
	"busy",
	"daily-limit",
	"caller-limit",
]);

/** @type {Readonly<Record<Availability | 'checking', string>>} */
const LABELS = Object.freeze({
	checking: "ルナを呼ぶ",
	available: "ルナを呼ぶ",
	offline: "ルナは今来られません",
	busy: "ルナは対局中です",
	"daily-limit": "ルナは今日はおしまいです",
	"caller-limit": "ルナとはまた明日",
});

/** 相手を待っている間だけ、ルナを呼ぶボタンを見せる。 */
export function createLunaCall() {
	const button = byId("call-luna", HTMLButtonElement);
	const label = byId("call-luna-label", HTMLSpanElement);
	/** @type {OnlineSession | null} */
	let session = null;
	/** @type {Availability | 'checking'} */
	let availability = "checking";
	/** @type {number | undefined} */
	let timer;
	let rejected = false;

	button.addEventListener("click", () => {
		if (session == null || availability !== "available") return;
		availability = "checking";
		show();
		session.callLuna();
	});
	document.addEventListener("visibilitychange", () => {
		if (timer !== undefined && !document.hidden) void refresh();
	});

	/** @param {OnlineSession | null} next */
	function render(next) {
		session = next;
		const callable = next != null && canCall(next);
		const appeared = callable && timer === undefined;
		const refused = next?.rejection === "luna-unavailable";
		button.hidden = !callable;

		if (!callable) {
			window.clearInterval(timer);
			timer = undefined;
		} else if (appeared || (refused && !rejected)) {
			availability = "checking";
			void refresh();
			window.clearInterval(timer);
			timer = window.setInterval(() => {
				if (!document.hidden) void refresh();
			}, REFRESH_INTERVAL_MS);
		}
		rejected = refused;
		show();
	}

	async function refresh() {
		availability = await fetchAvailability();
		show();
	}

	function show() {
		button.disabled = availability !== "available";
		label.textContent = LABELS[availability];
	}

	return { render };
}

/** @param {OnlineSession} session */
function canCall(session) {
	return (
		session.status === "open" &&
		session.role === "player" &&
		session.waitingForOpponent &&
		session.luna?.state !== "calling"
	);
}

/** @returns {Promise<Availability>} */
async function fetchAvailability() {
	try {
		const response = await fetch("/api/luna");
		if (!response.ok) return "offline";
		/** @type {unknown} */
		const body = await response.json();
		return readAvailability(body);
	} catch (error) {
		// 端末がオフラインの間も fetch は TypeError で失敗する。
		if (!(error instanceof TypeError)) throw error;
		return "offline";
	}
}

/**
 * @param {unknown} body
 * @returns {Availability}
 */
function readAvailability(body) {
	const value =
		typeof body === "object" && body != null && "availability" in body ? body.availability : null;
	const found = AVAILABILITIES.find((entry) => entry === value);
	if (found === undefined) throw new TypeError("Unexpected availability.");
	return found;
}
