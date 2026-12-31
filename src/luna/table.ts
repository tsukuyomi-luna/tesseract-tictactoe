import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, openSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import type { Socket } from "node:net";
import { join } from "node:path";

import { Match } from "./match.ts";
import { STATE_DIR } from "./settings.ts";

/**
 * ルナが一局を指すためのコマンド。
 *
 * `enter` が席を保つプロセスを裏で起動し、以降の操作はそこへ伝える。どの操作も、
 * 自分の番・決着・再戦の申し込み・退室のどれかになるまで待ってから、その様子を書いて終わる。
 */

const SOCKET_PATH = join(STATE_DIR, "table.sock");
const STARTUP_ATTEMPTS = 50;
const STARTUP_INTERVAL_MS = 100;
const SERVE = "--serve";
const OK = "+";
const FAILED = "-";

type Request = { command: string; args: string[] };

const USAGE = `使い方:
  enter <呼び出しID> [ひとこと]
  move <w,x,y,z> [ひとこと]
  say <ひとこと>
  wait
  finish [ひとこと]
  rematch [ひとこと]
  leave [ひとこと]`;

const command = process.argv.at(2);
const args = process.argv.slice(3);
if (command === undefined) {
	console.error(USAGE);
	process.exitCode = 1;
} else if (command === SERVE) serve(args[0]);
else await run({ command, args });

async function run(request: Request): Promise<void> {
	let socket = await open();
	if (socket == null) {
		if (request.command !== "enter") {
			console.error("席に着いていない（退室したか、まだ enter していない）");
			process.exitCode = 1;
			return;
		}
		socket = await start(request.args[0]);
	}
	socket.end(JSON.stringify([request.command, ...request.args]));
	// 先頭の1文字が成否、残りが本文。
	const reply = await readAll(socket);
	if (reply.startsWith(OK)) console.log(reply.slice(1));
	else {
		console.error(reply.slice(1));
		process.exitCode = 1;
	}
}

async function start(callId: string): Promise<Socket> {
	mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
	const log = openSync(join(STATE_DIR, "table.log"), "a", 0o600);
	const child = spawn(process.execPath, [import.meta.filename, SERVE, callId], {
		detached: true,
		stdio: ["ignore", log, log],
	});
	child.unref();
	for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt += 1) {
		await new Promise((resolve) => {
			setTimeout(resolve, STARTUP_INTERVAL_MS);
		});
		const socket = await open();
		if (socket != null) return socket;
	}
	throw new Error("席のプロセスが起動しなかった");
}

async function open(): Promise<Socket | null> {
	const socket = connect({ path: SOCKET_PATH, allowHalfOpen: true });
	try {
		await once(socket, "connect");
		return socket;
	} catch {
		return null;
	}
}

function serve(callId: string): void {
	// 起動した側が、生きているプロセスがないことを確かめている。
	rmSync(SOCKET_PATH, { force: true });
	const match = new Match(callId, () => {
		rmSync(SOCKET_PATH, { force: true });
		process.exit(0);
	});
	createServer({ allowHalfOpen: true }, (socket) => {
		void answer(match, callId, socket);
	}).listen(SOCKET_PATH);
}

async function answer(match: Match, callId: string, socket: Socket): Promise<void> {
	try {
		const request: unknown = JSON.parse(await readAll(socket));
		if (!Array.isArray(request)) throw new TypeError("Expected a list of arguments.");
		const [name, ...rest] = request.map(String);
		if (name === "enter" && rest[0] !== callId) throw new Error("別の部屋で対局中");
		socket.end(OK + (await match.run(name, rest)));
	} catch (error) {
		socket.end(FAILED + (error instanceof Error ? error.message : String(error)));
	}
}

/** stream/consumers の text は読み終えると接続ごと閉じ、返事を書けなくなる。 */
async function readAll(socket: Socket): Promise<string> {
	let received = "";
	socket.setEncoding("utf8");
	socket.on("data", (chunk) => {
		received += String(chunk);
	});
	await once(socket, "end");
	return received;
}
