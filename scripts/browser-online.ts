import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { chromium, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { startServer } from "./serve.ts";

const directory = process.argv.at(2);
if (directory === undefined) throw new Error("Provide a screenshot directory.");
const output = resolve(directory);
await mkdir(output, { recursive: true });
const url = process.argv.at(3);
const server =
	url === undefined ? await startServer(new URL("../_site/", import.meta.url), 0) : null;
function siteUrl() {
	if (url !== undefined) return url;
	const address = server?.address();
	if (address == null || typeof address === "string")
		throw new Error("Expected a TCP server address.");
	return `http://127.0.0.1:${address.port}`;
}
const site = siteUrl();
const browser = await chromium.launch({
	executablePath: "/usr/bin/google-chrome",
	args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const errors: string[] = [];
function monitor(page: Page) {
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(message.text());
	});
	page.on("response", (response) => {
		if (response.status() >= 400)
			errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
	});
	page.on("pageerror", (error) => errors.push(error.message));
}
async function capture(page: Page, filename: string) {
	const summary = page.locator("details.accessible[open] > summary");
	if (await summary.isVisible()) await summary.click();
	await expect(page.locator("#board")).toHaveAttribute("data-animating", "false");
	await page.screenshot({ path: resolve(output, filename), fullPage: true });
}
async function create(page: Page, size: number, mark: string) {
	await page.goto(site);
	await page.locator("#mode").selectOption("online");
	await page.locator("#size").selectOption(String(size));
	await page.locator("#human").selectOption(mark);
	await page.locator("button[type=submit]").click();
}
async function connected(page: Page) {
	await expect(page.locator("#connection")).toHaveText("接続済み", { timeout: 30000 });
}
async function place(page: Page, w: number, z: number) {
	await page.locator('[data-axis="0"]').click();
	await page.getByRole("button", { name: `w = ${w} を表示`, exact: true }).click();
	const details = page.locator("details.accessible");
	if ((await details.getAttribute("open")) == null) await details.locator("summary").click();
	await page.getByRole("button", { name: `(${w}, 1, 1, ${z}) 空`, exact: true }).click();
	await page.locator("#confirm").click();
}

try {
	const blocked = await browser.newContext();
	try {
		let signalingAttempted = false;
		await blocked.routeWebSocket(/peerjs\.com/u, (socket) => {
			signalingAttempted = true;
			return socket.close();
		});
		await blocked.route(/peerjs\.com/u, (route) => route.abort());
		const page = await blocked.newPage();
		page.on("pageerror", (error) => errors.push(error.message));
		await create(page, 3, "O");
		await expect(page.locator("#connection")).toContainText("再接続", { timeout: 25000 });
		expect(signalingAttempted).toBe(true);
		await expect(page.locator("#confirm")).toBeDisabled();
		await expect(page.locator("#retry")).toBeEnabled();
		await capture(page, "online-signaling-blocked.png");
		await page.locator("#retry").click();
		await page.locator("#leave").click();
		await expect(page.locator("#online-panel")).toBeHidden();
		await expect(page.locator("#mode")).toBeEnabled();
	} finally {
		await blocked.close();
	}
	for (const [size, mark] of [
		[3, "X"],
		[4, "O"],
	] as const) {
		const hostContext = await browser.newContext({
			viewport: { width: 1440, height: 1000 },
			permissions: ["clipboard-read", "clipboard-write"],
		});
		const guestContext = await browser.newContext({
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			isMobile: true,
		});
		try {
			const host = await hostContext.newPage();
			const guest = await guestContext.newPage();
			monitor(host);
			monitor(guest);
			await create(host, size, mark);
			await expect(host.locator("#connection")).toContainText("招待を待って", { timeout: 25000 });
			await host.bringToFront();
			await host.locator("#copy-room").click();
			const invite = await host.evaluate(() => navigator.clipboard.readText());
			expect(invite).toBe(host.url());
			await guest.goto(invite);
			await connected(host);
			await connected(guest);
			const first = mark === "O" ? host : guest,
				second = mark === "O" ? guest : host;
			await expect(first.locator("#seats")).toContainText("あなた O ／ 相手 X");
			await expect(second.locator("#cell-list button").first()).toBeDisabled();
			for (const id of ["undo", "restart", "size", "human", "mode"])
				await expect(host.locator("#" + id)).toBeDisabled();
			await second.locator('[data-axis="2"]').click();
			await place(first, 1, 1);
			await expect(second.locator("#move-count")).toContainText("1 手");
			await expect(second.locator("#slice-heading")).toHaveText("y = 1");
			await expect(second.locator("#board")).toHaveAttribute("data-animating", "false");
			await expect(second.locator(".recent-marker")).toBeVisible();
			await expect(first.locator(".recent-marker")).toBeHidden();
			await expect(first.locator("#slice-heading")).toHaveText("w = 1");
			await guest.goto("about:blank");
			await expect(host.locator("#connection")).toContainText(/切れ|接続できません/u, {
				timeout: 30000,
			});
			await expect(host.locator("#cell-list button").last()).toBeDisabled();
			const third = await browser.newContext();
			try {
				const page = await third.newPage();
				await page.goto(invite);
				await expect(page.locator("#connection")).toContainText("すでに対局相手", {
					timeout: 30000,
				});
				await expect(page.locator("#confirm")).toBeDisabled();
			} finally {
				await third.close();
			}
			await guest.goto(invite);
			await connected(guest);
			await connected(host);
			await guest.reload();
			await connected(guest);
			await connected(host);
			await host.reload();
			await expect(host.locator("#connection")).toContainText("招待を待って", { timeout: 25000 });
			await guest.locator("#retry").click();
			await connected(host);
			await connected(guest);
			await expect(host.locator("#move-count")).toContainText("1 手");
			await expect(guest.locator("#move-count")).toContainText("1 手");
			for (let w = 2; w <= size; w++) {
				await place(second, w - 1, 2);
				await place(first, w, 1);
			}
			const views = [
				[host, "desktop"],
				[guest, "mobile"],
			] as const;
			for (const [page, label] of views) {
				await expect(page.locator("#status")).toContainText("○の勝利");
				await expect(page.locator("#winning-lines")).toContainText(`(${size}, 1, 1, 1)`);
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
				).toBe(true);
				await capture(page, `online-${size}-${label}.png`);
			}
			await first.locator("#rematch").click();
			await expect(second.locator("#seats")).toContainText("相手が再戦");
			await expect(second.locator("#status")).toContainText("勝利");
			await second.locator("#rematch").click();
			await expect(first.locator("#seats")).toContainText("あなた X ／ 相手 O · 第2局");
			await place(second, 1, 1);
			for (const [page, label] of views) {
				await expect(page.locator("#move-count")).toContainText("1 手");
				await capture(page, `online-${size}-rematch-${label}.png`);
			}
			await host.locator("#leave").click();
			await expect(host.locator("#online-panel")).toBeHidden();
			await guest.locator("#retry").click();
			await expect(guest.locator("#connection")).toContainText("部屋が見つかりません", {
				timeout: 25000,
			});
		} finally {
			await guestContext.close();
			await hostContext.close();
		}
	}
	expect(errors).toEqual([]);
	console.log("Online browser checks passed.");
} finally {
	await browser.close();
	server?.close();
}
