import * as THREE from "../../../vendor/three/three.module.js";
import { toCoordinate } from "../../domain/geometry.js";

/**
 * @typedef {import('../../domain/game.js').Game} Game
 * @typedef {Readonly<{cells: ReadonlySet<number>, visible: ReadonlySet<number>}>} Highlight
 * @typedef {Readonly<{
 *   game: Game,
 *   axis: number,
 *   slice: number,
 *   emptyOpacity: number,
 *   ghosts: boolean,
 *   highlight: Highlight | null,
 * }>} CellFrame
 */

const GHOST_OPACITY = 0.22;
/** 決着後、勝ち列以外の駒を背景に下げる濃さ。 */
const DIMMED_OPACITY = 0.35;
const POP_DURATION_MS = 240;
const COLORS = Object.freeze({ O: "#e6b971", X: "#72bde2", empty: "#a5bcd6" });

/**
 * 断面の外のセルを、断面軸ごとに決めた斜め方向へずらして並べる。
 * 4次元目の距離が画面上の位置の差として見え、勝ち列はどの軸でも一直線に並ぶ。
 */
const SLICE_OFFSETS = Object.freeze([
	new THREE.Vector3(0.38, 0.28, -0.42),
	new THREE.Vector3(-0.42, 0.36, 0.28),
	new THREE.Vector3(0.32, -0.42, 0.38),
	new THREE.Vector3(-0.38, -0.28, 0.42),
]);

const SPHERE = new THREE.SphereGeometry(0.072, 12, 8);
const RING = new THREE.TorusGeometry(0.155, 0.061, 12, 32);
const BAR = new THREE.BoxGeometry(0.43, 0.092, 0.112);

/** @param {THREE.Group} parent */
export function createCellLayer(parent) {
	/** @type {CellItem[]} */
	let items = [];
	let previousMoves = 0;

	/** @param {number} size */
	function reset(size) {
		for (const item of items) {
			parent.remove(item.mesh);
			item.material.dispose();
		}
		items = Array.from({ length: size ** 4 }, (_, cell) => createItem(cell, size));
		for (const item of items) parent.add(item.mesh);
		previousMoves = 0;
	}

	/**
	 * @param {CellFrame} frame
	 * @param {number} now
	 * @param {boolean} reducedMotion
	 */
	function retarget(frame, now, reducedMotion) {
		const { game, axis, slice } = frame;
		const size = game.geometry.size;
		const remaining = [0, 1, 2, 3].filter((index) => index !== axis);
		const center = (size + 1) / 2;
		const latest = game.moves.length === previousMoves + 1 ? game.moves.at(-1)?.cell : undefined;

		for (const item of items) {
			const mark = game.board[item.cell];
			const delta = item.coordinate[axis] - slice;
			item.active = delta === 0;
			item.from.copy(item.mesh.position);
			item.to.set(
				item.coordinate[remaining[0]] - center,
				item.coordinate[remaining[1]] - center,
				item.coordinate[remaining[2]] - center,
			);
			item.to.addScaledVector(SLICE_OFFSETS[axis], delta);
			item.startAlpha = item.mesh.visible ? item.material.opacity : 0;
			item.alpha = targetAlpha(frame, item, mark ?? null, delta);
			item.winning = frame.highlight?.visible.has(item.cell) ?? false;
			applyLook(item, mark ?? null);
			if (latest === item.cell && !reducedMotion) item.popStart = now;
			if (mark == null) item.popStart = -Infinity;
		}
		previousMoves = game.moves.length;
	}

	/**
	 * @param {number} ease 0 から 1 への移動の進み具合
	 * @param {number} now
	 * @returns {boolean} 着手の弾む動きが続いているか
	 */
	function step(ease, now) {
		let popping = false;
		for (const item of items) {
			item.mesh.position.lerpVectors(item.from, item.to, ease);
			const alpha = item.startAlpha + (item.alpha - item.startAlpha) * ease;
			item.material.opacity = alpha;
			item.material.transparent = alpha < 0.999;
			item.material.depthWrite = alpha >= 0.999;
			item.mesh.visible = alpha > 0.005;
			const pop = Math.min(1, Math.max(0, (now - item.popStart) / POP_DURATION_MS));
			const emphasis = item.winning ? 1.18 : 1;
			item.mesh.scale.setScalar(emphasis * (0.48 + 0.52 * pop + 0.14 * Math.sin(Math.PI * pop)));
			if (pop < 1) popping = true;
		}
		return popping;
	}

	/**
	 * タッチでも選びやすいよう、投影後の中心から一定距離以内のセルを選ぶ。
	 * 隣の断面のゴーストの方が近ければ、何も選ばない。
	 *
	 * @param {{x: number, y: number}} point キャンバス左上からの位置
	 * @param {THREE.Camera} camera
	 * @param {{width: number, height: number}} viewport
	 * @returns {number | null}
	 */
	function pick(point, camera, viewport) {
		const candidates = items
			.filter((item) => item.mesh.visible)
			.map((item) => {
				const screen = project(item.mesh, camera, viewport);
				return {
					item,
					depth: screen.depth,
					distance: Math.hypot(screen.x - point.x, screen.y - point.y),
				};
			})
			.filter(({ item, distance }) => distance <= (item.active ? 20 : 10))
			.toSorted((a, b) => a.distance - b.distance || a.depth - b.depth);
		if (candidates.length === 0) return null;
		const [nearest] = candidates;
		return nearest.item.active ? nearest.item.cell : null;
	}

	/**
	 * @param {number} cell
	 * @param {THREE.Camera} camera
	 * @param {{width: number, height: number}} viewport
	 * @returns {{x: number, y: number, visible: boolean}}
	 */
	function screenPosition(cell, camera, viewport) {
		const item = items[cell];
		return { ...project(item.mesh, camera, viewport), visible: item.mesh.visible };
	}

	/**
	 * 親のグループ座標での現在位置。
	 *
	 * @param {number} cell
	 */
	function locate(cell) {
		const { mesh } = items[cell];
		return { position: mesh.position, visible: mesh.visible };
	}

	/** @param {number} cell */
	function target(cell) {
		return items[cell].to;
	}

	return { reset, retarget, step, pick, screenPosition, locate, target };
}

/**
 * @param {number} cell
 * @param {number} size
 */
function createItem(cell, size) {
	const material = new THREE.MeshStandardMaterial({ roughness: 0.55 });
	/** @type {THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>} */
	const mesh = new THREE.Mesh(SPHERE, material);
	const cross = new THREE.Mesh(BAR, material);
	cross.rotation.z = Math.PI / 2;
	mesh.add(cross);
	return {
		cell,
		coordinate: toCoordinate(cell, size),
		mesh,
		material,
		cross,
		from: new THREE.Vector3(),
		to: new THREE.Vector3(),
		alpha: 0,
		startAlpha: 0,
		active: false,
		winning: false,
		popStart: -Infinity,
	};
}

/** @typedef {ReturnType<typeof createItem>} CellItem */

/**
 * @param {CellFrame} frame
 * @param {CellItem} item
 * @param {'O' | 'X' | null} mark
 * @param {number} delta
 */
function targetAlpha(frame, item, mark, delta) {
	const base = sliceAlpha(frame, mark, delta);
	const { highlight } = frame;
	if (highlight == null) return base;
	if (highlight.cells.has(item.cell)) return highlight.visible.has(item.cell) ? 1 : 0;
	return base * DIMMED_OPACITY;
}

/**
 * 今の断面のセルと、隣の断面の駒のゴーストだけを見せる。
 *
 * @param {CellFrame} frame
 * @param {'O' | 'X' | null} mark
 * @param {number} delta
 */
function sliceAlpha(frame, mark, delta) {
	if (delta === 0) return mark == null ? frame.emptyOpacity : 1;
	if (frame.ghosts && mark != null && Math.abs(delta) === 1) return GHOST_OPACITY;
	return 0;
}

/**
 * @param {CellItem} item
 * @param {'O' | 'X' | null} mark
 */
function applyLook(item, mark) {
	item.mesh.geometry = mark === "O" ? RING : mark === "X" ? BAR : SPHERE;
	item.mesh.rotation.z = mark === "X" ? Math.PI / 4 : 0;
	item.cross.visible = mark === "X";
	item.material.color.set(COLORS[mark ?? "empty"]);
	// 勝ち列の駒は自ら明るくし、照明の向きによらず目立たせる。
	item.material.emissive.set(item.winning ? COLORS[mark ?? "empty"] : "#000000");
	item.material.emissiveIntensity = item.winning ? 0.55 : 0;
}

/**
 * @param {THREE.Object3D} object
 * @param {THREE.Camera} camera
 * @param {{width: number, height: number}} viewport
 */
function project(object, camera, viewport) {
	const point = object.getWorldPosition(new THREE.Vector3()).project(camera);
	return {
		x: ((point.x + 1) * viewport.width) / 2,
		y: ((1 - point.y) * viewport.height) / 2,
		depth: point.z,
	};
}
