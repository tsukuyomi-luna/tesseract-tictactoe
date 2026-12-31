import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";

const ROOT = new URL("../../", import.meta.url);

/** ルナの側で動かすプログラム（src/luna）を、手元の部屋につないで操作する。 */
export class LunaSide {
	readonly #directory: string;
	readonly #env: NodeJS.ProcessEnv;
	readonly #calls: string[] = [];
	#host: ChildProcess | null = null;

	private constructor(directory: string, site: string) {
		this.#directory = directory;
		this.#env = {
			...process.env,
			TESSERACT_SITE: site,
			TESSERACT_STATE_DIR: directory,
			TESSERACT_LUNA_TOKEN_FILE: join(directory, "token"),
		};
	}

	static async create(site: string, token: string): Promise<LunaSide> {
		const directory = await mkdtemp(join(tmpdir(), "tesseract-luna-"));
		await writeFile(join(directory, "token"), token);
		return new LunaSide(directory, site);
	}

	async connect(): Promise<void> {
		const host = spawn(process.execPath, ["src/luna/host.ts", "20", "20"], {
			cwd: ROOT,
			env: this.#env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		this.#host = host;
		createInterface({ input: host.stdout }).on("line", (line) => {
			const callId = /"call_id":"(?<id>[^"]+)"/u.exec(line)?.groups?.["id"];
			if (callId !== undefined) this.#calls.push(callId);
		});
		// 接続できたことは標準エラー出力の1行目で分かる。
		await once(createInterface({ input: host.stderr }), "line");
	}

	async disconnect(): Promise<void> {
		const host = this.#host;
		this.#host = null;
		if (host == null || host.exitCode != null) return;
		const exited = once(host, "exit");
		host.kill();
		await exited;
	}

	async nextCall(): Promise<string> {
		while (true) {
			const callId = this.#calls.shift();
			if (callId !== undefined) return callId;
			await new Promise((resolve) => {
				setTimeout(resolve, 50);
			});
		}
	}

	/** 席の操作を1つ行い、次に決めることができるまで待った結果を返す。 */
	async table(...args: string[]): Promise<string> {
		const child = spawn(process.execPath, ["src/luna/table.ts", ...args], {
			cwd: ROOT,
			env: this.#env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const [output, error] = await Promise.all([text(child.stdout), text(child.stderr)]);
		if (error !== "") throw new Error(error);
		return output;
	}

	async stop(): Promise<void> {
		await this.disconnect();
		await rm(this.#directory, { recursive: true, force: true });
	}
}
