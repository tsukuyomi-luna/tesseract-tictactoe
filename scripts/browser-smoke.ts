import { expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";

import {
	launchChrome,
	prepareOutput,
	readArguments,
	VIEWPORTS,
	watchPage,
} from "./browser/chrome.ts";
import type { ViewportName } from "./browser/chrome.ts";
import { openSite } from "./browser/dev-server.ts";
import {
	expectFitsViewport,
	expectMarks,
	finaleDone,
	markCount,
	placeOnMinimap,
	pressKey,
	selectOnMinimap,
	settled,
	startLocal,
	tapCell,
} from "./browser/game-page.ts";
import type { Coordinate } from "./browser/game-page.ts";

type Capture = (page: Page, name: string) => Promise<void>;

const AXES = ["w", "x", "y", "z"] as const;
/** 勝者のない合法な満盤。表示の検証で256手分の描画を省くため、初期状態として差し込む。 */
const DRAW_MARKS =
	"OOOXOXOOXOXXXOXXOXOOOOXOXOXXOXXXXXOOOXOXXOXXXOOOOOXOXOXXOXOOXXOXXOOOOOXOOXXOOXOXOXXXXXOXXOOOXXOXOXOXXOXOOXXXOOOXXOXXXOOOXOXOOXXOOXXOOXOXXOOOXXOOXXOXOOXOOXXXOOXOXXOXXOOXXXXOOXOOOOXOOXOXXXOOXOOXOOXOXXOXXOOOXXOXXOXXXXOOOXXOXOOOXOXXOOOXOXOOOXXXOXOOXXXOOOXXXOXX";

async function main() {
	const { output, url } = readArguments();
	const capture = await prepareOutput(output);
	const { site, stop } = await openSite(url);
	const browser = await launchChrome();
	try {
		for (const name of ["desktop", "mobile"] as const)
			await checkPlay(browser, site, name, capture);
		for (const name of ["desktop", "laptop", "mobile", "small"] as const)
			await checkLayout(browser, site, name, capture);
		await checkMotion(browser, site, capture);
		await checkDraw(browser, site);
		await checkWebglFailure(browser, site);
		console.log("Browser checks passed.");
	} finally {
		await browser.close();
		await stop();
	}
}

/** 実際の操作で選択・確定・回転・軸の切り替え・決着・CPU 対局を一通り確かめる。 */
async function checkPlay(browser: Browser, site: string, name: ViewportName, capture: Capture) {
	const context = await browser.newContext(VIEWPORTS[name]);
	const page = await context.newPage();
	page.setDefaultTimeout(15_000);
	const errors: string[] = [];
	watchPage(page, new URL(site).origin, errors);
	try {
		await page.goto(site);
		await expect(page.locator("#setup")).toBeVisible();
		await expectFitsViewport(page);
		await capture(page, `${name}-setup`);

		await startLocal(page, { mode: "local", size: 4 });
		await checkEmptyOpacity(page);
		await checkCanvasSelection(page, name, capture);
		await checkRotation(page, name === "mobile");
		if (name === "desktop") await checkKeyboard(page);
		await checkMinimap(page);
		for (const size of [4, 3] as const) await checkWin(page, name, size, capture);
		for (const size of [4, 3] as const) {
			for (const human of ["O", "X"] as const) await checkCpuGame(page, name, size, human, capture);
		}
		await checkStaleCpuReply(page);
		expect(errors).toEqual([]);
	} finally {
		await context.close();
	}
}

async function checkEmptyOpacity(page: Page) {
	const canvas = page.locator("#board");
	await settled(page);
	const before = await canvas.screenshot();
	await openMenu(page);
	await page.locator("#empty-opacity").fill("80");
	await settled(page);
	expect((await canvas.screenshot()).equals(before)).toBe(false);
	await page.locator("#empty-opacity").fill("42");
	await closeMenu(page);
	await expectMarks(page, 0);
}

async function checkCanvasSelection(page: Page, name: ViewportName, capture: Capture) {
	await tapCell(page, 4, [1, 1, 1, 1]);
	await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 1, 1, 1)");
	await expect(page.locator("#confirm")).toBeEnabled();
	await expectMarks(page, 0);
	await settled(page);
	await capture(page, `${name}-selection`);

	await page.locator("#confirm").click();
	await expectMarks(page, 1);
	await expect(page.locator("#confirm")).toBeDisabled();
	await tapCell(page, 4, [1, 1, 1, 1]);
	await expect(page.locator("#confirm")).toBeDisabled();

	await openMenu(page);
	await page.locator("#undo").click();
	await expectMarks(page, 0);

	await tapCell(page, 4, [1, 1, 1, 1]);
	await axisButton(page, 1).click();
	await expect(page.locator("#confirm")).toBeEnabled();
	await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 1, 1, 1)");
	await expect(page.locator("#overlay")).not.toContainText("x =");
	await axisButton(page, 0).click();
	await sliceButton(page, 2).click();
	await expect(page.locator("#slice-tag")).toHaveText("w = 2");
	await expect(page.locator("#confirm")).toBeDisabled();
	await sliceButton(page, 1).click();
}

async function checkRotation(page: Page, touch: boolean) {
	const canvas = page.locator("#board");
	const box = await canvas.boundingBox();
	if (box == null) throw new Error("Missing canvas.");
	const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	const gestures = touch ? await touchGestures(page) : mouseGestures(page);
	await settled(page);

	const initial = await canvas.screenshot();
	await gestures.drag(center);
	const rotated = await canvas.screenshot();
	expect(rotated.equals(initial)).toBe(false);
	await gestures.zoom(center);
	expect((await canvas.screenshot()).equals(rotated)).toBe(false);
	expect(await page.evaluate(() => scrollY)).toBe(0);
	await expect(page.locator("#confirm")).toBeDisabled();

	await openMenu(page);
	await page.locator("#reset-view").click();
	await tapCell(page, 4, [1, 1, 1, 1]);
	await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 1, 1, 1)");
	await pressKey(page, "Escape");
	await expect(page.locator("#confirm")).toBeDisabled();
}

type Point = { x: number; y: number };

function mouseGestures(page: Page) {
	return {
		async drag({ x, y }: Point) {
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + 80, y + 40, { steps: 8 });
			await page.mouse.up();
		},
		async zoom({ x, y }: Point) {
			await page.mouse.move(x, y);
			await page.mouse.wheel(0, -200);
		},
	};
}

/** 1本指のドラッグで回転し、2本指を開いて拡大する。 */
async function touchGestures(page: Page) {
	const session = await page.context().newCDPSession(page);
	const touch = async (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]) =>
		await session.send("Input.dispatchTouchEvent", { type, touchPoints });
	return {
		async drag({ x, y }: Point) {
			await touch("touchStart", [{ x, y }]);
			await touch("touchMove", [{ x: x + 70, y: y + 40 }]);
			await touch("touchEnd", []);
		},
		async zoom({ x, y }: Point) {
			await touch("touchStart", [
				{ x: x - 60, y },
				{ x: x + 60, y },
			]);
			await touch("touchMove", [
				{ x: x - 100, y },
				{ x: x + 100, y },
			]);
			await touch("touchEnd", []);
		},
	};
}

/** 軸・断面・カーソル・確定・取り消しを、ボタンに刻んだキーで操作する。 */
async function checkKeyboard(page: Page) {
	await pressKey(page, "y");
	await expect(axisButton(page, 2)).toHaveAttribute("aria-pressed", "true");
	await pressKey(page, "3");
	await expect(page.locator("#slice-tag")).toHaveText("y = 3");
	await pressKey(page, "ArrowRight");
	await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 1, 3, 1)");
	await pressKey(page, "ArrowRight");
	await pressKey(page, "ArrowDown");
	await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 1, 4, 2)");
	await expect(page.locator("#slice-tag")).toHaveText("y = 4");
	await expectMarks(page, 0);
	await pressKey(page, "Enter");
	await expectMarks(page, 1);
	await pressKey(page, "u");
	await expectMarks(page, 0);
	await pressKey(page, "ArrowLeft");
	await pressKey(page, "Escape");
	await expect(page.locator("#confirm-coordinate")).toHaveText("");
	await pressKey(page, "w");
	await pressKey(page, "1");
	await pressKey(page, "r");
}

/** 全体図で選ぶと、そのセルを含む断面に移る。強調は断面軸ごとに変わる。 */
async function checkMinimap(page: Page) {
	await selectOnMinimap(page, [2, 3, 1, 4]);
	await expect(page.locator("#slice-tag")).toHaveText("w = 2");
	await expect(page.locator("#confirm")).toBeEnabled();
	await expect(page.locator(".minimap-board.in-slice")).toHaveCount(4);
	await axisButton(page, 3).click();
	await expect(page.locator("#slice-tag")).toHaveText("z = 4");
	await expect(page.locator(".minimap-board.in-slice")).toHaveCount(0);
	await expect(page.locator(".minimap-cell.in-slice")).toHaveCount(64);
	await expect(page.locator("#confirm-coordinate")).toHaveText("(2, 3, 1, 4)");
	await axisButton(page, 0).click();
	await pressKey(page, "Escape");
	await expectMarks(page, 0);
}

/** w だけが動く列で勝ち、演出のスキップ・再生と、全軸での見え方を確かめる。 */
async function checkWin(page: Page, name: ViewportName, size: 3 | 4, capture: Capture) {
	await startLocal(page, { mode: "local", size });
	for (let value = 1; value <= size; value += 1) {
		await placeOnMinimap(page, [value, 1, 1, 1]);
		if (value < size) await placeOnMinimap(page, [value, 2, 2, size]);
	}
	await expect(page.locator("#app")).toHaveAttribute("data-finale", "running");
	await expect(page.locator("#result")).toBeHidden();
	await expect(axisButton(page, 0)).toBeDisabled();
	await page.locator("#skip-finale").click();
	await finaleDone(page);

	await expect(page.locator("#result-title")).toHaveText("○ の勝ち");
	await expect(page.locator("#result-lines button")).toHaveText(["まっすぐ"]);
	const path = Array.from({ length: size }, (_, index) => `(${index + 1}, 1, 1, 1)`).join(" → ");
	await expect(page.locator("#result-path")).toHaveText(path);
	await expect(axisButton(page, 0).locator("small")).toHaveText("↗");
	await expect(axisButton(page, 1).locator("small")).toHaveText("=1");
	await expect(page.locator(".minimap-cell.winning")).toHaveCount(size);
	await expect(page.locator("#confirm")).toBeHidden();
	await expectFitsViewport(page);
	await capture(page, `${name}-${size}-finale`);

	for (const [axis, label] of AXES.entries()) {
		await axisButton(page, axis).click();
		await settled(page);
		await expectAxisLabels(page, label, size);
		await expectFitsViewport(page);
		await capture(page, `${name}-${size}-${label}-win`);
	}

	await page.locator("#replay-finale").click();
	await expect(page.locator("#app")).toHaveAttribute("data-finale", "running");
	await pressKey(page, "Escape");
	await finaleDone(page);

	await openMenu(page);
	await page.locator("#undo").click();
	await expect(page.locator("#result")).toBeHidden();
	await expect(page.locator("#turn")).toHaveText("○の番");
	await expect(page.locator("#app")).toHaveAttribute("data-finale", "none");
}

async function expectAxisLabels(page: Page, hidden: string, size: number) {
	const labels = page.locator(".axis-label");
	expect((await labels.allTextContents()).toSorted()).toEqual(
		AXES.flatMap((axis) =>
			axis === hidden ? [] : [`${axis} = 1`, `${axis} = ${size}`],
		).toSorted(),
	);
	const boxes = await labels.evaluateAll((nodes) =>
		nodes.map((node) => {
			const { left, right, top, bottom } = node.getBoundingClientRect();
			return { left, right, top, bottom };
		}),
	);
	for (const [index, a] of boxes.entries()) {
		for (const b of boxes.slice(index + 1)) {
			const separate =
				a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
			expect(separate).toBe(true);
		}
	}
}

/** CPU と最後まで打ち切る。先手は強い CPU、後手は弱い CPU と対局する。 */
async function checkCpuGame(
	page: Page,
	name: ViewportName,
	size: 3 | 4,
	human: "O" | "X",
	capture: Capture,
) {
	await startLocal(page, {
		mode: "cpu",
		size,
		human,
		difficulty: human === "O" ? "strong" : "weak",
	});
	if (human === "X") {
		await expectMarks(page, 1);
		await expect(page.locator("#turn")).toHaveText("×あなたの番");
		await expect(page.locator("#turn-mark")).toHaveCSS("color", "rgb(114, 189, 226)");
		await settled(page);
		await expect(page.locator(".latest-marker")).toBeVisible();
	}
	const ended = page.locator("#app[data-phase='ended']");
	while (!(await ended.isVisible())) {
		const before = await markCount(page);
		await placeOnMinimap(page, await firstEmpty(page));
		// 人間の手と CPU の応答の2手が置かれるか、どちらかで決着するまで待つ。
		await expect
			.poll(async () => (await ended.isVisible()) || (await markCount(page)) >= before + 2)
			.toBe(true);
	}
	await finaleDone(page);
	await expect(page.locator("#result-title")).toHaveText(/あなたの(勝ち|負け)/u);
	console.log(`CPU game finished: ${name} ${size} ${human}`);
	await capture(page, `${name}-${size}-cpu-${human}`);
}

async function firstEmpty(page: Page): Promise<Coordinate> {
	const label = await page
		.locator('.minimap-cell[data-mark=""]')
		.first()
		.getAttribute("aria-label");
	const match = /^\((\d), (\d), (\d), (\d)\)/u.exec(label ?? "");
	if (match == null) throw new Error("No empty cell on the minimap.");
	return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

/** 後手の CPU 対局の初手を待つ間に別の対局へ移っても、古い応答は置かれない。 */
async function checkStaleCpuReply(page: Page) {
	await startLocal(page, { mode: "cpu", size: 4, human: "X" });
	await startLocal(page, { mode: "local", size: 3 });
	await page.waitForTimeout(600);
	expect(await markCount(page)).toBe(0);
}

/** PC とスマホの各画面サイズで、対局中・選択中・決着後・設定が収まること。 */
async function checkLayout(browser: Browser, site: string, name: ViewportName, capture: Capture) {
	const context = await browser.newContext(VIEWPORTS[name]);
	const page = await context.newPage();
	const errors: string[] = [];
	watchPage(page, new URL(site).origin, errors);
	try {
		await page.goto(site);
		await expectFitsViewport(page);
		await capture(page, `layout-${name}-setup`);
		await startLocal(page, { mode: "local", size: 4 });
		const moves: Coordinate[] = [
			[1, 2, 2, 2],
			[2, 1, 3, 4],
			[1, 2, 3, 3],
			[3, 3, 1, 2],
			[2, 2, 2, 2],
			[1, 1, 4, 4],
		];
		for (const move of moves) await placeOnMinimap(page, move);
		await axisButton(page, 1).click();
		await selectOnMinimap(page, [2, 2, 4, 1]);
		await settled(page);
		await expectFitsViewport(page);
		await capture(page, `layout-${name}-selection`);
		await openMenu(page);
		await capture(page, `layout-${name}-menu`);
		await closeMenu(page);

		for (const value of [3, 4] as const) {
			await placeOnMinimap(page, [value, 2, 2, 2]);
			if (value === 3) await placeOnMinimap(page, [4, 4, 4, 1]);
		}
		await finaleDone(page);
		await expectFitsViewport(page);
		await capture(page, `layout-${name}-finale`);
		expect(errors).toEqual([]);
	} finally {
		await context.close();
	}
}

/** 時計を止めて、軸・断面の切り替えの途中のフレームとマーカーの動きを測る。 */
async function checkMotion(browser: Browser, site: string, capture: Capture) {
	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	try {
		// 着手の時刻と切り替えのフレームの時刻を同じ時計で測る。
		await page.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
		await page.goto(site);
		await startLocal(page, { mode: "local", size: 4 });
		await placeOnMinimap(page, [1, 2, 2, 3]);
		await selectOnMinimap(page, [1, 2, 3, 2]);
		await settled(page);
		await page.clock.pauseAt(new Date("2030-01-01T01:00:00Z"));

		for (const transition of ["axis", "slice"] as const) {
			const from = await markerPosition(page.locator(".latest-marker"));
			const chosen =
				transition === "axis" ? await markerPosition(page.locator(".selection-marker")) : null;
			const before = await stageShot(page, capture, `motion-${transition}-start`);
			const control = transition === "axis" ? axisButton(page, 1) : sliceButton(page, 1);
			const half = transition === "axis" ? 340 : 200;
			await control.dispatchEvent("click");
			await expect(page.locator("#board")).toHaveAttribute("data-moving", "true");
			expect(await markerPosition(page.locator(".latest-marker"))).toEqual(from);

			await page.clock.runFor(half);
			const middle = await markerPosition(page.locator(".latest-marker"));
			const during = await stageShot(page, capture, `motion-${transition}-middle`);
			if (transition === "axis") {
				await expect(page.locator("#slice-tag")).toHaveText("x = 2");
				await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 2, 3, 2)");
				expect(await markerPosition(page.locator(".selection-marker"))).not.toEqual(chosen);
				await page.locator("#board").click({ position: { x: from[0], y: from[1] }, force: true });
				await expect(page.locator("#confirm-coordinate")).toHaveText("(1, 2, 3, 2)");
			}

			await page.clock.runFor(half + 400);
			await settled(page);
			const end = await markerPosition(page.locator(".latest-marker"));
			const after = await stageShot(page, capture, `motion-${transition}-end`);
			expect(during.equals(before) || during.equals(after)).toBe(false);
			const distance = Math.hypot(end[0] - from[0], end[1] - from[1]);
			expect(distance).toBeGreaterThan(5);
			const fraction = Math.hypot(middle[0] - from[0], middle[1] - from[1]) / distance;
			expect(fraction).toBeGreaterThan(0.3);
			expect(fraction).toBeLessThan(0.7);
		}

		// x = 1 では直前の駒が隣の断面のゴーストになり、押しても選べない。
		const ghost = await markerPosition(page.locator(".latest-marker"));
		await page.locator("#board").click({ position: { x: ghost[0], y: ghost[1] }, force: true });
		await expect(page.locator("#confirm")).toBeDisabled();
		await page.locator("#ghosts").dispatchEvent("click");
		await settled(page);
		await expect(page.locator(".latest-marker")).toBeHidden();
		await expectMarks(page, 1);
		await page.locator("#ghosts").dispatchEvent("click");

		await page.emulateMedia({ reducedMotion: "reduce" });
		await selectOnMinimap(page, [2, 1, 3, 4]);
		for (const [axis, slice] of [2, 1, 3, 4].entries()) {
			await axisButton(page, axis).dispatchEvent("click");
			await settled(page);
			await expect(page.locator("#board")).toHaveAttribute("data-moving", "false");
			await expect(sliceButton(page, slice)).toHaveAttribute("aria-pressed", "true");
			await expect(page.locator("#confirm-coordinate")).toHaveText("(2, 1, 3, 4)");
		}
		await page.locator("#confirm").dispatchEvent("click");
		await expectMarks(page, 2);
		await expect(page.locator('.minimap-cell[aria-label="(2, 1, 3, 4) ×"]')).toHaveCount(1);

		for (const value of [2, 3, 4]) {
			await placeOnMinimap(page, [value, 2, 2, 3]);
			if (value < 4) await placeOnMinimap(page, [value, 4, 4, 4]);
		}
		await expect(page.locator("#app")).toHaveAttribute("data-finale", "done");
		await expect(page.locator("#result")).toBeVisible();
		await capture(page, "motion-reduced-finale");
	} finally {
		await page.close();
	}
}

async function markerPosition(marker: Locator): Promise<[number, number]> {
	await expect(marker).toBeVisible();
	return await marker.evaluate((element) => {
		if (!(element instanceof HTMLElement)) throw new TypeError("Expected an element.");
		return [Number(element.style.left.slice(0, -2)), Number(element.style.top.slice(0, -2))];
	});
}

async function stageShot(page: Page, capture: Capture, name: string) {
	await capture(page, name);
	return await page.locator("#stage").screenshot();
}

async function checkDraw(browser: Browser, site: string) {
	const page = await browser.newPage();
	const own = DRAW_MARKS.split("").flatMap((mark, cell) => (mark === "O" ? [cell] : []));
	const other = DRAW_MARKS.split("").flatMap((mark, cell) => (mark === "X" ? [cell] : []));
	const moves = own.flatMap((cell, index) => [cell, other[index]]);
	await page.route("**/src/usecases/match.js", async (route) => {
		const response = await route.fetch();
		const source = await response.text();
		const replaced = source.replace(
			"game: createGame(settings.size),",
			`game: ${JSON.stringify(moves)}.reduce((game, cell) => play(game, cell), createGame(4)),`,
		);
		if (replaced === source) throw new Error("The draw fixture no longer matches match.js.");
		await route.fulfill({ response, body: replaced });
	});
	try {
		await page.goto(site);
		await startLocal(page, { mode: "local", size: 4 });
		await expectMarks(page, 256);
		await expect(page.locator("#turn")).toHaveText("引き分け");
		await expect(page.locator("#turn-mark")).toHaveText("");
		await expect(page.locator("#result-title")).toHaveText("引き分け");
		await expect(page.locator("#replay-finale")).toBeHidden();
		await expect(page.locator("#confirm")).toBeHidden();
	} finally {
		await page.close();
	}
}

async function checkWebglFailure(browser: Browser, site: string) {
	const page = await browser.newPage();
	await page.addInitScript(() => {
		Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
			value() {
				throw new Error("Simulated WebGL initialization failure.");
			},
		});
	});
	try {
		await page.goto(site);
		await expect(page.getByRole("alert")).toContainText("盤面を表示できません");
		await expect(page.getByRole("alert")).toContainText("WebGL2");
		await expect(page.locator("#turn-label")).toHaveText("ゲームを開始できません");
		await expect(page.locator("button:enabled, input:enabled")).toHaveCount(0);
	} finally {
		await page.close();
	}
}

function axisButton(page: Page, axis: number) {
	return page.locator(`#axis-buttons [data-axis="${axis}"]`);
}

function sliceButton(page: Page, slice: number) {
	return page.locator(`#slice-buttons [data-slice="${slice}"]`);
}

async function openMenu(page: Page) {
	await page.locator("#menu-button").click();
	await expect(page.locator("#menu")).toBeVisible();
}

async function closeMenu(page: Page) {
	await page.keyboard.press("Escape");
	await expect(page.locator("#menu")).toBeHidden();
}

await main();
