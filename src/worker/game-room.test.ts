import { listDurableObjectIds, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { MAX_SPECTATORS, ROOM_IDLE_TTL_MS } from "./game-room.ts";
import { CLOSE_CODES } from "./protocol.ts";
import type { ServerMessage } from "./protocol.ts";

const ORIGIN = "https://tesseract.example";

describe("部屋への接続", () => {
	it("別オリジンからの接続を拒否する", async () => {
		const response = await request("ねこ", { Origin: "https://evil.example" });

		expect(response.status).toBe(403);
		expect(response.webSocket).toBeNull();
	});

	it.each([
		{ path: "/api/rooms/%20%20", status: 400 },
		{ path: `/api/rooms/${"a".repeat(25)}`, status: 400 },
		{ path: "/api/rooms/%E0%A4%A", status: 400 },
		{ path: "/api/other", status: 404 },
	])("$path を $status で拒否する", async ({ path, status }) => {
		const response = await exports.default.fetch(`${ORIGIN}${path}`, {
			headers: { Upgrade: "websocket", Origin: ORIGIN },
		});

		expect(response.status).toBe(status);
	});

	it("WebSocket 以外の要求を拒否する", async () => {
		const response = await exports.default.fetch(`${ORIGIN}/api/rooms/neko`, {
			headers: { Origin: ORIGIN },
		});

		expect(response.status).toBe(426);
	});

	it("全角・大文字の違いを同じ合言葉として扱う", async () => {
		const first = await Client.join("Ｎｅｋｏ  ２");
		const second = await Client.join(" neko 2 ");

		expect(first.welcome.role).toBe("player");
		expect(second.welcome).toMatchObject({ role: "player", seat: 1 });
	});
});

describe("席と観戦", () => {
	it("最初の2人に席を割り当て、最初の人のサイズで先手にする", async () => {
		const first = await Client.join("seats", 3);
		const second = await Client.join("seats", 4);

		expect(first.welcome).toMatchObject({ role: "player", seat: 0, resumed: false });
		expect(second.welcome).toMatchObject({ role: "player", seat: 1 });
		expect(second.welcome.room.size).toBe(3);
		expect(second.welcome.room.seats.map((seat) => seat.mark)).toEqual(["O", "X"]);
		const update = await first.next("room");
		expect(update.room.seats[1]).toMatchObject({ claimed: true, connected: true });
	});

	it("3人目以降を観戦者として入れ、着手を拒否して盤面を配信する", async () => {
		const { first } = await pair("watch");
		const spectator = await Client.join("watch");

		expect(spectator.welcome.role).toBe("spectator");
		expect(spectator.welcome.room.spectators).toBe(1);
		spectator.send({ type: "move", cell: 0, ply: 0 });
		expect((await spectator.next("rejected")).reason).toBe("not-a-player");

		first.send({ type: "move", cell: 5, ply: 0 });
		expect((await spectator.next("room", ({ room }) => room.moves.length > 0)).room.moves).toEqual([
			5,
		]);
	});

	it("観戦者が上限に達したら接続を閉じる", async () => {
		await pair("crowd");
		for (let index = 0; index < MAX_SPECTATORS; index += 1) await Client.join("crowd");
		const extra = await Client.open("crowd");

		extra.send({ type: "join", size: 4, token: null });

		expect(await extra.closed).toBe(CLOSE_CODES.roomFull);
	});
});

describe("着手の検証", () => {
	it("相手がそろうまで着手を拒否する", async () => {
		const first = await Client.join("alone");

		first.send({ type: "move", cell: 0, ply: 0 });

		expect((await first.next("rejected")).reason).toBe("waiting-for-opponent");
	});

	it.each([
		{ name: "手番外", seat: 1, cell: 0, ply: 0, reason: "not-your-turn" },
		{ name: "古い手数", seat: 0, cell: 0, ply: 1, reason: "stale-move" },
		{ name: "盤外", seat: 0, cell: 256, ply: 0, reason: "illegal-move" },
	] as const)("$name の着手を $reason で拒否する", async ({ seat, cell, ply, reason }) => {
		const players = await pair(`reject-${reason}`);
		const player = seat === 0 ? players.first : players.second;

		player.send({ type: "move", cell, ply });

		expect((await player.next("rejected")).reason).toBe(reason);
	});

	it("占有済みのセルへの着手を拒否する", async () => {
		const { first, second } = await pair("occupied");
		first.send({ type: "move", cell: 0, ply: 0 });
		await second.next("room");

		second.send({ type: "move", cell: 0, ply: 1 });

		expect((await second.next("rejected")).reason).toBe("illegal-move");
	});

	it.each([
		{ name: "形式の違う JSON", payload: JSON.stringify({ type: "move", cell: "0", ply: 0 }) },
		{ name: "JSON でない文字列", payload: "{" },
		{ name: "大きすぎる文字列", payload: JSON.stringify({ type: "leave", pad: "x".repeat(400) }) },
	])("$name を送った接続を閉じる", async ({ payload }) => {
		const { first } = await pair(`malformed-${payload.length}`);

		first.raw(payload);

		expect(await first.closed).toBeGreaterThanOrEqual(1008);
	});

	it("参加前の操作を受け付けない", async () => {
		const client = await Client.open("early");

		client.send({ type: "move", cell: 0, ply: 0 });

		expect(await client.closed).toBe(1008);
	});

	it("短時間に送りすぎた接続を閉じる", async () => {
		const { second } = await pair("flood");

		for (let index = 0; index < 30; index += 1) second.send({ type: "rematch" });

		expect(await second.closed).toBe(1008);
	});
});

describe("再接続", () => {
	it("席トークンで同じ席と盤面を復元し、古い接続を閉じる", async () => {
		const { first, second } = await pair("resume");
		first.send({ type: "move", cell: 7, ply: 0 });
		await second.next("room");
		if (first.welcome.role !== "player") throw new Error("Expected a player.");

		const again = await Client.join("resume", 4, first.welcome.token);

		expect(again.welcome).toMatchObject({ role: "player", seat: 0, resumed: true });
		expect(again.welcome.room.moves).toEqual([7]);
		expect(await first.closed).toBe(CLOSE_CODES.seatTakenOver);
	});

	it("切断した席を相手に知らせ、別の人には譲らない", async () => {
		const { first, second } = await pair("drop");

		second.close();
		const update = await first.next("room", ({ room }) => !room.seats[1].connected);
		const newcomer = await Client.join("drop");

		expect(update.room.seats[1]).toMatchObject({ claimed: true, connected: false });
		expect(newcomer.welcome.role).toBe("spectator");
	});

	it("退室した席を次に入った人へ譲る", async () => {
		const { first, second } = await pair("leave");

		second.send({ type: "leave" });
		expect(await second.closed).toBe(CLOSE_CODES.left);
		const update = await first.next("room", ({ room }) => !room.seats[1].claimed);
		const newcomer = await Client.join("leave");

		expect(update.room.seats[1].claimed).toBe(false);
		expect(newcomer.welcome).toMatchObject({ role: "player", seat: 1, resumed: false });
	});
});

describe("再戦", () => {
	it("終局前の再戦要求を拒否し、終局後は両者の同意で先後を交代する", async () => {
		const { first, second } = await pair("rematch", 3);
		first.send({ type: "rematch" });
		expect((await first.next("rejected")).reason).toBe("game-in-progress");

		await playOut(first, second, [0, 9, 1, 10, 2]);
		first.send({ type: "rematch" });
		const waiting = await second.next("room");
		expect(waiting.room.seats[0].wantsRematch).toBe(true);
		first.send({ type: "rematch" });
		expect((await first.next("rejected")).reason).toBe("already-voted");

		second.send({ type: "rematch" });
		const next = await first.next("room", ({ room }) => room.round === 2);

		expect(next.room).toMatchObject({ round: 2, moves: [] });
		expect(next.room.seats.map((seat) => seat.mark)).toEqual(["X", "O"]);
		second.send({ type: "move", cell: 4, ply: 0 });
		expect((await first.next("room")).room.moves).toEqual([4]);
	});

	it("終局後の着手を拒否する", async () => {
		const { first, second } = await pair("over", 3);
		await playOut(first, second, [0, 9, 1, 10, 2]);

		second.send({ type: "move", cell: 11, ply: 5 });

		expect((await second.next("rejected")).reason).toBe("game-over");
	});
});

describe("無人の部屋", () => {
	it("全員が切断したら一定時間後に盤面ごと破棄する", async () => {
		const { first, second } = await pair("idle");
		first.send({ type: "move", cell: 3, ply: 0 });
		await second.next("room");
		const stub = env.ROOMS.getByName("idle");

		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await storedKeys(stub)).toEqual(["room"]);

		first.close();
		second.close();
		await expect.poll(() => connectionCount(stub)).toBe(0);
		const alarm = await runInDurableObject(stub, (_, state) => state.storage.getAlarm());
		expect(alarm).toBeGreaterThan(Date.now() + ROOM_IDLE_TTL_MS - 60_000);

		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await storedKeys(stub)).toEqual([]);
		const fresh = await Client.join("idle");
		expect(fresh.welcome).toMatchObject({ role: "player", seat: 0 });
		expect(fresh.welcome.room.moves).toEqual([]);
		expect((await listDurableObjectIds(env.ROOMS)).length).toBeGreaterThan(0);
	});
});

type Welcome = Extract<ServerMessage, { type: "welcome" }>;

class Client {
	readonly #socket: WebSocket;
	readonly #queue: ServerMessage[] = [];
	readonly #waiters: (() => void)[] = [];
	readonly closed: Promise<number>;
	welcome!: Welcome;

	private constructor(socket: WebSocket) {
		this.#socket = socket;
		socket.accept();
		socket.addEventListener("message", (event) => {
			if (typeof event.data !== "string") throw new TypeError("Expected text.");
			this.#queue.push(JSON.parse(event.data) as ServerMessage);
			for (const wake of this.#waiters.splice(0)) wake();
		});
		this.closed = new Promise((resolve) => {
			socket.addEventListener("close", (event) => resolve(event.code));
		});
	}

	static async open(passphrase: string): Promise<Client> {
		const response = await request(passphrase, { Origin: ORIGIN });
		if (response.webSocket == null) throw new Error(`Upgrade failed: ${response.status}.`);
		return new Client(response.webSocket);
	}

	static async join(passphrase: string, size: 3 | 4 = 4, token: string | null = null) {
		const client = await Client.open(passphrase);
		client.send({ type: "join", size, token });
		client.welcome = await client.next("welcome");
		return client;
	}

	send(message: unknown) {
		this.#socket.send(JSON.stringify(message));
	}

	raw(payload: string) {
		this.#socket.send(payload);
	}

	close() {
		this.#socket.close(1000, "Done.");
	}

	/** 条件に合う次のメッセージまで、それ以前に届いたものを読み捨てる。 */
	async next<T extends ServerMessage["type"]>(
		type: T,
		matches: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true,
	): Promise<Extract<ServerMessage, { type: T }>> {
		while (true) {
			for (let message = this.#queue.shift(); message != null; message = this.#queue.shift()) {
				if (isOfType(message, type) && matches(message)) return message;
			}
			await new Promise<void>((resolve) => {
				this.#waiters.push(resolve);
			});
		}
	}
}

function isOfType<T extends ServerMessage["type"]>(
	message: ServerMessage,
	type: T,
): message is Extract<ServerMessage, { type: T }> {
	return message.type === type;
}

async function request(passphrase: string, headers: Record<string, string>) {
	return await exports.default.fetch(`${ORIGIN}/api/rooms/${encodeURIComponent(passphrase)}`, {
		headers: { Upgrade: "websocket", ...headers },
	});
}

async function pair(passphrase: string, size: 3 | 4 = 4) {
	const first = await Client.join(passphrase, size);
	const second = await Client.join(passphrase, size);
	await first.next("room");
	return { first, second };
}

/** 交互に着手し、最後の手が両者に届くまで待つ。 */
async function playOut(first: Client, second: Client, cells: number[]) {
	for (const [ply, cell] of cells.entries()) {
		const mover = ply % 2 === 0 ? first : second;
		mover.send({ type: "move", cell, ply });
		await first.next("room");
		await second.next("room");
	}
}

async function storedKeys(stub: DurableObjectStub) {
	return await runInDurableObject(stub, (_, state) =>
		[...state.storage.kv.list()].map(([key]) => key),
	);
}

async function connectionCount(stub: DurableObjectStub) {
	return await runInDurableObject(stub, (_, state) => state.getWebSockets().length);
}
