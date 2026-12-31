import { normalizePassphrase, PassphraseError } from "../domain/passphrase.js";
import { CALLER_HEADER, callerKey, hasLunaToken, LUNA_CALL_HEADER } from "./luna-access.ts";
import { DESK_NAME } from "./luna-desk.ts";

export { GameRoom } from "./game-room.ts";
export { LunaDesk } from "./luna-desk.ts";

const ROOM_PATH = /^\/api\/rooms\/(?<passphrase>[^/]+)$/u;
const LUNA_CALL_PATH = /^\/api\/luna\/calls\/(?<callId>[\da-f-]{36})$/u;

/** 静的アセットは Worker を通さずに配信され、ここには `/api/*` だけが届く。 */
export default {
	async fetch(request, env): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/api/luna") return await lunaAvailability(request, env);
		if (url.pathname === "/api/luna/host") return await connectHost(request, env);

		const callId = LUNA_CALL_PATH.exec(url.pathname)?.groups?.["callId"];
		if (callId !== undefined) return await seatLuna(request, env, callId);

		const passphrase = ROOM_PATH.exec(url.pathname)?.groups?.["passphrase"];
		if (passphrase !== undefined) return await enterRoom(request, env, url.origin, passphrase);

		return new Response("Not found.", { status: 404 });
	},
} satisfies ExportedHandler<Env>;

async function enterRoom(
	request: Request,
	env: Env,
	origin: string,
	encoded: string,
): Promise<Response> {
	if (!isUpgrade(request)) return upgradeRequired();
	// 他のサイトのページから、閲覧者の回線で部屋に接続させない。
	if (request.headers.get("Origin") !== origin)
		return new Response("Cross-origin connections are not allowed.", { status: 403 });

	const passphrase = readPassphrase(encoded);
	if (passphrase == null) return new Response("Invalid passphrase.", { status: 400 });

	const forwarded = new Request(request);
	forwarded.headers.delete(LUNA_CALL_HEADER);
	forwarded.headers.set(CALLER_HEADER, await callerKey(request, env.LUNA_TOKEN));
	return await env.ROOMS.getByName(passphrase).fetch(forwarded);
}

async function lunaAvailability(request: Request, env: Env): Promise<Response> {
	const caller = await callerKey(request, env.LUNA_TOKEN);
	const availability = await env.LUNA_DESK.getByName(DESK_NAME).availability(caller);
	return Response.json({ availability }, { headers: { "Cache-Control": "no-store" } });
}

async function connectHost(request: Request, env: Env): Promise<Response> {
	if (!(await hasLunaToken(request, env.LUNA_TOKEN))) return unauthorized();
	if (!isUpgrade(request)) return upgradeRequired();
	return await env.LUNA_DESK.getByName(DESK_NAME).fetch(request);
}

/** ルナは合言葉を知らされず、呼び出しの ID だけで呼ばれた部屋に入る。 */
async function seatLuna(request: Request, env: Env, callId: string): Promise<Response> {
	if (!(await hasLunaToken(request, env.LUNA_TOKEN))) return unauthorized();
	if (!isUpgrade(request)) return upgradeRequired();

	const roomId = await env.LUNA_DESK.getByName(DESK_NAME).roomOf(callId);
	if (roomId == null) return new Response("The call has ended.", { status: 410 });

	const forwarded = new Request(request);
	forwarded.headers.delete(CALLER_HEADER);
	forwarded.headers.set(LUNA_CALL_HEADER, callId);
	return await env.ROOMS.get(env.ROOMS.idFromString(roomId)).fetch(forwarded);
}

function isUpgrade(request: Request): boolean {
	return request.headers.get("Upgrade") === "websocket";
}

function upgradeRequired(): Response {
	return new Response("Expected a WebSocket upgrade.", { status: 426 });
}

function unauthorized(): Response {
	return new Response("Unauthorized.", { status: 401 });
}

function readPassphrase(encoded: string): string | null {
	try {
		return normalizePassphrase(decodeURIComponent(encoded));
	} catch (error) {
		if (error instanceof URIError || error instanceof PassphraseError) return null;
		throw error;
	}
}
