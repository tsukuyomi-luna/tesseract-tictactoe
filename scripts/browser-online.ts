import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";

import {
	launchChrome,
	prepareOutput,
	readArguments,
	VIEWPORTS,
	watchPage,
} from "./browser/chrome.ts";
import type { ViewportName } from "./browser/chrome.ts";
import { DEV_LUNA_TOKEN, openSite } from "./browser/dev-server.ts";
import {
	expectFitsViewport,
	expectMarks,
	finaleDone,
	placeCell,
	settled,
	startOnline,
	tapCell,
} from "./browser/game-page.ts";
import { LunaSide } from "./browser/luna-side.ts";

type Capture = (page: Page, name: string) => Promise<void>;
type Player = { page: Page; label: string };

/** サーバーの再接続の待ち時間（1 + 2 + 4 + 8 秒）を越えて待つ。 */
const GIVE_UP_TIMEOUT_MS = 30_000;

async function main() {
	const { output, url } = readArguments();
	const capture = await prepareOutput(output);
	const { site, stop } = await openSite(url);
	const browser = await launchChrome();
	try {
		await checkCrossOriginRejected(site);
		await checkUnreachableRoom(browser, site, capture);
		await checkMatch(browser, site, 3, capture);
		await checkMatch(browser, site, 4, capture);
		// 公開中のサイトでは、本物のルナを呼び出してしまうので確かめない。
		if (url === undefined) await checkLunaCall(browser, site, capture);
		console.log("Online checks passed.");
	} finally {
		await browser.close();
		await stop();
	}
}

/** 別のサイトのページからは部屋に接続できない。同じ要求でも自サイトの Origin なら接続できる。 */
async function checkCrossOriginRejected(site: string) {
	expect(await upgradeStatus(site, "https://example.com")).toBe(403);
	expect(await upgradeStatus(site, new URL(site).origin)).toBe(101);
}

async function upgradeStatus(site: string, origin: string): Promise<number> {
	const endpoint = new URL("/api/rooms/origin-check", site);
	const request = (endpoint.protocol === "https:" ? httpsRequest : httpRequest)(endpoint, {
		headers: {
			Connection: "Upgrade",
			Upgrade: "websocket",
			"Sec-WebSocket-Version": "13",
			"Sec-WebSocket-Key": randomBytes(16).toString("base64"),
			Origin: origin,
		},
	});
	const status = new Promise<number>((resolve, reject) => {
		request.once("upgrade", (_, socket) => {
			socket.destroy();
			resolve(101);
		});
		request.once("response", (response) => {
			response.resume();
			resolve(response.statusCode ?? 0);
		});
		request.once("error", reject);
	});
	request.end();
	return await status;
}

/** 部屋に届かないときは再接続を試み、諦めたら再接続と退室を案内する。 */
async function checkUnreachableRoom(browser: Browser, site: string, capture: Capture) {
	const context = await browser.newContext(VIEWPORTS.mobile);
	const errors: string[] = [];
	try {
		let attempts = 0;
		await context.routeWebSocket(/\/api\/rooms\//u, (socket) => {
			attempts += 1;
			return socket.close();
		});
		const page = await context.newPage();
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(site);
		await startOnline(page, "とどかない部屋", 4);
		await expect(page.locator("#notice")).toHaveText("再接続しています", { timeout: 10_000 });
		await expect(page.locator("#lobby-state")).toHaveText("接続できません", {
			timeout: GIVE_UP_TIMEOUT_MS,
		});
		expect(attempts).toBeGreaterThan(1);
		await expect(page.locator("#retry")).toBeVisible();
		await expect(page.locator("#confirm")).toBeDisabled();
		await capture(page, "online-unreachable-mobile");
		await page.locator("#leave").click();
		await expect(page.locator("#setup")).toBeVisible();
		expect(new URL(page.url()).searchParams.has("room")).toBe(false);
		expect(errors).toEqual([]);
	} finally {
		await context.close();
	}
}

/**
 * PC とスマホのふたりが合言葉で同じ部屋に入り、観戦・切断と再接続・決着・再戦・退室を通す。
 * 3⁴ では PC が部屋を作って招待リンクを送り、4⁴ ではスマホが部屋を作って PC が合言葉を打つ。
 */
async function checkMatch(browser: Browser, site: string, size: 3 | 4, capture: Capture) {
	const passphrase = `てすと${size}-${Date.now().toString(36)}`;
	const origin = new URL(site).origin;
	const errors: string[] = [];
	const contexts: BrowserContext[] = [];
	const open = async (name: ViewportName, permissions: string[] = []) => {
		const context = await browser.newContext({ ...VIEWPORTS[name], permissions });
		contexts.push(context);
		const page = await context.newPage();
		page.setDefaultTimeout(20_000);
		watchPage(page, origin, errors);
		return page;
	};
	try {
		const desktop = await open("desktop", ["clipboard-read", "clipboard-write"]);
		const mobile = await open("mobile");
		const host: Player =
			size === 3 ? { page: desktop, label: "desktop" } : { page: mobile, label: "mobile" };
		const guest: Player =
			size === 3 ? { page: mobile, label: "mobile" } : { page: desktop, label: "desktop" };

		await host.page.goto(site);
		await startOnline(host.page, passphrase, size);
		await expect(host.page.locator("#lobby-state")).toHaveText("相手を待っています");
		await expect(host.page.locator("#lobby-word")).toHaveText(passphrase);
		await expect(host.page.locator("#turn")).toHaveText("");
		await settled(host.page);
		await capture(host.page, `online-${size}-waiting-${host.label}`);

		const invite = `${site.replace(/\/$/u, "")}/?room=${encodeURIComponent(passphrase)}`;
		if (size === 3) {
			await host.page.locator("#copy-invite").click();
			const copied = await host.page.evaluate(async () => await navigator.clipboard.readText());
			expect(new URL(copied).searchParams.get("room")).toBe(passphrase);
			await guest.page.goto(copied);
		} else {
			await guest.page.goto(site);
			await startOnline(guest.page, passphrase, 3);
		}
		await expect(host.page.locator("#lobby")).toBeHidden();
		await expect(guest.page.locator("#lobby")).toBeHidden();
		await expectMarks(guest.page, 0);
		await expect(guest.page.locator("#slice-buttons button")).toHaveCount(size);
		await expect(host.page.locator("#turn")).toHaveText("○あなたの番");
		await expect(guest.page.locator("#turn")).toHaveText("○相手の番");
		await expect(guest.page.locator("#confirm")).toBeDisabled();

		await guest.page.locator('#axis-buttons [data-axis="2"]').click();
		await tapCell(host.page, size, [1, 1, 1, 1]);
		await expect(host.page.locator("#confirm-coordinate")).toHaveText("(1, 1, 1, 1)");
		await host.page.locator("#confirm").click();
		await expectMarks(guest.page, 1);
		await expect(guest.page.locator("#slice-tag")).toHaveText("y = 1");
		await settled(guest.page);
		await expect(guest.page.locator(".latest-marker")).toBeVisible();
		await expect(host.page.locator(".latest-marker")).toBeHidden();
		await expect(host.page.locator("#slice-tag")).toHaveText("w = 1");

		const spectator = await open("laptop");
		await spectator.goto(invite);
		await expect(spectator.locator("#room-watchers")).toHaveText("観戦中 · 1");
		await expect(spectator.locator("#turn")).toHaveText("×の番");
		await expectMarks(spectator, 1);
		await expect(host.page.locator("#room-watchers")).toHaveText("観戦 1");
		await capture(spectator, `online-${size}-spectator`);

		await guest.page.goto("about:blank");
		await expect(host.page.locator("#notice")).toHaveText("相手の接続が切れています");
		await guest.page.goto(invite);
		await expect(guest.page.locator("#turn")).toHaveText("×あなたの番");
		await expectMarks(guest.page, 1);
		await expect(host.page.locator("#notice")).toBeHidden();

		await host.page.reload();
		await expect(host.page.locator("#turn")).toHaveText("×相手の番");
		await expectMarks(host.page, 1);

		for (let value = 2; value <= size; value += 1) {
			await placeCell(guest.page, [value - 1, 2, 2, size]);
			await expectMarks(host.page, value * 2 - 2);
			await placeCell(host.page, [value, 1, 1, 1]);
		}
		for (const [player, title] of [
			[host, "W軸で勝利"],
			[guest, "W軸で敗北"],
		] as const) {
			await finaleDone(player.page);
			await expect(player.page.locator("#result-title")).toHaveText(title);
			await expectFitsViewport(player.page);
			await capture(player.page, `online-${size}-finale-${player.label}`);
		}
		await finaleDone(spectator);
		await expect(spectator.locator("#result-title")).toHaveText("○の勝ち（W軸）");
		await expect(spectator.locator("#next-game")).toBeDisabled();

		await host.page.locator("#next-game").click();
		await expect(host.page.locator("#next-game")).toHaveText("相手の同意を待っています");
		await expect(guest.page.locator("#next-game")).toHaveText("再戦に応じる");
		await guest.page.locator("#next-game").click();
		await expect(guest.page.locator("#turn")).toHaveText("○あなたの番");
		await expect(host.page.locator("#turn")).toHaveText("○相手の番");
		await placeCell(guest.page, [1, 1, 1, 1]);
		for (const player of [host, guest]) {
			await expectMarks(player.page, 1);
			await settled(player.page);
			await capture(player.page, `online-${size}-rematch-${player.label}`);
		}

		await host.page.locator("#menu-button").click();
		await host.page.locator("#menu-leave").click();
		await expect(host.page.locator("#setup")).toBeVisible();
		await expect(guest.page.locator("#lobby-state")).toHaveText("相手を待っています");
		await startOnline(host.page, passphrase, size);
		await expect(host.page.locator("#lobby")).toBeHidden();
		await expect(guest.page.locator("#lobby")).toBeHidden();
		await expectMarks(host.page, 1);
		expect(errors).toEqual([]);
	} finally {
		for (const context of contexts) await context.close();
	}
}

/** ホストがつながるまでは呼べず、呼ぶとルナが席に着いて、ひとことを添えて一局を終える。 */
async function checkLunaCall(browser: Browser, site: string, capture: Capture) {
	const errors: string[] = [];
	const luna = await LunaSide.create(site, DEV_LUNA_TOKEN);
	const contexts: BrowserContext[] = [];
	try {
		for (const name of ["desktop", "mobile"] as const) {
			const context = await browser.newContext(VIEWPORTS[name]);
			contexts.push(context);
			const page = await context.newPage();
			watchPage(page, new URL(site).origin, errors);
			await page.goto(site);
			await startOnline(page, `るなよぶ-${Date.now().toString(36)}`, 3);
			const button = page.locator("#call-luna");
			await expect(button).toHaveText("ルナは今来られません");
			await expect(button).toBeDisabled();
			await capture(page, `luna-offline-${name}`);

			await luna.connect();
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await expect(button).toHaveText("ルナを呼ぶ");
			await settled(page);
			await capture(page, `luna-callable-${name}`);
			await button.click();
			await expect(page.locator("#lobby-state")).toHaveText("ルナを呼んでいます");
			await expect(button).toBeHidden();
			await capture(page, `luna-calling-${name}`);

			const entering = luna.table("enter", await luna.nextCall(), "呼んでくれてありがとう");
			await expect(page.locator("#lobby")).toBeHidden();
			await expect(page.locator("#luna-text")).toHaveText("呼んでくれてありがとう");
			await placeCell(page, [1, 1, 1, 1]);
			expect(await entering).toContain("直前の手 ○ 1,1,1,1");
			await playLunaGame(page, luna, name, capture);
			await luna.disconnect();
		}
		expect(errors).toEqual([]);
	} finally {
		await luna.stop();
		for (const context of contexts) await context.close();
	}
}

async function playLunaGame(page: Page, luna: LunaSide, name: string, capture: Capture) {
	const first = luna.table("move", "3,3,3,1", "そこから来るんだ。じゃあ私は遠くの角にする");
	await expect(page.locator("#turn")).toHaveText("○あなたの番");
	await expect(page.locator("#luna-text")).toContainText("遠くの角");
	await settled(page);
	await capture(page, `luna-playing-${name}`);
	await expectFitsViewport(page);
	await placeCell(page, [1, 1, 1, 2]);
	expect(await first).toContain("相手のリーチを止める");

	const second = luna.table("move", "3,3,1,1");
	await expect(page.locator("#turn")).toHaveText("○あなたの番");
	await expect(page.locator("#luna-text")).toHaveText("ルナ");
	await placeCell(page, [1, 1, 1, 3]);
	expect(await second).toContain("あなたの負け");
	const finished = luna.table("finish", "負けたー、強いね");
	await finaleDone(page);
	await expect(page.locator("#luna-text")).toHaveText("負けたー、強いね");
	await expect(page.locator("#result-title")).toHaveText("Z軸で勝利");
	await capture(page, `luna-finale-${name}`);

	await page.locator("#next-game").click();
	expect(await finished).toContain("再戦を申し込まれた");
	expect(await luna.table("rematch")).toContain("あなたが最初の手を指す");
	await expect(page.locator("#turn")).toHaveText("○ルナの番");
	await luna.table("leave", "今日はここまで。またね");
	await expect(page.locator("#lobby-state")).toHaveText("ルナは帰りました");
	await expect(page.locator("#luna-text")).toHaveText("今日はここまで。またね");
	await capture(page, `luna-left-${name}`);
}

await main();
