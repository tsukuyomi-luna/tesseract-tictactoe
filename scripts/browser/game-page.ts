import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Euler, PerspectiveCamera, Vector3 } from "three";

import {
	CAMERA_FOV_DEG,
	CUBE_EDGE,
	DEFAULT_DISTANCE,
	DEFAULT_ROTATION,
	cameraDepth,
} from "../../src/ui/board/camera.js";

export type Coordinate = readonly [number, number, number, number];

export type LocalSetup = {
	mode: "local" | "cpu";
	size: 3 | 4;
	human?: "O" | "X";
	difficulty?: "weak" | "normal" | "strong";
};

const MODE_LABEL = { local: "ふたりで", cpu: "CPU", online: "オンライン" } as const;
const DIFFICULTY_LABEL = { weak: "弱い", normal: "ふつう", strong: "強い" } as const;

/** 駒の移動・着手の弾み・カメラの回転がすべて止まるまで待つ。 */
export async function settled(page: Page): Promise<void> {
	await expect(page.locator("#board")).toHaveAttribute("data-animating", "false");
}

async function openSetup(page: Page): Promise<void> {
	if (!(await page.locator("#setup").isVisible())) await page.locator("#new-game").click();
	await expect(page.locator("#setup")).toBeVisible();
}

export async function startLocal(page: Page, setup: LocalSetup): Promise<void> {
	await openSetup(page);
	await page.getByRole("radio", { name: MODE_LABEL[setup.mode] }).check();
	await page.getByRole("radio", { name: `${setup.size}⁴` }).check();
	if (setup.mode === "cpu") {
		await page.getByRole("radio", { name: setup.human === "X" ? "後手 ×" : "先手 ○" }).check();
		await page.getByRole("radio", { name: DIFFICULTY_LABEL[setup.difficulty ?? "normal"] }).check();
	}
	await page.locator("#start").click();
	await expect(page.locator("#setup")).toBeHidden();
	await settled(page);
}

export async function startOnline(page: Page, passphrase: string, size: 3 | 4): Promise<void> {
	await openSetup(page);
	await page.getByRole("radio", { name: "オンライン" }).check();
	await page.getByRole("radio", { name: `${size}⁴` }).check();
	await page.locator("#passphrase").fill(passphrase);
	await page.locator("#start").click();
	await expect(page.locator("#setup")).toBeHidden();
}

/** 全体図のセルを押す。スマホの縮小表示では、先に全体図を拡げる。 */
export async function selectOnMinimap(page: Page, coordinate: Coordinate): Promise<void> {
	const expand = page.locator(".minimap-expand");
	if (await expand.isVisible()) await expand.click();
	await page.locator(`.minimap-cell[aria-label^="(${coordinate.join(", ")})"]`).click();
}

export async function placeOnMinimap(page: Page, coordinate: Coordinate): Promise<void> {
	await selectOnMinimap(page, coordinate);
	await expect(page.locator("#confirm")).toBeEnabled();
	await page.locator("#confirm").click();
}

/**
 * 初期の視点で、断面内のセルが投影される位置をタップする。
 * 視点を戻してから呼ぶ。
 */
export async function tapCell(
	page: Page,
	size: number,
	coordinate: Coordinate,
	axis = 0,
): Promise<void> {
	await settled(page);
	const canvas = page.locator("#board");
	const box = await canvas.boundingBox();
	if (box == null) throw new Error("The board canvas is not visible.");

	const camera = new PerspectiveCamera(CAMERA_FOV_DEG, box.width / box.height, 0.1, 100);
	camera.position.z = cameraDepth(DEFAULT_DISTANCE, box.width / box.height);
	camera.updateMatrixWorld();
	const center = (size + 1) / 2;
	const shown = coordinate.filter((_, index) => index !== axis).map((value) => value - center);
	const point = new Vector3(...shown)
		.multiplyScalar(CUBE_EDGE / (size - 1))
		.applyEuler(new Euler(...DEFAULT_ROTATION))
		.project(camera);
	const position = { x: ((point.x + 1) * box.width) / 2, y: ((1 - point.y) * box.height) / 2 };

	if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches))
		await canvas.tap({ position });
	else await canvas.click({ position });
}

/** 全体図に置かれている駒の数。確定前後の手数の検証に使う。 */
export async function markCount(page: Page): Promise<number> {
	return await page.locator('.minimap-cell[data-mark="O"], .minimap-cell[data-mark="X"]').count();
}

export async function expectMarks(page: Page, count: number): Promise<void> {
	await expect(
		page.locator('.minimap-cell[data-mark="O"], .minimap-cell[data-mark="X"]'),
	).toHaveCount(count);
}

/** 盤と操作が画面に収まり、縦にも横にもスクロールしないこと。 */
export async function expectFitsViewport(page: Page): Promise<void> {
	const overflow = await page.evaluate(() => ({
		vertical: document.documentElement.scrollHeight - innerHeight,
		horizontal: document.documentElement.scrollWidth - innerWidth,
	}));
	expect(overflow).toEqual({ vertical: 0, horizontal: 0 });
	const controls = await page
		.locator("#confirm, #axis-buttons, #slice-buttons")
		.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().bottom));
	const height = page.viewportSize()?.height ?? 0;
	for (const bottom of controls) expect(bottom).toBeLessThanOrEqual(height);
}

/** 決着の演出が終わり、結果が表示されるまで待つ。 */
export async function finaleDone(page: Page): Promise<void> {
	await expect(page.locator("#app")).toHaveAttribute("data-finale", "done", { timeout: 20_000 });
	await settled(page);
}

/** ボタンなどのフォーカスを外し、画面全体へのキー操作として押す。 */
export async function pressKey(page: Page, key: string): Promise<void> {
	await page.evaluate(() => {
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	});
	await page.keyboard.press(key);
}
