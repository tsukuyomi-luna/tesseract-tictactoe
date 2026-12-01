import { readFile } from "node:fs/promises";

import { expect } from "@playwright/test";

import { launchChrome } from "./browser/chrome.ts";
import { openSite } from "./browser/dev-server.ts";
import { finaleDone, placeCell, startLocal } from "./browser/game-page.ts";

const PUBLIC = new URL("../public/", import.meta.url);

/** 実際の画面で立体ななめの決着を再現し、共有用の画像を public/ に書き出す。 */
async function main() {
	const { site, stop } = await openSite(undefined);
	const browser = await launchChrome();
	try {
		await captureOgImage(browser, site);
		await captureTouchIcon(browser);
	} finally {
		await browser.close();
		await stop();
	}
}

async function captureOgImage(browser: Awaited<ReturnType<typeof launchChrome>>, site: string) {
	const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
	await page.goto(site);
	await startLocal(page, { mode: "local", size: 4 });
	for (let value = 1; value <= 4; value += 1) {
		await placeCell(page, [1, value, value, 5 - value]);
		if (value < 4) await placeCell(page, [value + 1, 2, 3, value]);
	}
	await finaleDone(page);
	await expect(page.locator("#result-title")).toHaveText("○の勝ち（立体ななめ）");
	await page.screenshot({ path: new URL("og-image.png", PUBLIC).pathname });
	await page.close();
}

async function captureTouchIcon(browser: Awaited<ReturnType<typeof launchChrome>>) {
	const page = await browser.newPage({ viewport: { width: 180, height: 180 } });
	// 角の丸めは端末側が付けるため、背景を全面に塗る。
	const svg = (await readFile(new URL("favicon.svg", PUBLIC), "utf8")).replace('rx="14"', 'rx="0"');
	await page.setContent(
		`<body style="margin:0">${svg.replace("<svg ", '<svg width="180" height="180" ')}</body>`,
	);
	await page.screenshot({ path: new URL("apple-touch-icon.png", PUBLIC).pathname });
	await page.close();
}

await main();
