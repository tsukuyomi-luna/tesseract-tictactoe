import { authorization, endpoint } from "./settings.ts";

/**
 * 呼び出しの窓口につないだまま待ち、呼ばれるたびに1行の JSON を標準出力へ書く。
 * 切れたら 0 以外で終わり、起動し直すのは呼び出し側に任せる。
 */

const PING_INTERVAL_MS = 20_000;
const SILENCE_LIMIT_MS = 50_000;

const UUID = /^[\da-f-]{36}$/u;

const daily = process.argv.at(2);
const perCaller = process.argv.at(3);
if (daily === undefined || perCaller === undefined)
	throw new Error("Usage: host.ts <calls per day> <calls per day and caller>.");

const url = endpoint("/api/luna/host");
url.searchParams.set("daily", daily);
url.searchParams.set("perCaller", perCaller);
const socket = new WebSocket(url, { headers: authorization() });
let heardAt = Date.now();

socket.addEventListener("open", () => {
	console.error("Connected to the desk.");
	socket.send("ping");
});
setInterval(() => {
	if (Date.now() - heardAt > SILENCE_LIMIT_MS) fail("The desk stopped answering.");
	if (socket.readyState === WebSocket.OPEN) socket.send("ping");
}, PING_INTERVAL_MS);

socket.addEventListener("message", ({ data }) => {
	heardAt = Date.now();
	if (data === "pong") return;
	const callId = readCallId(String(data));
	const line = { event: "called", subject: `call:${callId}`, fields: { call_id: callId } };
	process.stdout.write(`${JSON.stringify(line)}\n`);
	socket.send(JSON.stringify({ type: "ringing", callId }));
});
socket.addEventListener("error", () => fail("Could not reach the desk."));
socket.addEventListener("close", ({ code }) => fail(`The desk closed the connection (${code}).`));

function readCallId(text: string): string {
	const message: unknown = JSON.parse(text);
	if (
		typeof message !== "object" ||
		message == null ||
		!("callId" in message) ||
		typeof message.callId !== "string" ||
		!UUID.test(message.callId)
	)
		throw new TypeError("Unexpected message from the desk.");
	return message.callId;
}

function fail(reason: string): never {
	console.error(reason);
	process.exit(1);
}
