import type { ServerMessage } from "./protocol.ts";

const TYPES = new Set<unknown>(["welcome", "room", "rejected"]);

/** 自前のサーバーが protocol.ts の形で送るため、種類と盤面の有無だけを確かめる。 */
export function parseServerMessage(text: string): ServerMessage {
	const value: unknown = JSON.parse(text);
	if (!isServerMessage(value)) throw new TypeError("Unexpected message from the room.");
	return value;
}

function isServerMessage(value: unknown): value is ServerMessage {
	return (
		typeof value === "object" &&
		value != null &&
		"type" in value &&
		TYPES.has(value.type) &&
		"room" in value &&
		typeof value.room === "object"
	);
}
