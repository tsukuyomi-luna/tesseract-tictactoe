import { createOnline, record, replay } from "../usecases/online.js";

/** @typedef {import('../usecases/online.js').Online} Online */
/** @typedef {{room:string, seat:import('../usecases/online.js').Seat, publicKey:string, privateKey:string, opponentKey:string|null, state:Online}} Room */
export class RoomError extends Error {}

const algorithm = { name: "ECDSA", namedCurve: "P-256" };
const signature = { name: "ECDSA", hash: "SHA-256" };

/** @param {ArrayBuffer} buffer */
function hex(buffer) {
	return new Uint8Array(buffer).toHex();
}
/** @param {string} key @param {Online} state */
async function hostId(key, state) {
	return hex(
		await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode([key, state.size, state.first].join("/")),
		),
	);
}

/** @param {unknown} value @returns {value is string} */
export function isPublicKey(value) {
	return typeof value === "string" && /^04[0-9a-f]{128}$/u.test(value);
}

/** @param {string} fragment */
function invite(fragment) {
	const match = /^#room=([0-9a-f]{64})\.([34])\.([OX])$/u.exec(fragment);
	if (!match)
		throw new RoomError("招待 URL が不完全です。ホストから届いた URL を開き直してください。");
	return { id: match[1], size: Number(match[2]), first: match[3] };
}

/** @param {string} fragment @param {Online} initial @returns {Promise<Room>} */
export async function openRoom(fragment, initial) {
	const invitation = fragment ? invite(fragment) : null;
	const saved = fragment ? sessionStorage.getItem(fragment) : null;
	if (saved != null && invitation) {
		/** @type {unknown} */
		const data = JSON.parse(saved);
		if (
			!record(data) ||
			(data["seat"] !== "host" && data["seat"] !== "guest") ||
			!isPublicKey(data["publicKey"]) ||
			typeof data["privateKey"] !== "string" ||
			data["opponentKey"] === undefined ||
			!(data["opponentKey"] == null || isPublicKey(data["opponentKey"]))
		)
			throw new RoomError("保存された対局を読み込めません。退室して新しい部屋を作成してください。");
		return {
			room: fragment,
			seat: data["seat"],
			publicKey: data["publicKey"],
			privateKey: data["privateKey"],
			opponentKey: data["opponentKey"],
			state: replay(invitation.size, invitation.first, data["journal"]),
		};
	}
	const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
	const pub = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
	const state = invitation ? createOnline(invitation.size, invitation.first) : initial;
	const room = invitation
		? fragment
		: `#room=${await hostId(pub, state)}.${state.size}.${state.first}`;
	return {
		room,
		seat: invitation ? "guest" : "host",
		publicKey: pub,
		privateKey: hex(await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
		opponentKey: null,
		state,
	};
}

/** @param {Room} room */
export function saveRoom(room) {
	const { seat, publicKey, privateKey, opponentKey, state } = room;
	sessionStorage.setItem(
		room.room,
		JSON.stringify({ seat, publicKey, privateKey, opponentKey, journal: state.journal }),
	);
}

/** @param {Room} room */
export function signalingId(room) {
	return invite(room.room).id;
}

/** @param {Room} room @param {string} key */
export async function acceptsKey(room, key) {
	if (key === room.publicKey || (room.opponentKey != null && room.opponentKey !== key))
		return false;
	return room.seat === "host" || (await hostId(key, room.state)) === signalingId(room);
}

/** @param {Room} room @param {string} challenge @param {string} recipient */
export async function sign(room, challenge, recipient) {
	const key = await crypto.subtle.importKey(
		"pkcs8",
		Uint8Array.fromHex(room.privateKey),
		algorithm,
		false,
		["sign"],
	);
	return hex(
		await crypto.subtle.sign(
			signature,
			key,
			new TextEncoder().encode([room.room, recipient, challenge].join("/")),
		),
	);
}

/** @param {Room} room @param {string} challenge @param {string} sender @param {unknown} proof */
export async function verify(room, challenge, sender, proof) {
	if (typeof proof !== "string" || !/^[0-9a-f]{128}$/u.test(proof)) return false;
	const key = await crypto.subtle.importKey("raw", Uint8Array.fromHex(sender), algorithm, false, [
		"verify",
	]);
	return await crypto.subtle.verify(
		signature,
		key,
		Uint8Array.fromHex(proof),
		new TextEncoder().encode([room.room, room.publicKey, challenge].join("/")),
	);
}
