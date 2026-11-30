import * as THREE from "../../vendor/three/three.module.js";
import { toCoordinate } from "../domain/geometry.js";

const AXES = ["w", "x", "y", "z"];
/** @param {HTMLCanvasElement} canvas @param {HTMLElement} labels @param {(cell: number) => void} onSelect */
export function createRenderer(canvas, labels, onSelect) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
	camera.position.set(0, 0, 10);
	const cube = new THREE.Group();
	scene.add(cube);
	const sphere = new THREE.SphereGeometry(0.115, 16, 12);
	const ring = new THREE.TorusGeometry(0.17, 0.04, 8, 24);
	const bar = new THREE.BoxGeometry(0.38, 0.065, 0.065);
	/** @type {THREE.Mesh[]} */
	let targets = [];
	/** @type {{element: HTMLElement, position: THREE.Vector3}[]} */
	let axisLabels = [];
	let distance = 10;
	/** @type {Map<number, {x:number,y:number}>} */
	const pointers = new Map();
	let moved = false;
	let travel = 0;
	let pinchDistance = 0;
	const resetView = () => {
		cube.rotation.set(0.35, -0.55, 0.04);
		distance = 10;
		draw();
	};
	function draw() {
		const { width, height } = canvas.getBoundingClientRect();
		renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.position.z = distance * Math.max(1, 1 / camera.aspect);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		cube.updateMatrixWorld(true);
		/** @type {{x:number, y:number}[]} */
		const placed = [];
		for (const label of axisLabels) {
			const point = cube.localToWorld(label.position.clone()).project(camera);
			const x = Math.max(35, Math.min(width - 35, ((point.x + 1) * width) / 2));
			const desiredY = Math.max(70, Math.min(height - 80, ((1 - point.y) * height) / 2));
			let y = desiredY;
			for (const offset of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5]) {
				const candidate = desiredY + offset * 26;
				if (candidate < 60 || candidate > height - 65) continue;
				if (
					placed.every((other) => Math.abs(other.x - x) > 60 || Math.abs(other.y - candidate) > 24)
				) {
					y = candidate;
					break;
				}
			}
			placed.push({ x, y });
			label.element.style.left = `${x}px`;
			label.element.style.top = `${y}px`;
		}
		renderer.render(scene, camera);
	}
	/** @param {import('../domain/game.js').Game} game @param {number} axis @param {number} slice @param {number | null} selected @param {number} opacity */
	function update(game, axis, slice, selected, opacity) {
		cube.traverse((object) => {
			if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
				if (
					object.geometry instanceof THREE.BufferGeometry &&
					object.geometry !== sphere &&
					object.geometry !== ring &&
					object.geometry !== bar
				)
					object.geometry.dispose();
				const materials = Array.isArray(object.material) ? object.material : [object.material];
				for (const material of materials)
					if (material instanceof THREE.Material) material.dispose();
			}
		});
		cube.clear();
		targets = [];
		labels.replaceChildren();
		axisLabels = [];
		const size = game.geometry.size;
		const remaining = [0, 1, 2, 3].filter((value) => value !== axis);
		const winners = new Set(game.winningLines.flatMap((id) => [...game.geometry.lines[id]]));
		const half = (size - 1) / 2;
		cube.scale.setScalar(3 / (size - 1));
		const box = new THREE.BoxGeometry(size - 1, size - 1, size - 1);
		const frame = new THREE.LineSegments(
			new THREE.EdgesGeometry(box),
			new THREE.LineBasicMaterial({ color: 0x58718f, transparent: true, opacity: 0.45 }),
		);
		box.dispose();
		cube.add(frame);
		for (let cell = 0; cell < game.board.length; cell += 1) {
			const coordinate = toCoordinate(cell, size);
			if (coordinate[axis] !== slice) continue;
			const position = new THREE.Vector3(
				...remaining.map((dimension) => coordinate[dimension] - 1 - half),
			);
			const mark = game.board[cell];
			const winning = winners.has(cell);
			const color = winning
				? 0xffdc87
				: mark === "O"
					? 0xe5c489
					: mark === "X"
						? 0x91d5f4
						: 0xa5bcd6;
			const target = new THREE.Mesh(
				sphere,
				new THREE.MeshBasicMaterial({
					color,
					transparent: true,
					opacity: mark == null ? opacity : 1,
				}),
			);
			target.position.copy(position);
			target.userData["cell"] = cell;
			cube.add(target);
			targets.push(target);
			if (mark === "O") {
				const shape = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color }));
				shape.position.copy(position);
				cube.add(shape);
			}
			if (mark === "X") {
				for (const angle of [-Math.PI / 4, Math.PI / 4]) {
					const shape = new THREE.Mesh(bar, new THREE.MeshBasicMaterial({ color }));
					shape.rotation.z = angle;
					shape.position.copy(position);
					cube.add(shape);
				}
			}
			if (winning || selected === cell) {
				const halo = new THREE.Mesh(
					new THREE.SphereGeometry(winning ? 0.31 : 0.23, 20, 16),
					new THREE.MeshBasicMaterial({
						color: winning ? 0xffd77a : 0xffffff,
						transparent: true,
						opacity: winning ? 0.27 : 0.24,
						depthWrite: false,
					}),
				);
				halo.position.copy(position);
				cube.add(halo);
			}
		}
		for (let dimension = 0; dimension < 3; dimension += 1) {
			const start = [
				new THREE.Vector3(-half, -half, half),
				new THREE.Vector3(-half, -half, -half),
				new THREE.Vector3(half, half, -half),
			][dimension];
			const end = start.clone();
			end.setComponent(dimension, half + 0.12);
			cube.add(
				new THREE.ArrowHelper(
					end.clone().sub(start).normalize(),
					start,
					end.distanceTo(start),
					[0xb6a47d, 0x7ea5a7, 0x899bc5][dimension],
					0.16,
					0.08,
				),
			);
			for (const endpoint of [1, size]) {
				const position = start.clone();
				position.setComponent(dimension, endpoint === 1 ? -half - 0.15 : half + 0.25);
				const element = document.createElement("span");
				element.className = "axis-label";
				element.textContent = `${AXES[remaining[dimension]]} = ${endpoint}`;
				labels.append(element);
				axisLabels.push({ element, position });
			}
		}
		draw();
	}
	canvas.addEventListener("pointerdown", (event) => {
		canvas.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 1) {
			moved = false;
			travel = 0;
		} else moved = true;
		if (pointers.size === 2) pinchDistance = pointerDistance();
	});
	function pointerDistance() {
		const values = [...pointers.values()];
		return Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
	}
	canvas.addEventListener("pointermove", (event) => {
		const previous = pointers.get(event.pointerId);
		if (previous === undefined) return;
		const dx = event.clientX - previous.x,
			dy = event.clientY - previous.y;
		travel += Math.hypot(dx, dy);
		if (travel > 5) moved = true;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 2) {
			const next = pointerDistance();
			distance = Math.max(7, Math.min(20, (distance * pinchDistance) / next));
			pinchDistance = next;
			moved = true;
		} else {
			cube.rotation.y += dx * 0.008;
			cube.rotation.x += dy * 0.008;
		}
		draw();
	});
	canvas.addEventListener("pointerup", (event) => {
		if (!moved && pointers.size === 1) {
			const rect = canvas.getBoundingClientRect();
			// タッチでも選びやすいよう、投影後の中心から20px以内を選択範囲にする。
			const candidates = targets
				.map((target) => {
					const point = target.getWorldPosition(new THREE.Vector3()).project(camera);
					return {
						cell: Number(target.userData["cell"]),
						depth: point.z,
						distance: Math.hypot(
							((point.x + 1) * rect.width) / 2 - (event.clientX - rect.left),
							((1 - point.y) * rect.height) / 2 - (event.clientY - rect.top),
						),
					};
				})
				.filter((candidate) => candidate.distance <= 20)
				.toSorted((a, b) => a.distance - b.distance || a.depth - b.depth);
			if (candidates.length > 0) onSelect(candidates[0].cell);
		}
		pointers.delete(event.pointerId);
	});
	canvas.addEventListener("pointercancel", (event) => {
		pointers.delete(event.pointerId);
		moved = true;
	});
	canvas.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			distance = Math.max(7, Math.min(20, distance + event.deltaY * 0.012));
			draw();
		},
		{ passive: false },
	);
	new ResizeObserver(draw).observe(canvas);
	resetView();
	return { update, resetView };
}
