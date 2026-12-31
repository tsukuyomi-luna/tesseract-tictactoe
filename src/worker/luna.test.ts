import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { networkOf } from "./luna-access.ts";
import { DESK_NAME } from "./luna-desk.ts";
import { CLOSE_CODES } from "./protocol.ts";
import { Client, ORIGIN, playOut, request } from "./test-client.ts";

const AUTHORIZED = { Authorization: "Bearer test-token" };
const UPGRADE = { Upgrade: "websocket" };
const desk = env.LUNA_DESK.getByName(DESK_NAME);

/** 窓口は全体で1つなので、前のテストの接続と回数を残さない。 */
beforeEach(async () => {
	await runInDurableObject(desk, async (_, state) => {
		for (const ws of state.getWebSockets()) ws.close(1000, "Reset.");
		await state.storage.deleteAll();
	});
});

describe("ルナの側の認証", () => {
	it.each(["/api/luna/host?daily=5&perCaller=2", `/api/luna/calls/${crypto.randomUUID()}`])(
		"%s はトークンがなければ拒否する",
		async (path) => {
			for (const authorization of ["", "Bearer wrong"]) {
				const response = await fetchPath(path, { ...UPGRADE, Authorization: authorization });
				expect(response.status).toBe(401);
			}
		},
	);

	it("終わった呼び出しの部屋には入れない", async () => {
		const path = `/api/luna/calls/${crypto.randomUUID()}`;
		expect((await fetchPath(path, { ...UPGRADE, ...AUTHORIZED })).status).toBe(410);
	});

	it("参加者が付けた内部用のヘッダーを信用しない", async () => {
		await Client.join("forged");
		const response = await request("forged", {
			Origin: ORIGIN,
			"X-Tesseract-Luna-Call": crypto.randomUUID(),
		});
		const client = Client.accept(response);
		client.send({ type: "join", size: 4, token: null });

		expect(await client.next("welcome")).toMatchObject({ role: "player", seat: 1 });
	});

	it("IPv6 は同じ /64 をひとりとして数える", () => {
		expect(networkOf("192.0.2.1")).toBe("192.0.2.1");
		expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0");
		expect(networkOf("2001:0db8:0:0:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:0:0");
		expect(networkOf("::1")).toBe("0:0:0:0");
	});
});

describe("ルナを呼ぶ", () => {
	it("ホストがつながっていなければ来られない", async () => {
		const caller = await Client.join("offline");
		expect(await availability()).toBe("offline");

		caller.send({ type: "call-luna" });

		expect((await caller.next("rejected")).reason).toBe("luna-unavailable");
		expect((await availabilityOf("offline"))?.state).toBeUndefined();
	});

	it("呼ぶと空いた席に座り、ひとことを出し、指して退室する", async () => {
		const host = await Host.connect();
		const caller = await Client.join("call", 3);
		caller.send({ type: "call-luna" });
		await caller.next("room", ({ room }) => room.luna?.state === "calling");
		expect(await availability()).toBe("busy");

		const luna = await seat(await host.call());
		expect(luna.welcome).toMatchObject({ role: "player", seat: 1 });
		const seated = await caller.next("room", ({ room }) => room.luna?.state === "seated");
		expect(seated.room.luna).toEqual({ state: "seated", seat: 1, remark: null });

		luna.send({ type: "say", text: "よろしくね" });
		await caller.next(
			"room",
			({ room }) => room.luna?.state === "seated" && room.luna.remark === "よろしくね",
		);
		await luna.next("room");
		await playOut(caller, luna, [0, 9]);

		luna.send({ type: "leave" });
		expect(await luna.closed).toBe(CLOSE_CODES.left);
		const left = await caller.next("room", ({ room }) => room.luna?.state === "left");
		expect(left.room.luna).toEqual({ state: "left", remark: "よろしくね" });
		expect(left.room.seats[1].claimed).toBe(false);
		await expect.poll(async () => await availability()).toBe("available");
	});

	it("ルナ以外はひとことを出せず、観戦者は呼べない", async () => {
		await Host.connect();
		const first = await Client.join("mute");
		await Client.join("mute");
		const spectator = await Client.join("mute");

		spectator.send({ type: "call-luna" });
		expect((await spectator.next("rejected")).reason).toBe("not-a-player");
		first.send({ type: "call-luna" });
		expect((await first.next("rejected")).reason).toBe("luna-unavailable");
		first.send({ type: "say", text: "なりすまし" });
		expect(await first.closed).toBe(1008);
	});

	it("同時に1局、1人あたりと1日の回数までしか受けない", async () => {
		const host = await Host.connect(3, 2);
		const first = await Client.join("limit-1", 4, null, "192.0.2.1");
		const second = await Client.join("limit-2", 4, null, "192.0.2.2");

		for (let count = 0; count < 2; count += 1) {
			first.send({ type: "call-luna" });
			const luna = await seat(await host.call());
			second.send({ type: "call-luna" });
			expect((await second.next("rejected")).reason).toBe("luna-unavailable");
			luna.send({ type: "leave" });
			await luna.closed;
			await expect.poll(async () => await availability("192.0.2.2")).toBe("available");
			await first.next("room", ({ room }) => room.luna?.state === "left");
		}
		expect(await availability("192.0.2.1")).toBe("caller-limit");

		second.send({ type: "call-luna" });
		await host.call();
		second.send({ type: "leave" });
		await expect.poll(async () => await availability("192.0.2.3")).toBe("daily-limit");
	});

	it("人が先に座ったら呼び出しを取り下げる", async () => {
		const host = await Host.connect();
		const caller = await Client.join("human");
		caller.send({ type: "call-luna" });
		const callId = await host.call();

		const human = await Client.join("human");

		expect(human.welcome).toMatchObject({ role: "player", seat: 1 });
		expect(human.welcome.room.luna).toBeNull();
		await expect.poll(async () => (await callPath(callId)).status).toBe(410);
	});

	it("期限までに来なければ、来られなかったと知らせて次を受ける", async () => {
		const host = await Host.connect();
		const caller = await Client.join("missed");
		caller.send({ type: "call-luna" });
		await host.call();
		await caller.next("room", ({ room }) => room.luna?.state === "calling");

		await expireCall();

		await caller.next("room", ({ room }) => room.luna?.state === "missed");
		expect(await availability()).toBe("available");
	});

	it("切れたルナは席トークンで戻り、期限を過ぎれば席を空ける", async () => {
		const host = await Host.connect();
		const caller = await Client.join("resume-luna");
		caller.send({ type: "call-luna" });
		const callId = await host.call();
		const luna = await seat(callId);
		if (luna.welcome.role !== "player") throw new Error("Expected a player.");
		const { token } = luna.welcome;
		luna.close();
		await caller.next("room", ({ room }) => room.seats[1].claimed && !room.seats[1].connected);

		const intruder = Client.accept(await callPath(callId));
		intruder.send({ type: "join", size: 4, token: null });
		expect(await intruder.closed).toBe(1008);
		const again = await seat(callId, token);
		expect(again.welcome).toMatchObject({ seat: 1, resumed: true });

		await expireCall();
		expect(await again.closed).toBe(CLOSE_CODES.callEnded);
		const left = await caller.next("room", ({ room }) => room.luna?.state === "left");
		expect(left.room.seats[1].claimed).toBe(false);
	});
});

/** 呼び出しを受けるホストの代わり。 */
class Host {
	readonly #calls: string[] = [];

	static async connect(daily = 20, perCaller = 20): Promise<Host> {
		const response = await fetchPath(`/api/luna/host?daily=${daily}&perCaller=${perCaller}`, {
			...UPGRADE,
			...AUTHORIZED,
		});
		const socket = response.webSocket;
		if (socket == null) throw new Error(`Upgrade failed: ${response.status}.`);
		const host = new Host();
		socket.accept();
		socket.addEventListener("message", ({ data }) => {
			const callId = /"callId":"(?<id>[^"]+)"/u.exec(String(data))?.groups?.["id"];
			if (callId === undefined) return;
			host.#calls.push(callId);
			socket.send(JSON.stringify({ type: "ringing", callId }));
		});
		return host;
	}

	async call(): Promise<string> {
		return await vi.waitUntil(() => this.#calls.shift());
	}
}

async function seat(callId: string, token: string | null = null): Promise<Client> {
	const client = Client.accept(await callPath(callId));
	client.send({ type: "join", size: 4, token });
	client.welcome = await client.next("welcome");
	return client;
}

async function callPath(callId: string) {
	return await fetchPath(`/api/luna/calls/${callId}`, { ...UPGRADE, ...AUTHORIZED });
}

async function availability(address = "192.0.2.1"): Promise<unknown> {
	const response = await fetchPath("/api/luna", { "CF-Connecting-IP": address });
	const body: { availability: unknown } = await response.json();
	return body.availability;
}

async function availabilityOf(passphrase: string) {
	const visitor = await Client.join(passphrase);
	return visitor.welcome.room.luna;
}

/** 期限が過ぎたことにして、窓口の alarm を動かす。 */
async function expireCall() {
	await runInDurableObject(desk, (_, state) => {
		const active = state.storage.kv.get<Record<string, unknown>>("active");
		state.storage.kv.put("active", { ...active, deadline: 0 });
	});
	expect(await runDurableObjectAlarm(desk)).toBe(true);
}

async function fetchPath(path: string, headers: Record<string, string>) {
	return await exports.default.fetch(`${ORIGIN}${path}`, { headers });
}
