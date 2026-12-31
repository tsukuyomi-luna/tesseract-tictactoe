import { exports } from "cloudflare:workers";

import type { ServerMessage } from "./protocol.ts";
import { parseServerMessage } from "./server-message.ts";

export const ORIGIN = "https://tesseract.example";

type Welcome = Extract<ServerMessage, { type: "welcome" }>;

export class Client {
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
			this.#queue.push(parseServerMessage(event.data));
			for (const wake of this.#waiters.splice(0)) wake();
		});
		this.closed = new Promise((resolve) => {
			socket.addEventListener("close", (event) => resolve(event.code));
		});
	}

	static accept(response: Response): Client {
		if (response.webSocket == null) throw new Error(`Upgrade failed: ${response.status}.`);
		return new Client(response.webSocket);
	}

	static async open(passphrase: string, address = "192.0.2.1"): Promise<Client> {
		return Client.accept(
			await request(passphrase, { Origin: ORIGIN, "CF-Connecting-IP": address }),
		);
	}

	static async join(
		passphrase: string,
		size: 3 | 4 = 4,
		token: string | null = null,
		address?: string,
	) {
		const client = await Client.open(passphrase, address);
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

export async function request(passphrase: string, headers: Record<string, string>) {
	return await exports.default.fetch(`${ORIGIN}/api/rooms/${encodeURIComponent(passphrase)}`, {
		headers: { Upgrade: "websocket", ...headers },
	});
}

export async function pair(passphrase: string, size: 3 | 4 = 4) {
	const first = await Client.join(passphrase, size);
	const second = await Client.join(passphrase, size);
	await first.next("room");
	return { first, second };
}

/** 交互に着手し、最後の手が両者に届くまで待つ。 */
export async function playOut(first: Client, second: Client, cells: number[]) {
	for (const [ply, cell] of cells.entries()) {
		const mover = ply % 2 === 0 ? first : second;
		mover.send({ type: "move", cell, ply });
		await first.next("room");
		await second.next("room");
	}
}
