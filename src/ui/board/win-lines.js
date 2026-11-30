import * as THREE from "../../../vendor/three/three.module.js";

const GROW_DURATION_MS = 900;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * 完成した列を、見えている端のセル同士を結ぶ棒で描く。
 * セルは移動中も等間隔の一直線に並ぶため、端の2点だけを追えばよい。
 *
 * @param {THREE.Group} parent
 */
export function createWinLines(parent) {
	const material = new THREE.MeshBasicMaterial({ color: 0xffd36e });
	const geometry = new THREE.CylinderGeometry(0.035, 0.035, 1, 10, 1);
	/** @type {{mesh: THREE.Mesh, cells: readonly number[]}[]} */
	let bars = [];
	let grownAt = -Infinity;

	/**
	 * @param {readonly (readonly number[])[]} lines 並び順のセル列
	 * @param {number} now
	 * @param {boolean} reducedMotion
	 */
	function show(lines, now, reducedMotion) {
		const changed = lines.length !== bars.length;
		if (!changed) {
			bars = bars.map((bar, index) => ({ ...bar, cells: lines[index] }));
			return;
		}
		for (const bar of bars) parent.remove(bar.mesh);
		bars = lines.map((cells) => {
			const mesh = new THREE.Mesh(geometry, material);
			parent.add(mesh);
			return { mesh, cells };
		});
		grownAt = reducedMotion ? -Infinity : now;
	}

	/**
	 * @param {(cell: number) => {position: THREE.Vector3, visible: boolean}} locate 親座標でのセル位置
	 * @param {number} now
	 * @returns {boolean} 伸びる動きが続いているか
	 */
	function update(locate, now) {
		const growth = Math.min(1, Math.max(0, (now - grownAt) / GROW_DURATION_MS));
		const eased = 1 - (1 - growth) ** 3;
		for (const bar of bars) {
			const shown = bar.cells.map(locate).filter((cell) => cell.visible);
			bar.mesh.visible = shown.length > 1;
			if (!bar.mesh.visible) continue;
			const first = shown[0];
			const last = shown.at(-1) ?? first;

			const end = first.position.clone().lerp(last.position, eased);
			const length = first.position.distanceTo(end);
			bar.mesh.position.copy(first.position).lerp(end, 0.5);
			bar.mesh.scale.set(1, Math.max(length, 0.0001), 1);
			bar.mesh.quaternion.setFromUnitVectors(UP, end.clone().sub(first.position).normalize());
		}
		return growth < 1;
	}

	return { show, update };
}
