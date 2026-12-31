import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** wrangler の custom build と workerd の起動を待つ上限。 */
const STARTUP_TIMEOUT_MS = 90_000;

/** 手元の `wrangler dev` だけで使う、ルナの接続用のトークン。 */
export const DEV_LUNA_TOKEN = "dev-luna-token";

type DevServer = { url: string; stop: () => Promise<void> };

/** `wrangler dev` を空いているポートで起動し、アセットと Durable Object をまとめて配信する。 */
async function startDevServer(): Promise<DevServer> {
	const port = await freePort();
	const storage = await mkdtemp(join(tmpdir(), "tesseract-dev-"));
	const child = spawn(
		"pnpm",
		[
			"exec",
			"wrangler",
			"dev",
			"--ip",
			"127.0.0.1",
			"--port",
			String(port),
			"--show-interactive-dev-session=false",
			// 前回の部屋や呼び出しを引き継がないよう、保存先を毎回新しくする。
			"--persist-to",
			storage,
			"--var",
			`LUNA_TOKEN:${DEV_LUNA_TOKEN}`,
		],
		{
			cwd: new URL("../../", import.meta.url),
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
		},
	);
	let output = "";
	const ready = new Promise<void>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error(`wrangler dev did not start:\n${output}`)),
			STARTUP_TIMEOUT_MS,
		);
		const read = (chunk: Buffer) => {
			output += chunk.toString();
			if (output.includes("Ready on")) {
				clearTimeout(timer);
				resolve();
			}
		};
		child.stdout.on("data", read);
		child.stderr.on("data", read);
		child.once("exit", (code) => {
			clearTimeout(timer);
			reject(new Error(`wrangler dev exited with ${String(code)}:\n${output}`));
		});
	});

	const stop = async () => {
		if (child.exitCode == null && child.pid !== undefined) {
			const exited = once(child, "exit");
			// pnpm・wrangler・workerd をまとめて止めるため、プロセスグループへ送る。
			process.kill(-child.pid, "SIGTERM");
			await exited;
		}
		await rm(storage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	};
	try {
		await ready;
	} catch (error) {
		await stop();
		throw error;
	}
	return { url: `http://127.0.0.1:${port}/`, stop };
}

/** 公開 URL が渡されればそれを検査し、なければ手元で `wrangler dev` を起動する。 */
export async function openSite(
	url: string | undefined,
): Promise<{ site: string; stop: () => Promise<void> }> {
	if (url !== undefined) return { site: url, stop: async () => {} };
	const server = await startDevServer();
	return { site: server.url, stop: server.stop };
}

async function freePort(): Promise<number> {
	const server = createServer();
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (address == null || typeof address === "string") throw new Error("Expected a TCP address.");
	server.close();
	await once(server, "close");
	return address.port;
}
