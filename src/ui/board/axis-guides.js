import * as THREE from "../../../vendor/three/three.module.js";
import { AXIS_NAMES } from "../view-state.js";

const LABEL_STEP_PX = 26;
const LABEL_MARGIN_PX = 36;

/**
 * キューブの枠と、残り3軸の向き・両端の値を示す矢印とラベル。
 *
 * @param {THREE.Group} parent
 * @param {HTMLElement} overlay
 * @param {readonly string[]} palette 軸ごとの色
 */
export function createAxisGuides(parent, overlay, palette) {
	const group = new THREE.Group();
	parent.add(group);
	/** @type {{element: HTMLElement, position: THREE.Vector3}[]} */
	let labels = [];

	/**
	 * @param {number} size
	 * @param {number} axis 断面の軸。残りの3軸を描く。
	 */
	function rebuild(size, axis) {
		clear();
		const remaining = [0, 1, 2, 3].filter((index) => index !== axis);
		const half = (size - 1) / 2;

		const box = new THREE.BoxGeometry(size - 1, size - 1, size - 1);
		group.add(
			new THREE.LineSegments(
				new THREE.EdgesGeometry(box),
				new THREE.LineBasicMaterial({ color: 0x58718f, transparent: true, opacity: 0.45 }),
			),
		);
		box.dispose();

		const origins = [
			new THREE.Vector3(-half, -half, half),
			new THREE.Vector3(-half, -half, -half),
			new THREE.Vector3(half, half, -half),
		];
		for (const [dimension, start] of origins.entries()) {
			const shown = remaining[dimension];
			const end = start.clone().setComponent(dimension, half + 0.12);
			group.add(
				new THREE.ArrowHelper(
					end.clone().sub(start).normalize(),
					start,
					end.distanceTo(start),
					new THREE.Color(palette[shown]),
					0.16,
					0.08,
				),
			);
			for (const value of [1, size]) {
				const position = start.clone();
				position.setComponent(dimension, value === 1 ? -half - 0.36 : half + 0.36);
				const element = document.createElement("span");
				element.className = "axis-label";
				element.dataset["axis"] = AXIS_NAMES[shown];
				element.textContent = `${AXIS_NAMES[shown]} = ${value}`;
				overlay.append(element);
				labels.push({ element, position });
			}
		}
	}

	/**
	 * 投影した位置にラベルを置き、重なる場合は縦にずらす。
	 *
	 * @param {THREE.Camera} camera
	 * @param {{width: number, height: number}} viewport
	 */
	function layout(camera, viewport) {
		const { width, height } = viewport;
		/** @type {{x: number, y: number}[]} */
		const placed = [];
		for (const label of labels) {
			const point = group.localToWorld(label.position.clone()).project(camera);
			const x = clamp(((point.x + 1) * width) / 2, LABEL_MARGIN_PX, width - LABEL_MARGIN_PX);
			const desired = clamp(
				((1 - point.y) * height) / 2,
				LABEL_MARGIN_PX,
				height - LABEL_MARGIN_PX,
			);
			const y = freeSlot(placed, x, desired, height) ?? desired;
			placed.push({ x, y });
			label.element.style.left = `${x}px`;
			label.element.style.top = `${y}px`;
		}
	}

	function clear() {
		group.traverse((object) => {
			if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
			const { geometry, material } =
				/** @type {{geometry: THREE.BufferGeometry, material: unknown}} */ (object);
			geometry.dispose();
			if (material instanceof THREE.Material) material.dispose();
		});
		group.clear();
		for (const label of labels) label.element.remove();
		labels = [];
	}

	return { rebuild, layout };
}

/**
 * @param {{x: number, y: number}[]} placed
 * @param {number} x
 * @param {number} desired
 * @param {number} height
 */
function freeSlot(placed, x, desired, height) {
	for (const offset of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
		const y = desired + offset * LABEL_STEP_PX;
		if (y < LABEL_MARGIN_PX || y > height - LABEL_MARGIN_PX) continue;
		const overlaps = placed.some(
			(other) => Math.abs(other.x - x) <= 64 && Math.abs(other.y - y) <= 24,
		);
		if (!overlaps) return y;
	}
	return null;
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}
