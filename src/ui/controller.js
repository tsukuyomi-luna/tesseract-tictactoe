import { chooseMove } from "../domain/cpu.js";
import { opponent } from "../domain/game.js";
import { toCoordinate } from "../domain/geometry.js";
import {
	createMatch,
	isCpuTurn,
	playCpu,
	playHuman,
	restart,
	undoTurn,
} from "../usecases/match.js";
import { createOnline } from "../usecases/online.js";
import { connectRoom } from "./online-connection.js";
import { createRenderer } from "./renderer.js";
import { openRoom, RoomError, saveRoom } from "./room.js";

/** @param {string} id */
function element(id) {
	const node = document.querySelector(`#${id}`);
	if (!(node instanceof HTMLElement)) throw new TypeError(`Missing element: ${id}.`);
	return node;
}
/** @param {string} id */
function input(id) {
	const node = element(id);
	if (!(node instanceof HTMLInputElement)) throw new TypeError(`Expected input: ${id}.`);
	return node;
}
/** @param {string} id */
function select(id) {
	const node = element(id);
	if (!(node instanceof HTMLSelectElement)) throw new TypeError(`Expected select: ${id}.`);
	return node;
}
/** @param {string} id */
function button(id) {
	const node = element(id);
	if (!(node instanceof HTMLButtonElement)) throw new TypeError(`Expected button: ${id}.`);
	return node;
}
const AXES = ["w", "x", "y", "z"];
export function startGame() {
	let match = createMatch({ mode: "cpu", human: "O", difficulty: "normal", size: 4 });
	let axis = 0,
		slice = 1;
	/** @type {number | null} */
	let selected = null;
	/** @type {number | undefined} */
	let cpuTimer;
	const canvas = element("board");
	if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError("Expected board canvas.");
	/** @type {ReturnType<typeof createRenderer>} */
	let renderer;
	try {
		renderer = createRenderer(canvas, element("axis-labels"), selectCell);
	} catch (error) {
		const message = document.createElement("p");
		message.setAttribute("role", "alert");
		message.className = "initialization-error";
		message.textContent =
			"盤面を表示できません。WebGL2 の初期化に失敗しました。WebGL2 対応のブラウザーで、ハードウェアアクセラレーションの設定を確認して再読み込みしてください。";
		element("stage").replaceChildren(message);
		element("status").textContent = "ゲームを開始できません";
		for (const control of document.querySelectorAll("button, input, select")) {
			if (
				control instanceof HTMLButtonElement ||
				control instanceof HTMLInputElement ||
				control instanceof HTMLSelectElement
			)
				control.disabled = true;
		}
		console.error(error);
		return;
	}
	let attempt = 0,
		connected = false,
		online = false;
	/** @type {import('./room.js').Room|null} */
	let room = null;
	/** @type {ReturnType<typeof connectRoom>|null} */
	let connection = null;
	let fragment = "";
	let initial = createOnline(4, "O");
	function gameState() {
		return online ? (room?.state.game ?? initial.game) : match.game;
	}
	function ownMark() {
		return room?.seat === "guest" ? opponent(room.state.hostMark) : room?.state.hostMark;
	}
	function blocked() {
		return online ? !connected || gameState().turn !== ownMark() : isCpuTurn(match);
	}
	/** @param {string} message @param {boolean} ready */
	function updateOnline(message, ready) {
		connected = ready;
		element("connection").textContent = message;
		selected = null;
		render();
	}
	async function startOnline() {
		const current = ++attempt;
		connection?.stop();
		connection = null;
		online = true;
		window.clearTimeout(cpuTimer);
		updateOnline("接続中…", false);
		try {
			const opened = await openRoom(fragment, initial);
			if (current !== attempt) return;
			saveRoom(opened);
			room = opened;
			fragment = room.room;
			history.replaceState(null, "", fragment);
			slice = Math.min(slice, room.state.size);
			render();
			await import("../../vendor/peerjs/peerjs.min.js");
			if (current !== attempt) return;
			connection = connectRoom(opened, updateOnline);
		} catch (error) {
			if (current === attempt)
				updateOnline(
					error instanceof RoomError
						? error.message
						: "部屋を開けません。HTTPS とサイトデータの保存を許可して再接続してください。",
					false,
				);
		}
	}
	/** @param {number} cell */
	function selectCell(cell) {
		if (gameState().status !== "playing" || blocked() || gameState().board[cell] != null) return;
		selected = cell;
		render();
		button("confirm").focus({ preventScroll: true });
	}
	/** @param {number} next */
	function changeSlice(next) {
		slice = next;
		selected = null;
		render();
	}
	function render() {
		const cpuTurn = !online && isCpuTurn(match);
		element("online-panel").hidden = !online;
		for (const control of element("settings").querySelectorAll("select,button")) {
			if (control instanceof HTMLSelectElement || control instanceof HTMLButtonElement)
				control.disabled = online;
		}
		button("restart").disabled = online;
		button("copy-room").hidden = room?.seat !== "host";
		button("retry").hidden = connected;
		const state = room?.state;
		button("rematch").hidden = !state || state.game.status === "playing";
		button("rematch").disabled = !connected || !room || room.state.votes.includes(room.seat);
		if (room) {
			select("size").value = String(room.state.size);
			select("human").value = String(ownMark());
			const mark = ownMark();
			element("seats").textContent = mark
				? `あなた ${mark} ／ 相手 ${opponent(mark)} · 第${room.state.round}局`
				: "";
			if (room.state.votes.length > 0)
				element("seats").textContent += room.state.votes.includes(room.seat)
					? " · 相手の再戦同意を待っています"
					: " · 相手が再戦を希望しています";
		} else element("seats").textContent = "";

		const game = gameState(),
			size = game.geometry.size;
		const human = online
			? ownMark()
			: match.settings.mode === "cpu"
				? match.settings.human
				: game.turn;
		const latest = game.moves.findLast((move) => move.player !== human);
		renderer.update(
			game,
			axis,
			slice,
			selected,
			Number(input("opacity").value) / 100,
			input("ghosts").checked,
			latest?.cell ?? -1,
		);
		document.documentElement.style.setProperty("--axis", `var(--${AXES[axis]})`);
		element("size-badge").textContent = `${size} × ${size} × ${size} × ${size}`;
		element("slice-heading").textContent = `${AXES[axis]} = ${slice}`;
		element("axes-summary").textContent =
			`キューブ軸 ${AXES.filter((_, index) => index !== axis).join(" · ")} / 1 → ${size}`;
		element("slice-label").textContent = `${AXES[axis]} 座標`;
		input("slice").max = String(size);
		input("slice").value = String(slice);
		element("slice-value").textContent = String(slice);
		for (const node of element("axis-buttons").querySelectorAll("button"))
			node.setAttribute("aria-pressed", String(Number(node.dataset["axis"]) === axis));
		element("slice-buttons").replaceChildren();
		for (let value = 1; value <= size; value += 1) {
			const node = document.createElement("button");
			node.type = "button";
			node.textContent = String(value);
			node.setAttribute("aria-label", `${AXES[axis]} = ${value} を表示`);
			node.setAttribute("aria-current", String(value === slice));
			node.addEventListener("click", () => changeSlice(value));
			element("slice-buttons").append(node);
		}
		const status = element("status");
		status.replaceChildren();
		status.dataset["player"] = game.status === "draw" ? "" : (game.winner ?? game.turn);
		if (game.status === "draw") status.textContent = "引き分け";
		else {
			const mark = document.createElement("span");
			mark.className = "mark";
			mark.textContent = (game.winner ?? game.turn) === "O" ? "○" : "×";
			status.append(mark, game.status === "won" ? "の勝利" : cpuTurn ? "CPU が思考中…" : "の番");
		}
		element("move-count").textContent =
			`${game.moves.length} 手 / ${size ** 4} セル · ${game.geometry.lines.length} 本の直線`;
		element("selected").textContent =
			selected == null ? "セルを選んでください" : `(${toCoordinate(selected, size).join(", ")})`;
		button("confirm").disabled = selected == null || blocked() || game.status !== "playing";
		button("undo").disabled =
			online ||
			game.moves.length === 0 ||
			(match.settings.mode === "cpu" &&
				!game.moves.some((move) => move.player === match.settings.human));
		element("cell-list").replaceChildren();

		for (let cell = 0; cell < game.board.length; cell += 1) {
			const coordinate = toCoordinate(cell, size);
			if (coordinate[axis] !== slice) continue;
			const node = document.createElement("button");
			node.type = "button";
			node.textContent = `(${coordinate.join(", ")}) ${game.board[cell] ?? "空"}`;
			node.disabled = game.board[cell] != null || blocked() || game.status !== "playing";
			node.setAttribute("aria-pressed", String(selected === cell));
			node.addEventListener("click", () => selectCell(cell));
			element("cell-list").append(node);
		}
		element("result").hidden = game.status !== "won";
		element("winning-lines").replaceChildren();
		for (const id of game.winningLines) {
			const line = document.createElement("div");
			line.className = "winning-line";
			const currentAxis = axis;
			const coordinates = game.geometry.lines[id].map((cell) => toCoordinate(cell, size));
			const list = document.createElement("p");
			list.textContent = coordinates.map((coordinate) => `(${coordinate.join(", ")})`).join(" → ");
			line.append(list);
			for (const value of new Set(coordinates.map((coordinate) => coordinate[currentAxis]))) {
				const node = document.createElement("button");
				node.type = "button";
				node.textContent = `${AXES[axis]} = ${value}`;
				node.addEventListener("click", () => changeSlice(value));
				line.append(node);
			}
			element("winning-lines").append(line);
		}
	}
	function scheduleCpu() {
		window.clearTimeout(cpuTimer);
		if (!isCpuTurn(match)) return;
		const captured = match;
		cpuTimer = window.setTimeout(() => {
			const cell = chooseMove(captured.game, captured.settings.difficulty, Math.random);
			match = playCpu(match, captured.revision, cell);
			selected = null;
			slice = toCoordinate(cell, match.game.geometry.size)[axis];
			render();
		}, 180);
	}
	function refresh() {
		selected = null;
		render();
		scheduleCpu();
	}
	button("confirm").addEventListener("click", () => {
		if (selected == null || blocked()) return;
		if (online) {
			connection?.act(selected);
			return;
		}
		match = playHuman(match, selected);
		refresh();
	});
	button("undo").addEventListener("click", () => {
		if (online) return;
		match = undoTurn(match);
		refresh();
	});
	button("restart").addEventListener("click", () => {
		if (online) return;
		match = restart(match, match.settings);
		slice = 1;
		refresh();
	});
	element("settings").addEventListener("submit", (event) => {
		event.preventDefault();
		if (online) return;
		const size = Number(select("size").value);
		const mode = select("mode").value;
		const human = select("human").value;
		if (mode === "online") {
			initial = createOnline(size, human);
			slice = 1;
			void startOnline();
			return;
		}
		const difficulty = select("difficulty").value;
		if (
			(size !== 3 && size !== 4) ||
			(mode !== "cpu" && mode !== "local") ||
			(human !== "O" && human !== "X") ||
			(difficulty !== "weak" && difficulty !== "normal" && difficulty !== "strong")
		)
			throw new Error("Invalid settings.");
		match = restart(match, { size, mode, human, difficulty });
		slice = 1;
		refresh();
	});
	element("axis-buttons").addEventListener("click", (event) => {
		if (event.target instanceof HTMLButtonElement) {
			axis = Number(event.target.dataset["axis"]);
			if (selected != null) slice = toCoordinate(selected, gameState().geometry.size)[axis];
			render();
		}
	});
	input("slice").addEventListener("input", () => changeSlice(Number(input("slice").value)));
	input("ghosts").addEventListener("change", render);
	input("opacity").addEventListener("input", render);
	button("view-reset").addEventListener("click", renderer.resetView);
	function disclosure() {
		const networking = select("mode").value === "online";
		element("online-disclosure").hidden = !networking;
		const submit = element("settings").querySelector("button");
		if (submit)
			submit.textContent = networking ? "オンラインの部屋を作る" : "この設定で新しく始める";
	}
	select("mode").addEventListener("change", disclosure);
	button("copy-room").addEventListener("click", () => {
		void navigator.clipboard.writeText(location.href).then(
			() => {
				button("copy-room").textContent = "コピーしました";
			},
			() => {
				button("copy-room").textContent = "アドレスバーの URL をコピーしてください";
			},
		);
	});
	button("retry").addEventListener("click", () => {
		void startOnline();
	});
	button("rematch").addEventListener("click", () => connection?.act(null));
	button("leave").addEventListener("click", () => {
		attempt += 1;
		connection?.stop();
		connection = null;
		if (fragment) {
			try {
				sessionStorage.removeItem(fragment);
			} catch (error) {
				// 保存自体が禁止されているタブからもローカル対局へ戻れるようにする。
				if (!(error instanceof DOMException && error.name === "SecurityError")) throw error;
			}
		}
		fragment = "";
		room = null;
		online = false;
		connected = false;
		history.replaceState(null, "", location.pathname + location.search);
		button("copy-room").textContent = "招待 URL をコピー";
		select("mode").value = match.settings.mode;
		select("size").value = String(match.settings.size);
		select("human").value = match.settings.human;
		disclosure();
		slice = 1;
		refresh();
	});
	if (location.hash.startsWith("#room=")) {
		select("mode").value = "online";
		disclosure();
		fragment = location.hash;
		void startOnline();
	} else render();
}
