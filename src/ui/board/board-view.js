import * as THREE from "../../../vendor/three/three.module.js";
import { AXIS_NAMES } from "../view-state.js";
import { createAxisGuides } from "./axis-guides.js";
import {
	CAMERA_FOV_DEG,
	CUBE_EDGE,
	DEFAULT_DISTANCE,
	DEFAULT_ROTATION,
	MAX_DISTANCE,
	MIN_DISTANCE,
	cameraDepth,
} from "./camera.js";
import { createCellLayer } from "./cell-layer.js";
import { attachOrbitControl } from "./orbit-control.js";
import { createWinLines } from "./win-lines.js";

/**
 * @typedef {import('./cell-layer.js').CellFrame & Readonly<{
 *   cursor: number | null,
 *   latest: number | null,
 *   lines: readonly (readonly number[])[],
 * }>} BoardFrame
 */

/** 軸の切り替えは駒の組み変わりを追える長さにし、断面の送りはそれより短くする。 */
const AXIS_TRANSITION_MS = 680;
const SLICE_TRANSITION_MS = 400;
const ROTATE_RAD_PER_PX = 0.008;
/** 列を水平に置いたうえで、列を軸に倒して立方体の奥行きを見せる候補の角度。 */
const TILT_CANDIDATES = Array.from({ length: 16 }, (_, index) => (index * Math.PI) / 8);
/** 列を水平から少し傾け、右上がりに見せる。 */
const LINE_SLOPE_RAD = 0.18;

/**
 * three.js で1つの立方体を描き、断面の切り替えをセルの連続移動で見せる。
 *
 * @param {{
 *   canvas: HTMLCanvasElement,
 *   overlay: HTMLElement,
 *   onPick: (cell: number) => void,
 * }} options
 */
export function createBoardView({ canvas, overlay, onPick }) {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 1, 0.1, 100);
	const cube = new THREE.Group();
	scene.add(cube);
	const light = new THREE.DirectionalLight(0xffffff, 2.1);
	light.position.set(-3, 5, 8);
	scene.add(light, new THREE.AmbientLight(0xffffff, 1.45));

	const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
	const palette = AXIS_NAMES.map((name) =>
		getComputedStyle(canvas).getPropertyValue(`--${name}`).trim(),
	);
	const cells = createCellLayer(cube);
	const guides = createAxisGuides(cube, overlay, palette);
	const winLines = createWinLines(cube);
	const selectionMarker = marker("selection-marker");
	const latestMarker = marker("latest-marker");

	let size = 0;
	let axis = -1;
	let slice = -1;
	/** @type {number | null} */
	let cursor = null;
	/** @type {number | null} */
	let latest = null;
	let distance = DEFAULT_DISTANCE;
	let transition = { startedAt: 0, duration: 0 };
	/**
	 * @type {{
	 *   from: THREE.Quaternion,
	 *   to: THREE.Quaternion,
	 *   fromDistance: number,
	 *   toDistance: number,
	 *   startedAt: number,
	 *   duration: number,
	 * } | null}
	 */
	let turning = null;
	let frameId = 0;

	attachOrbitControl(canvas, {
		rotate(dx, dy) {
			turning = null;
			const yaw = new THREE.Quaternion().setFromAxisAngle(
				new THREE.Vector3(0, 1, 0),
				dx * ROTATE_RAD_PER_PX,
			);
			const pitch = new THREE.Quaternion().setFromAxisAngle(
				new THREE.Vector3(1, 0, 0),
				dy * ROTATE_RAD_PER_PX,
			);
			cube.quaternion.premultiply(yaw).premultiply(pitch);
			requestDraw();
		},
		zoom(scale) {
			distance = Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, distance * scale));
			requestDraw();
		},
		tap(point) {
			if (isMoving()) return;
			const cell = cells.pick(point, camera, viewport());
			if (cell != null) onPick(cell);
		},
	});
	reducedMotion.addEventListener("change", () => {
		if (reducedMotion.matches) {
			transition = { startedAt: 0, duration: 0 };
			turning = null;
		}
		requestDraw();
	});
	new ResizeObserver(requestDraw).observe(canvas);

	/** @param {BoardFrame} frame */
	function show(frame) {
		const now = performance.now();
		const nextSize = frame.game.geometry.size;
		const resized = nextSize !== size;
		if (resized) {
			size = nextSize;
			cells.reset(size);
			cube.scale.setScalar(CUBE_EDGE / (size - 1));
		}
		if (resized || frame.axis !== axis) guides.rebuild(size, frame.axis);

		const axisChanged = frame.axis !== axis;
		const sliceChanged = frame.slice !== slice;
		if (resized || reducedMotion.matches) transition = { startedAt: now, duration: 0 };
		else if (axisChanged || sliceChanged)
			transition = {
				startedAt: now,
				duration: axisChanged ? AXIS_TRANSITION_MS : SLICE_TRANSITION_MS,
			};
		else
			transition = {
				startedAt: now,
				duration: Math.max(0, transition.startedAt + transition.duration - now),
			};

		axis = frame.axis;
		slice = frame.slice;
		cursor = frame.cursor;
		latest = frame.latest;
		canvas.dataset["axis"] = AXIS_NAMES[axis];
		cells.retarget(frame, now, reducedMotion.matches);
		winLines.show(frame.lines, now, reducedMotion.matches);
		cancelAnimationFrame(frameId);
		animate(now);
	}

	/**
	 * 列の両端の移動先を結ぶ向きが画面の横になるよう、立方体を回す。
	 *
	 * @param {number} fromCell
	 * @param {number} toCell
	 * @param {number} duration
	 */
	function orientAlong(fromCell, toCell, duration) {
		const start = cells.target(fromCell);
		const end = cells.target(toCell);
		const target = lineView(end.clone().sub(start).normalize(), cube.quaternion);
		const fitted = fittingDistance(Math.max(start.length(), end.length()) * cube.scale.x);
		if (reducedMotion.matches || duration === 0) {
			cube.quaternion.copy(target);
			distance = fitted;
			turning = null;
		} else {
			turning = {
				from: cube.quaternion.clone(),
				to: target,
				fromDistance: distance,
				toDistance: fitted,
				startedAt: performance.now(),
				duration,
			};
		}
		requestDraw();
	}

	function resetView() {
		turning = null;
		cube.rotation.set(DEFAULT_ROTATION[0], DEFAULT_ROTATION[1], DEFAULT_ROTATION[2]);
		distance = DEFAULT_DISTANCE;
		requestDraw();
	}

	function isMoving() {
		return canvas.dataset["moving"] === "true";
	}

	function requestDraw() {
		if (frameId === 0) frameId = requestAnimationFrame(animate);
	}

	/** @param {number} now */
	function animate(now) {
		const progress =
			transition.duration === 0
				? 1
				: Math.min(1, Math.max(0, (now - transition.startedAt) / transition.duration));
		const ease = progress * progress * (3 - 2 * progress);
		const popping = cells.step(ease, now);
		const rotating = stepTurning(now);
		const growing = winLines.update(cells.locate, now);

		canvas.dataset["moving"] = String(progress < 1);
		const running = progress < 1 || popping || rotating || growing;
		canvas.dataset["animating"] = String(running);
		draw();
		frameId = running ? requestAnimationFrame(animate) : 0;
	}

	/** @param {number} now */
	function stepTurning(now) {
		if (turning == null) return false;
		const progress = Math.min(1, (now - turning.startedAt) / turning.duration);
		const ease = progress * progress * (3 - 2 * progress);
		cube.quaternion.slerpQuaternions(turning.from, turning.to, ease);
		distance = turning.fromDistance + (turning.toDistance - turning.fromDistance) * ease;
		if (progress >= 1) turning = null;
		return progress < 1;
	}

	function draw() {
		const { width, height } = viewport();
		if (width === 0 || height === 0) return;
		const ratio = renderer.getPixelRatio();
		if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio))
			renderer.setSize(width, height, false);
		camera.aspect = width / height;
		camera.position.set(0, 0, cameraDepth(distance, camera.aspect));
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
		cube.updateMatrixWorld(true);

		guides.layout(camera, { width, height });
		placeMarker(selectionMarker, cursor);
		placeMarker(latestMarker, latest);
		renderer.render(scene, camera);
	}

	/**
	 * @param {HTMLElement} element
	 * @param {number | null} cell
	 */
	function placeMarker(element, cell) {
		const position = cell == null ? null : cells.screenPosition(cell, camera, viewport());
		element.hidden = position == null || !position.visible;
		if (position == null) return;
		element.style.left = `${position.x}px`;
		element.style.top = `${position.y}px`;
	}

	function viewport() {
		const rect = canvas.getBoundingClientRect();
		return { width: rect.width, height: rect.height };
	}

	/** @param {string} className */
	function marker(className) {
		const element = document.createElement("i");
		element.className = className;
		element.hidden = true;
		overlay.append(element);
		return element;
	}

	resetView();
	return { show, orientAlong, resetView, isMoving };
}

/**
 * 断面の外へずれたセルまで含めて、原点から半径 `radius` の球が画角に収まる距離。
 *
 * @param {number} radius
 */
function fittingDistance(radius) {
	const cubeRadius = (CUBE_EDGE * Math.sqrt(3)) / 2;
	const halfFov = ((CAMERA_FOV_DEG / 2) * Math.PI) / 180;
	const reach = Math.max(radius, cubeRadius);
	// 手前に来る点ほど大きく投影されるため、半径の分だけ奥へ下がる。
	const needed = reach / Math.tan(halfFov) + reach;
	return Math.min(MAX_DISTANCE, Math.max(DEFAULT_DISTANCE, needed));
}

/**
 * 列の向きを画面の横に合わせ、立方体のどの辺も視線と重ならない傾きを選ぶ。
 *
 * @param {THREE.Vector3} direction 立方体の座標での列の向き
 * @param {THREE.Quaternion} current
 */
function lineView(direction, current) {
	const horizontal = new THREE.Vector3(1, 0, 0);
	const align = new THREE.Quaternion().setFromUnitVectors(direction, horizontal);
	const slope = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), LINE_SLOPE_RAD);
	const edges = [
		new THREE.Vector3(1, 0, 0),
		new THREE.Vector3(0, 1, 0),
		new THREE.Vector3(0, 0, 1),
	];

	let best = align;
	let bestScore = -Infinity;
	for (const angle of TILT_CANDIDATES) {
		const tilt = new THREE.Quaternion().setFromAxisAngle(horizontal, angle);
		const candidate = slope.clone().multiply(tilt).multiply(align);
		// 視線方向に最も近い辺でも、画面上で長く見えるほど立体として読み取りやすい。
		const visibility = Math.min(
			...edges.map((edge) => {
				const z = edge.clone().applyQuaternion(candidate).z;
				return Math.sqrt(1 - z * z);
			}),
		);
		const score = visibility - 0.05 * candidate.angleTo(current);
		if (score > bestScore) {
			best = candidate;
			bestScore = score;
		}
	}
	return best;
}
