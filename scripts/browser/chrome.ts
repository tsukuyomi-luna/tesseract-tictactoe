import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

import { chromium } from "@playwright/test";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";

/** 検証と記録に使う画面の大きさ。 */
export const VIEWPORTS = {
	desktop: { viewport: { width: 1440, height: 900 } },
	laptop: { viewport: { width: 1280, height: 720 } },
	mobile: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
	small: { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true },
} as const satisfies Record<string, BrowserContextOptions>;

export type ViewportName = keyof typeof VIEWPORTS;

/** CI とローカルで同じ描画になるよう、ソフトウェア WebGL の Chrome を使う。 */
export async function launchChrome(): Promise<Browser> {
	return await chromium.launch({
		executablePath: "/usr/bin/google-chrome",
		args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
	});
}

/**
 * ページ例外・コンソールエラー・400 以上の応答・別オリジンへの要求を記録する。
 * 最後に `errors` が空であることを確かめる。
 */
export function watchPage(page: Page, origin: string, errors: string[]): void {
	page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
	page.on("console", (message) => {
		if (message.type() === "error") errors.push(`console: ${message.text()}`);
	});
	page.on("response", (response) => {
		if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
	});
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.protocol.startsWith("http") && url.origin !== origin)
			errors.push(`external request: ${url.href}`);
	});
}

export function readArguments() {
	const directory = process.argv.at(2);
	const url = process.argv.at(3);
	if (directory === undefined) throw new Error("Usage: <screenshot directory> [site url].");
	return { output: resolve(directory), url };
}

export async function prepareOutput(
	output: string,
): Promise<(page: Page, name: string) => Promise<void>> {
	await mkdir(output, { recursive: true });
	return async (page, name) => {
		await page.screenshot({ path: resolve(output, `${name}.png`) });
	};
}
