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
	const sphere = new THREE.SphereGeometry(0.072, 12, 8);
	const ring = new THREE.TorusGeometry(0.155, 0.061, 12, 32);
	const bar = new THREE.BoxGeometry(0.43, 0.092, 0.112);
	const light = new THREE.DirectionalLight(0xffffff, 2.1);
	light.position.set(-3, 5, 8);
	scene.add(light, new THREE.AmbientLight(0xffffff, 1.45));
	const guides = new THREE.Group();
	cube.add(guides);
	const winningSegments = new THREE.LineSegments(
		new THREE.BufferGeometry(),
		new THREE.LineBasicMaterial({ color: 0xe5bf78 }),
	);
	winningSegments.visible = false;
	cube.add(winningSegments);
	const reduce = matchMedia("(prefers-reduced-motion: reduce)");
	const palette = AXES.map((axis) => getComputedStyle(canvas).getPropertyValue(`--${axis}`).trim());
	const offsets = [
		new THREE.Vector3(0.38, 0.28, -0.42),
		new THREE.Vector3(-0.42, 0.36, 0.28),
		new THREE.Vector3(0.32, -0.42, 0.38),
		new THREE.Vector3(-0.38, -0.28, 0.42),
	];
	/** @param {number} cell @param {number} size */
	function makeCell(cell, size) {
		const material = new THREE.MeshStandardMaterial({ roughness: 0.55 });
		/** @type {THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>} */
		const mesh = new THREE.Mesh(sphere, material);
		const cross = new THREE.Mesh(bar, material);
		cross.rotation.z = Math.PI / 2;
		mesh.add(cross);
		cube.add(mesh);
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
			popStart: -Infinity,
		};
	}
	/** @type {ReturnType<typeof makeCell>[]} */
	let cells = [];
	let previousAxis = -1,
		previousMoves = 0,
		previousSlice = -1;
	let recentCell = -1,
		selectedCell = -1;
	const recent = document.createElement("i"),
		selection = document.createElement("i");
	selection.className = "selection-marker";
	recent.className = "recent-marker";
	recent.title = "直前の相手の手";
	labels.append(selection, recent);
	let duration = 0,
		frameId = 0,
		startedAt = 0;
	/** @type {{element: HTMLElement, position: THREE.Vector3}[]} */
	let axisLabels = [];
	let distance = 9;
	/** @type {Map<number, {x:number,y:number}>} */
	const pointers = new Map();
	let moved = false;
	let travel = 0;
	let pinchDistance = 0;
	const resetView = () => {
		cube.rotation.set(0.35, -0.55, 0.04);
		distance = 9;
		draw();
	};
	function draw() {
		const { width, height } = canvas.getBoundingClientRect();
		if (
			canvas.width !== Math.floor(width * renderer.getPixelRatio()) ||
			canvas.height !== Math.floor(height * renderer.getPixelRatio())
		)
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
		for (const [index, marker] of /** @type {const} */ ([
			[selectedCell, selection],
			[recentCell, recent],
		])) {
			const item = cells[index];
			marker.hidden = index < 0 || !item.mesh.visible;
			if (marker.hidden) continue;
			const point = item.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
			marker.style.left = `${((point.x + 1) * width) / 2}px`;
			marker.style.top = `${((1 - point.y) * height) / 2}px`;
		}
		renderer.render(scene, camera);
	}
	/** @param {number} size @param {number} axis */
	function rebuildGuides(size, axis) {
		guides.traverse((object) => {
			if (object instanceof THREE.Mesh || object instanceof THREE.Line) {
				if (object.geometry instanceof THREE.BufferGeometry) object.geometry.dispose();
				if (object.material instanceof THREE.Material) object.material.dispose();
			}
		});
		guides.clear();
		for (const label of axisLabels) label.element.remove();
		axisLabels = [];
		const remaining = [0, 1, 2, 3].filter((i) => i !== axis);
		const half = (size - 1) / 2;
		cube.scale.setScalar(3 / (size - 1));
		const box = new THREE.BoxGeometry(size - 1, size - 1, size - 1);
		const frame = new THREE.LineSegments(
			new THREE.EdgesGeometry(box),
			new THREE.LineBasicMaterial({ color: 0x58718f, transparent: true, opacity: 0.45 }),
		);
		box.dispose();
		guides.add(frame);
		for (let dimension = 0; dimension < 3; dimension += 1) {
			const start = [
				new THREE.Vector3(-half, -half, half),
				new THREE.Vector3(-half, -half, -half),
				new THREE.Vector3(half, half, -half),
			][dimension];
			const end = start.clone();
			end.setComponent(dimension, half + 0.12);
			guides.add(
				new THREE.ArrowHelper(
					end.clone().sub(start).normalize(),
					start,
					end.distanceTo(start),
					new THREE.Color(palette[remaining[dimension]]),
					0.16,
					0.08,
				),
			);
			for (const endpoint of [1, size]) {
				const position = start.clone();
				position.setComponent(dimension, endpoint === 1 ? -half - 0.36 : half + 0.36);
				const element = document.createElement("span");
				element.className = "axis-label";
				element.textContent = `${AXES[remaining[dimension]]} = ${endpoint}`;
				element.style.color = palette[remaining[dimension]];
				labels.append(element);
				axisLabels.push({ element, position });
			}
		}
	}
	/** @param {number} now */
	function animate(now) {
		const t =
			duration && !reduce.matches ? Math.min(1, Math.max(0, (now - startedAt) / duration)) : 1;
		const ease = t * t * (3 - 2 * t);
		let running = t < 1;
		for (const item of cells) {
			item.mesh.position.lerpVectors(item.from, item.to, ease);
			const alpha = item.startAlpha + (item.alpha - item.startAlpha) * ease;
			item.material.opacity = alpha;
			item.material.transparent = alpha < 0.999;
			item.material.depthWrite = alpha >= 0.999;
			item.mesh.visible = alpha > 0.005;
			const pop = reduce.matches ? 1 : Math.min(1, Math.max(0, (now - item.popStart) / 240));
			item.mesh.scale.setScalar(0.48 + 0.52 * pop + 0.14 * Math.sin(Math.PI * pop));
			if (pop < 1) running = true;
		}
		winningSegments.visible =
			t === 1 && winningSegments.geometry.getAttribute("position").count > 0;
		canvas.dataset["moving"] = String(t < 1);
		canvas.dataset["animating"] = String(running);
		draw();
		frameId = running ? requestAnimationFrame(animate) : 0;
	}
	reduce.addEventListener("change", () => {
		if (reduce.matches && frameId) {
			cancelAnimationFrame(frameId);
			animate(performance.now());
		}
	});
	/** @param {import('../domain/game.js').Game} game @param {number} axis @param {number} slice @param {number | null} selected @param {number} opacity @param {boolean} ghosts @param {number} latest */
	function update(game, axis, slice, selected, opacity, ghosts, latest) {
		const size = game.geometry.size;
		const resized = cells.length !== game.board.length;
		if (resized) {
			for (const item of cells) {
				cube.remove(item.mesh);
				item.material.dispose();
			}
			cells = Array.from({ length: game.board.length }, (_, cell) => makeCell(cell, size));
		}
		if (resized || axis !== previousAxis) rebuildGuides(size, axis);
		const now = performance.now();
		const changed = axis !== previousAxis || slice !== previousSlice;
		duration =
			resized || reduce.matches
				? 0
				: changed
					? axis !== previousAxis
						? 680
						: 400
					: Math.max(0, startedAt + duration - now);
		if (changed && pointers.size > 0) moved = true;
		startedAt = now;
		selectedCell = selected ?? -1;
		recentCell = latest;
		const winners = new Set(game.winningLines.flatMap((id) => [...game.geometry.lines[id]]));
		const remaining = [0, 1, 2, 3].filter((i) => i !== axis);
		for (const item of cells) {
			const { mesh, material, coordinate, cell } = item;
			const delta = coordinate[axis] - slice;
			const mark = game.board[cell];
			item.active = delta === 0;
			item.from.copy(mesh.position);
			item.to.setComponent(0, coordinate[remaining[0]] - (size + 1) / 2);
			item.to.setComponent(1, coordinate[remaining[1]] - (size + 1) / 2);
			item.to.setComponent(2, coordinate[remaining[2]] - (size + 1) / 2);
			item.to.addScaledVector(offsets[axis], delta);
			item.startAlpha = mesh.visible ? material.opacity : 0;
			item.alpha = item.active
				? mark
					? 1
					: opacity
				: ghosts && mark && Math.abs(delta) === 1
					? 0.22
					: 0;
			mesh.geometry = mark === "O" ? ring : mark === "X" ? bar : sphere;
			mesh.rotation.z = mark === "X" ? Math.PI / 4 : 0;
			item.cross.visible = mark === "X";
			material.color.set(
				winners.has(cell)
					? "#ffcb54"
					: mark === "O"
						? "#e6b971"
						: mark === "X"
							? "#72bde2"
							: "#a5bcd6",
			);
			if (game.moves.length === previousMoves + 1 && game.moves.at(-1)?.cell === cell)
				item.popStart = now;
			if (!mark || reduce.matches) item.popStart = -Infinity;
		}
		const endpoints = game.winningLines.flatMap((id) => {
			const line = game.geometry.lines[id];
			const first = cells[line[0]],
				last = cells[line[size - 1]];
			return first.active && last.active ? [first.to, last.to] : [];
		});
		winningSegments.geometry.dispose();
		winningSegments.geometry = new THREE.BufferGeometry().setFromPoints(endpoints);
		previousMoves = game.moves.length;
		previousAxis = axis;
		previousSlice = slice;
		cancelAnimationFrame(frameId);
		animate(now);
	}
	canvas.addEventListener("pointerdown", (event) => {
		canvas.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 1) {
			moved = canvas.dataset["moving"] === "true";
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
		if (!moved && canvas.dataset["moving"] !== "true" && pointers.size === 1) {
			const rect = canvas.getBoundingClientRect();
			// タッチでも選びやすいよう、投影後の中心から20px以内を選択範囲にする。
			const candidates = cells
				.filter((item) => item.mesh.visible)
				.map((item) => {
					const point = item.mesh.getWorldPosition(new THREE.Vector3()).project(camera);
					return {
						cell: item.cell,
						active: item.active,
						depth: point.z,
						distance: Math.hypot(
							((point.x + 1) * rect.width) / 2 - (event.clientX - rect.left),
							((1 - point.y) * rect.height) / 2 - (event.clientY - rect.top),
						),
					};
				})
				.filter((candidate) => candidate.distance <= (candidate.active ? 20 : 10))
				.toSorted((a, b) => a.distance - b.distance || a.depth - b.depth);
			if (candidates[0]?.active) onSelect(candidates[0].cell);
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
