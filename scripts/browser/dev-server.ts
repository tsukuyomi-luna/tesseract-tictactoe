import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";

/** wrangler の custom build と workerd の起動を待つ上限。 */
const STARTUP_TIMEOUT_MS = 90_000;

type DevServer = { url: string; stop: () => Promise<void> };

/** `wrangler dev` を空いているポートで起動し、アセットと Durable Object をまとめて配信する。 */
async function startDevServer(): Promise<DevServer> {
	const port = await freePort();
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
		if (child.exitCode != null || child.pid === undefined) return;
		const exited = once(child, "exit");
		// pnpm・wrangler・workerd をまとめて止めるため、プロセスグループへ送る。
		process.kill(-child.pid, "SIGTERM");
		await exited;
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
