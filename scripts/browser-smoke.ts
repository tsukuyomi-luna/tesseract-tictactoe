import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { chromium, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { Euler, PerspectiveCamera, Vector3 } from "three";

import { startServer } from "./serve.ts";

const output = process.argv.at(2);
if (output === undefined) throw new Error("Provide a screenshot output directory.");
await mkdir(output, { recursive: true });
const server = await startServer(new URL("../_site/", import.meta.url), 0);
const address = server.address();
if (address == null || typeof address === "string")
	throw new Error("Expected a TCP server address.");
const origin = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch({
	executablePath: "/usr/bin/google-chrome",
	headless: true,
	args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
try {
	for (const viewport of [
		{ width: 1440, height: 1100 },
		{ width: 390, height: 844 },
	]) {
		const mobile = viewport.width === 390;
		const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile });
		const page = await context.newPage();
		page.setDefaultTimeout(15_000);
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("response", (response) => {
			if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
		});
		await page.route("**/*", async (route) => {
			if (new URL(route.request().url()).origin !== origin) {
				errors.push(`External request: ${route.request().url()}`);
				await route.abort();
			} else await route.continue();
		});
		await page.goto(origin, { waitUntil: "networkidle" });
		await expect(page.locator("#move-count")).toContainText("520");
		await expect(page.locator("#confirm")).toBeDisabled();
		await newGame(page, 4, "local");
		const opacity = page.locator("#opacity");
		const originalOpacity = await opacity.inputValue();
		const originalMoves = await page.locator("#move-count").innerText();
		const beforeOpacity = await page.locator("canvas").screenshot();
		await opacity.focus();
		await page.keyboard.press("End");
		await expect(opacity).toHaveValue("80");
		expect((await page.locator("canvas").screenshot()).equals(beforeOpacity)).toBe(false);
		await expect(page.locator("#move-count")).toHaveText(originalMoves);
		await opacity.focus();
		await page.keyboard.press("Home");
		for (let value = 10; value < Number(originalOpacity); value += 1)
			await page.keyboard.press("ArrowRight");
		await expect(opacity).toHaveValue(originalOpacity);
		await expect(page.locator("#move-count")).toHaveText(originalMoves);
		await canvasSelect(page, 4, [1, 1, 1, 1]);
		await expect(page.locator("#selected")).toHaveText("(1, 1, 1, 1)");
		await settled(page);
		await page.screenshot({
			path: resolve(output, `${mobile ? "mobile" : "desktop"}-selection.png`),
			fullPage: true,
		});
		await expect(page.locator("#move-count")).toContainText("0 手");
		await page.locator("#confirm").click();
		await expect(page.locator("#move-count")).toContainText("1 手");
		await expect(page.locator("#confirm")).toBeDisabled();
		await canvasSelect(page, 4, [1, 1, 1, 1]);
		await expect(page.locator("#confirm")).toBeDisabled();
		await page.locator("#undo").click();
		await expect(page.locator("#move-count")).toContainText("0 手");
		await canvasSelect(page, 4, [1, 1, 1, 1]);
		await page.locator('[data-axis="1"]').click();
		await expect(page.locator("#confirm")).toBeEnabled();
		await expect(page.locator("#selected")).toHaveText("(1, 1, 1, 1)");
		await expect(page.locator("#axis-labels")).not.toContainText("x =");
		await page.locator('[data-axis="0"]').click();
		await page.locator("#slice").focus();
		await page.keyboard.press("ArrowRight");
		await expect(page.locator("#slice-heading")).toHaveText("w = 2");
		await expect(page.locator("#confirm")).toBeDisabled();
		await page.getByRole("button", { name: "w = 1 を表示", exact: true }).click();
		const canvas = page.locator("canvas");
		await canvas.scrollIntoViewIfNeeded();
		const box = await canvas.boundingBox();
		if (box == null) throw new Error("Missing canvas.");
		await settled(page);
		const initial = await canvas.screenshot();
		let rotated: Buffer;
		if (mobile) {
			const session = await context.newCDPSession(page);
			await session.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [{ x: box.x + 130, y: box.y + 140 }],
			});
			await session.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [{ x: box.x + 200, y: box.y + 180 }],
			});
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			expect((await canvas.screenshot()).equals(initial)).toBe(false);
			rotated = await canvas.screenshot();
			await session.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [
					{ x: box.x + 100, y: box.y + 180 },
					{ x: box.x + 220, y: box.y + 180 },
				],
			});
			await session.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [
					{ x: box.x + 70, y: box.y + 180 },
					{ x: box.x + 250, y: box.y + 180 },
				],
			});
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		} else {
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 8 });
			await page.mouse.up();
			expect((await canvas.screenshot()).equals(initial)).toBe(false);
			rotated = await canvas.screenshot();
			await page.mouse.wheel(0, -150);
		}
		expect((await canvas.screenshot()).equals(rotated)).toBe(false);
		await expect(page.locator("#confirm")).toBeDisabled();
		await page.locator("#view-reset").click();
		await canvasSelect(page, 4, [1, 1, 1, 1]);
		await expect(page.locator("#selected")).toHaveText("(1, 1, 1, 1)");
		await page.locator("#restart").click();
		for (const size of [4, 3] as const) {
			await newGame(page, size, "local");
			await page.getByText("座標からセルを選ぶ", { exact: true }).click();
			for (let value = 1; value <= size; value += 1) {
				await coordinateMove(page, [value, 1, 1, 1]);
				if (value < size) await coordinateMove(page, [value, 2, 2, size]);
			}
			await expect(page.locator("#status")).toHaveText("○の勝利");
			await expect(page.locator("#result")).toBeVisible();
			const expected = Array.from({ length: size }, (_, index) => `(${index + 1}, 1, 1, 1)`).join(
				" → ",
			);
			await expect(page.locator("#winning-lines p").first()).toHaveText(expected);
			await expect(page.locator("#confirm")).toBeDisabled();
			await page.getByText("座標からセルを選ぶ", { exact: true }).click();
			for (const [axis, name] of ["w", "x", "y", "z"].entries()) {
				await page.locator(`[data-axis="${axis}"]`).click();
				await settled(page);
				const labels = await page.locator(".axis-label").allTextContents();
				const bounds = await page.locator(".axis-label").evaluateAll((nodes) =>
					nodes.map((node) => {
						const rect = node.getBoundingClientRect();
						return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
					}),
				);
				for (let a = 0; a < bounds.length; a += 1)
					for (let b = a + 1; b < bounds.length; b += 1) {
						const first = bounds[a],
							second = bounds[b];
						expect(
							first.right <= second.left ||
								first.left >= second.right ||
								first.bottom <= second.top ||
								first.top >= second.bottom,
						).toBe(true);
					}
				expect(labels).toEqual(
					["w", "x", "y", "z"].flatMap((value) =>
						value === name ? [] : [`${value} = 1`, `${value} = ${size}`],
					),
				);
				await page.getByRole("button", { name: `${name} = 1 を表示`, exact: true }).click();
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
				).toBe(true);
				await settled(page);
				await page.screenshot({
					path: resolve(output, `${mobile ? "mobile" : "desktop"}-${size}-${name}-win.png`),
					fullPage: true,
				});
			}
			await page.locator('[data-axis="0"]').click();
			await expect(page.locator("#winning-lines button")).toHaveCount(size);
			await page.locator("#winning-lines button").last().click();
			await expect(page.locator("#slice-heading")).toHaveText(`w = ${size}`);
			await page.locator("#undo").click();
			await expect(page.locator("#result")).toBeHidden();
			await expect(page.locator("#status")).toHaveText("○の番");
			await page.locator("#restart").click();
			await expect(page.locator("#move-count")).toContainText("0 手");
			for (const human of ["O", "X"]) {
				await newGame(page, size, "cpu", human);
				if (human === "X") {
					await expect(page.locator("#status")).toHaveText("×の番");
					await expect(page.locator("#move-count")).toContainText("1 手");
					await expect(page.locator("#undo")).toBeDisabled();
					await settled(page);
					await expect(page.locator(".recent-marker")).toBeVisible();
					await expect(page.locator("#status .mark")).toHaveCSS("color", "rgb(146, 205, 235)");
				}
				for (let turn = 0; turn < size ** 4; turn += 1) {
					await page.waitForFunction(
						() => !(document.querySelector("#status")?.textContent.includes("思考中") ?? true),
					);
					if ((await page.locator("#status").innerText()).includes("勝利")) break;
					const coordinate = await firstEmpty(page, size);
					await canvasSelect(page, size, coordinate);
					await expect(page.locator("#confirm")).toBeEnabled();
					await page.locator("#confirm").click();
				}
				await page.waitForFunction(
					() => !(document.querySelector("#status")?.textContent.includes("思考中") ?? true),
				);
				await expect(page.locator("#status")).toContainText("勝利");
				await expect(page.locator("#result")).toBeVisible();
				console.log(`Verified CPU ${size} / ${human} / ${viewport.width}px`);
				await settled(page);
				await page.screenshot({
					path: resolve(
						output,
						`${mobile ? "mobile" : "desktop"}-${size}-cpu-${human}-complete.png`,
					),
					fullPage: true,
				});
			}
		}
		// 後手の開始処理中に新しい対局へ切り替えても、古い応答は置かれない。
		await newGame(page, 4, "cpu", "X");
		await newGame(page, 3, "local");
		await page.waitForTimeout(250);
		await expect(page.locator("#move-count")).toContainText("0 手 / 81");
		expect(errors).toEqual([]);
		await context.close();
	}
	const motion = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	try {
		// 着手の開始時刻と切り替え中のフレーム時刻を同じ時計で測る。
		await motion.clock.install({ time: new Date("2030-01-01T00:00:00Z") });
		await motion.goto(origin);
		await newGame(motion, 4, "local");
		await motion.locator(".accessible summary").click();
		await coordinateMove(motion, [1, 2, 2, 3]);
		await motion.getByRole("button", { name: "(1, 2, 3, 2) 空", exact: true }).click();
		await settled(motion);
		await motion.locator(".accessible summary").click();
		await motion.locator("#board").scrollIntoViewIfNeeded();
		await motion.clock.pauseAt(new Date("2030-01-01T01:00:00Z"));
		const position = async (selector: string) => {
			const marker = motion.locator(selector);
			await expect(marker).toBeVisible();
			return await marker.evaluate((el) => [
				Number(el.style.left.slice(0, -2)),
				Number(el.style.top.slice(0, -2)),
			]);
		};
		const capture = async (phase: string) =>
			await motion.locator("#stage").screenshot({ path: resolve(output, phase + ".png") });
		for (const transition of ["axis", "slice"]) {
			const selector = ".recent-marker";
			const from = await position(selector);
			const chosen = transition === "axis" ? await position(".selection-marker") : null;
			const before = await capture(transition + "-before");
			const frames = transition === "axis" ? 340 : 200;
			const control = transition === "axis" ? '[data-axis="1"]' : "#slice-buttons button";
			await motion.locator(control).first().dispatchEvent("click");
			await expect(motion.locator("#board")).toHaveAttribute("data-moving", "true");
			expect(await position(selector)).toEqual(from);
			await motion.clock.runFor(frames);
			const mid = await position(selector);
			const during = await capture(transition + "-mid");
			if (transition === "axis") {
				await expect(motion.locator("#slice-heading")).toHaveText("x = 2");
				await expect(motion.locator("#selected")).toHaveText("(1, 2, 3, 2)");
				expect(await position(".selection-marker")).not.toEqual(chosen);
				await motion.locator("canvas").click({ position: { x: from[0], y: from[1] }, force: true });
				await expect(motion.locator("#selected")).toHaveText("(1, 2, 3, 2)");
			}
			await motion.clock.runFor(frames + 32);
			await settled(motion);
			const end = await position(selector);
			const after = await capture(transition + "-after");
			expect(during.equals(before) || during.equals(after)).toBe(false);
			const displacement = Math.hypot(end[0] - from[0], end[1] - from[1]);
			expect(displacement).toBeGreaterThan(5);
			const fraction = Math.hypot(mid[0] - from[0], mid[1] - from[1]) / displacement;
			expect(fraction).toBeGreaterThan(0.3);
			expect(fraction).toBeLessThan(0.7);
		}
		const ghost = await position(".recent-marker");
		await motion.locator("#board").click({ position: { x: ghost[0], y: ghost[1] }, force: true });
		await expect(motion.locator("#confirm")).toBeDisabled();
		await motion.locator("#ghosts").dispatchEvent("click");
		await expect(motion.locator(".recent-marker")).toBeHidden();
		await expect(motion.locator("#move-count")).toContainText("1 手");
		await motion.emulateMedia({ reducedMotion: "reduce" });
		await motion.locator(".accessible summary").dispatchEvent("click");
		await motion
			.getByRole("button", { name: "(2, 1, 3, 4) 空", exact: true })
			.dispatchEvent("click");
		for (const [axis, slice] of [2, 1, 3, 4].entries()) {
			await motion.locator(`[data-axis="${axis}"]`).dispatchEvent("click");
			await settled(motion);
			await expect(motion.locator("#slice")).toHaveValue(String(slice));
			await expect(motion.locator("#selected")).toHaveText("(2, 1, 3, 4)");
		}
		await motion.locator("#confirm").dispatchEvent("click");
		await settled(motion);
		await expect(motion.locator("#move-count")).toContainText("2 手");
		await expect(
			motion.getByRole("button", { name: "(2, 1, 3, 4) X", exact: true }),
		).toBeDisabled();
	} finally {
		await motion.close();
	}
	const drawPage = await browser.newPage();
	const marks =
		"OOOXOXOOXOXXXOXXOXOOOOXOXOXXOXXXXXOOOXOXXOXXXOOOOOXOXOXXOXOOXXOXXOOOOOXOOXXOOXOXOXXXXXOXXOOOXXOXOXOXXOXOOXXXOOOXXOXXXOOOXOXOOXXOOXXOOXOXXOOOXXOOXXOXOOXOOXXXOOXOXXOXXOOXXXXOOXOOOOXOOXOXXXOOXOOXOOXOXXOXXOOOXXOXXOXXXXOOOXXOXOOOXOXXOOOXOXOOOXXXOXOOXXXOOOXXXOXX";
	const own = marks.split("").flatMap((mark, cell) => (mark === "O" ? [cell] : []));
	const other = marks.split("").flatMap((mark, cell) => (mark === "X" ? [cell] : []));
	const drawMoves = own.flatMap((cell, index) => [cell, other[index]]);
	// 表示の検証では合法な満盤を初期状態にし、256手分のWebGL描画を省く。
	await drawPage.route("**/src/usecases/match.js", async (route) => {
		const response = await route.fetch();
		const source = await response.text();
		await route.fulfill({
			response,
			body: source.replace(
				"game: createGame(settings.size),",
				`game: ${JSON.stringify(drawMoves)}.reduce((game, cell) => play(game, cell), createGame(4)),`,
			),
		});
	});
	await drawPage.goto(origin, { waitUntil: "networkidle" });
	await expect(drawPage.locator("#move-count")).toContainText("256 手");
	await expect(drawPage.locator("#status")).toHaveText("引き分け");
	await expect(drawPage.locator("#status .mark")).toHaveCount(0);
	await expect(drawPage.locator("#status")).toHaveCSS("color", "rgb(230, 234, 242)");
	await expect(drawPage.locator("#confirm")).toBeDisabled();
	await expect(drawPage.locator("#result")).toBeHidden();
	await drawPage.close();
	const failedContext = await browser.newContext();
	const failedPage = await failedContext.newPage();
	await failedPage.addInitScript(() => {
		Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
			value() {
				throw new Error("Simulated WebGL initialization failure.");
			},
		});
	});
	await failedPage.goto(origin, { waitUntil: "networkidle" });
	await expect(failedPage.getByRole("alert")).toContainText("WebGL2");
	await expect(failedPage.getByRole("alert")).toContainText("盤面を表示できません");
	await expect(failedPage.locator("#status")).toHaveText("ゲームを開始できません");
	await expect(failedPage.locator("button:enabled, input:enabled, select:enabled")).toHaveCount(0);
	await failedContext.close();
	console.log(
		"Real UI passed: desktop/touch, canvas selection/confirmation, rotation/zoom, all axes, cross-slice wins, CPU completion in both sizes and seats.",
	);
} finally {
	await browser.close();
	await new Promise<void>((done, reject) => {
		server.close((error) => {
			if (error === undefined) done();
			else reject(error);
		});
	});
}

async function settled(page: Page) {
	await expect(page.locator("#board")).toHaveAttribute("data-animating", "false");
}

async function newGame(page: Page, size: number, mode: string, human = "O") {
	await page.locator("#size").selectOption(String(size));
	await page.locator("#mode").selectOption(mode);
	await page.locator("#human").selectOption(human);
	await page.locator("#difficulty").selectOption(human === "O" ? "strong" : "simple");
	await page.getByRole("button", { name: "この設定で新しく始める", exact: true }).click();
	await page.locator('[data-axis="0"]').click();
	await page.locator("#view-reset").click();
}
async function coordinateMove(page: Page, coordinate: number[]) {
	await page.getByRole("button", { name: `w = ${coordinate[0]} を表示`, exact: true }).click();
	await page.getByRole("button", { name: `(${coordinate.join(", ")}) 空`, exact: true }).click();
	await page.locator("#confirm").click();
}
async function canvasSelect(page: Page, size: number, coordinate: number[]) {
	await settled(page);
	const canvas = page.locator("canvas");
	await canvas.scrollIntoViewIfNeeded();
	const box = await canvas.boundingBox();
	if (box == null) throw new Error("Missing canvas.");
	const camera = new PerspectiveCamera(36, box.width / box.height, 0.1, 100);
	camera.position.z = 9 * Math.max(1, box.height / box.width);
	camera.updateMatrixWorld();
	const point = new Vector3(...coordinate.slice(1).map((value) => value - 1 - (size - 1) / 2))
		.multiplyScalar(3 / (size - 1))
		.applyEuler(new Euler(0.35, -0.55, 0.04))
		.project(camera);
	const position = { x: ((point.x + 1) * box.width) / 2, y: ((1 - point.y) * box.height) / 2 };
	if (await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches))
		await canvas.tap({ position });
	else await canvas.click({ position });
}
async function firstEmpty(page: Page, size: number) {
	for (let slice = 1; slice <= size; slice += 1) {
		await page.getByRole("button", { name: `w = ${slice} を表示`, exact: true }).click();
		const names = await page.locator("#cell-list button:enabled").allTextContents();
		if (names.length > 0) {
			// 手前のセルを優先すると、背後のセルとの投影の重なりを避けやすい。
			const coordinates = names.map((name) =>
				name.slice(1, name.indexOf(")")).split(", ").map(Number),
			);
			coordinates.sort((a, b) => b[3] - a[3] || a[1] - b[1]);
			return coordinates[0];
		}
	}
	throw new Error("No legal UI cell before terminal state.");
}
