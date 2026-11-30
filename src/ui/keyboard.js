/**
 * @typedef {import('./view-state.js').Direction} Direction
 * @typedef {{
 *   axis: (axis: number) => void,
 *   slice: (slice: number) => void,
 *   move: (direction: Direction) => void,
 *   confirm: () => void,
 *   undo: () => void,
 *   resetView: () => void,
 *   escape: () => void,
 * }} KeyActions
 */

/** 軸ボタンの文字がそのままキーになる。 */
const AXIS_KEYS = Object.freeze(["w", "x", "y", "z"]);
/** @type {Readonly<Record<string, Direction>>} */
const ARROWS = Object.freeze({
	ArrowLeft: "left",
	ArrowRight: "right",
	ArrowUp: "up",
	ArrowDown: "down",
});

/**
 * 画面のボタンに刻んだキーで、断面・カーソル・確定を操作する。
 * 文字入力中や、ダイアログ・メニューが開いている間は割り込まない。
 *
 * @param {KeyActions} actions
 */
export function attachKeyboard(actions) {
	document.addEventListener("keydown", (event) => {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target instanceof Element ? event.target : null;
		if (target?.closest("input, select, textarea") != null) return;
		// メニューや設定シートが開いている間は、Esc での閉じる操作をブラウザーに任せる。
		if (document.querySelector(":popover-open, dialog[open]") != null) return;

		const action = actionFor(event.key, target);
		if (action == null) return;
		event.preventDefault();
		action(actions);
	});
}

/**
 * @param {string} key
 * @param {Element | null} target
 * @returns {((actions: KeyActions) => void) | null}
 */
function actionFor(key, target) {
	// ほかのボタンにフォーカスがあるときは、Enter や矢印をそのボタンの操作に任せる。
	const onOtherButton = target?.closest("button:not(.minimap-cell)") != null;
	const lower = key.toLowerCase();

	if (key === "Escape") return (actions) => actions.escape();
	const axis = AXIS_KEYS.indexOf(lower);
	if (axis >= 0) return (actions) => actions.axis(axis);
	if (/^[1-9]$/u.test(key)) return (actions) => actions.slice(Number(key));
	if (lower === "u") return (actions) => actions.undo();
	if (lower === "r") return (actions) => actions.resetView();
	if (onOtherButton) return null;

	if (Object.hasOwn(ARROWS, key)) return (actions) => actions.move(ARROWS[key]);
	if (key === "Enter" || key === " ") return (actions) => actions.confirm();
	return null;
}
