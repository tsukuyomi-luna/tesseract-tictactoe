import { normalizePassphrase, PassphraseError } from "../domain/passphrase.js";

export { GameRoom } from "./game-room.ts";

const ROOM_PATH = /^\/api\/rooms\/(?<passphrase>[^/]+)$/u;

/** 静的アセットは Worker を通さずに配信され、ここには `/api/*` だけが届く。 */
export default {
	async fetch(request, env): Promise<Response> {
		const url = new URL(request.url);
		const encoded = ROOM_PATH.exec(url.pathname)?.groups?.["passphrase"];
		if (encoded === undefined) return new Response("Not found.", { status: 404 });

		if (request.headers.get("Upgrade") !== "websocket")
			return new Response("Expected a WebSocket upgrade.", { status: 426 });
		// 他のサイトのページから、閲覧者の回線で部屋に接続させない。
		if (request.headers.get("Origin") !== url.origin)
			return new Response("Cross-origin connections are not allowed.", { status: 403 });

		const passphrase = readPassphrase(encoded);
		if (passphrase == null) return new Response("Invalid passphrase.", { status: 400 });

		return await env.ROOMS.getByName(passphrase).fetch(request);
	},
} satisfies ExportedHandler<Env>;

function readPassphrase(encoded: string): string | null {
	try {
		return normalizePassphrase(decodeURIComponent(encoded));
	} catch (error) {
		if (error instanceof URIError || error instanceof PassphraseError) return null;
		throw error;
	}
}
