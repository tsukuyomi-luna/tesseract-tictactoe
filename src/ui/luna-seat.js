import { byId } from "./dom.js";

/** @typedef {import('./status-bar.js').OnlineSession} OnlineSession */

/** 席にいるルナと、ルナのひとこと。帰ったあとも、次に呼ぶまで最後のひとことを残す。 */
export function createLunaSeat() {
	const panel = byId("luna", HTMLDivElement);
	const text = byId("luna-text", HTMLParagraphElement);

	/** @param {OnlineSession | null} session */
	function render(session) {
		const message = session?.status === "open" ? seatText(session) : null;
		panel.hidden = message == null;
		// 同じ文を入れ直すと、読み上げが繰り返される。
		if (text.textContent !== (message ?? "")) text.textContent = message ?? "";
	}

	return { render };
}

/** @param {OnlineSession} session */
function seatText({ luna }) {
	if (luna?.state === "seated") return luna.remark ?? "ルナ";
	return luna?.state === "left" ? luna.remark : null;
}
