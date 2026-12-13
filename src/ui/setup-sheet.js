import {
	normalizePassphrase,
	PASSPHRASE_MAX_LENGTH,
	PassphraseError,
} from "../domain/passphrase.js";
import { byId } from "./dom.js";

/**
 * @typedef {import('../usecases/match.js').Settings} MatchSettings
 * @typedef {MatchSettings | Readonly<{mode: 'online', size: 3 | 4, passphrase: string}>} Setup
 */

/**
 * 対局を始める前の設定シート。相手の種類に関係する項目だけを見せる。
 *
 * @param {{onStart: (setup: Setup) => void}} handlers
 */
export function createSetupSheet({ onStart }) {
	const dialog = byId("setup", HTMLDialogElement);
	const form = byId("setup-form", HTMLFormElement);
	const passphrase = byId("passphrase", HTMLInputElement);
	const error = byId("setup-error", HTMLParagraphElement);
	const start = byId("start", HTMLButtonElement);
	const close = byId("setup-close", HTMLButtonElement);
	let dismissible = false;

	form.addEventListener("change", syncMode);
	dialog.addEventListener("cancel", (event) => {
		if (!dismissible) event.preventDefault();
	});
	close.addEventListener("click", dismiss);
	// 対局中に開いた時は、シートの外側を押しても対局へ戻れるようにする。
	dialog.addEventListener("click", (event) => {
		if (event.target === dialog && isOutside(event)) dismiss();
	});
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const setup = read();
		if (setup == null) return;
		dialog.close();
		onStart(setup);
	});

	function dismiss() {
		if (dismissible) dialog.close();
	}

	/** @param {MouseEvent} event */
	function isOutside(event) {
		const rect = dialog.getBoundingClientRect();
		return (
			event.clientX < rect.left ||
			event.clientX > rect.right ||
			event.clientY < rect.top ||
			event.clientY > rect.bottom
		);
	}

	/** @returns {Setup | null} */
	function read() {
		const data = new FormData(form);
		const mode = data.get("mode");
		const size = data.get("size") === "3" ? 3 : 4;
		if (mode === "online") {
			const phrase = readPassphrase();
			return phrase == null ? null : { mode, size, passphrase: phrase };
		}
		const human = data.get("human");
		const difficulty = data.get("difficulty");
		if (
			(mode !== "cpu" && mode !== "local") ||
			(human !== "O" && human !== "X") ||
			(difficulty !== "weak" && difficulty !== "normal" && difficulty !== "strong")
		)
			throw new Error("The setup form has an unexpected value.");
		return { mode, size, human, difficulty };
	}

	function readPassphrase() {
		try {
			const phrase = normalizePassphrase(passphrase.value);
			error.hidden = true;
			return phrase;
		} catch (caught) {
			if (!(caught instanceof PassphraseError)) throw caught;
			error.textContent =
				passphrase.value.trim() === ""
					? "合言葉を入れてください"
					: `合言葉は${PASSPHRASE_MAX_LENGTH}文字までです`;
			error.hidden = false;
			passphrase.focus();
			return null;
		}
	}

	function syncMode() {
		const mode = new FormData(form).get("mode");
		if (typeof mode !== "string") throw new TypeError("The setup form needs a mode.");
		dialog.dataset["mode"] = mode;
		start.textContent = mode === "online" ? "入室する" : "はじめる";
		error.hidden = true;
	}

	/**
	 * @param {{dismissible: boolean, passphrase?: string}} options
	 */
	function open(options) {
		dismissible = options.dismissible;
		close.hidden = !dismissible;
		if (options.passphrase !== undefined) {
			const online = form.querySelector('input[name="mode"][value="online"]');
			if (online instanceof HTMLInputElement) online.checked = true;
			passphrase.value = options.passphrase;
		}
		syncMode();
		dialog.showModal();
	}

	syncMode();
	return { open, isOpen: () => dialog.open };
}
