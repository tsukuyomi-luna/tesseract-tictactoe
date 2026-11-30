import { afterEach, describe, expect, it, vi } from "vitest";

import { applyAction, createOnline } from "../usecases/online.js";
import { acceptsKey, openRoom, saveRoom, sign, verify } from "./room.js";

describe("再接続用の座席", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("招待には秘密鍵を含めず、元のタブだけが同じ履歴と鍵を復元する", async () => {
		const store = new Map<string, string>();
		vi.stubGlobal("sessionStorage", {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => store.set(key, value),
		});
		const initial = createOnline(4, "X");
		const host = await openRoom("", initial);
		const guest = await openRoom(host.room, initial);
		expect(host.room).not.toContain(host.privateKey);
		expect(host.room).not.toContain(guest.publicKey);
		expect(await acceptsKey(guest, host.publicKey)).toBe(true);
		const outsider = await openRoom("", initial);
		expect(await acceptsKey(guest, outsider.publicKey)).toBe(false);
		host.opponentKey = guest.publicKey;
		expect(await acceptsKey(host, outsider.publicKey)).toBe(false);
		const challenge = crypto.randomUUID();
		const proof = await sign(guest, challenge, host.publicKey);
		expect(await verify(host, challenge, guest.publicKey, proof)).toBe(true);
		expect(await verify(host, crypto.randomUUID(), guest.publicKey, proof)).toBe(false);
		expect(await verify(host, challenge, outsider.publicKey, proof)).toBe(false);
		host.state = applyAction(initial, "guest", { round: 1, ply: 0, cell: 10 });
		saveRoom(host);
		expect(await openRoom(host.room, initial)).toEqual(host);
	});
});
