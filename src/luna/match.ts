import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { toIndex } from "../domain/geometry.js";
import { MAX_REMARK_LENGTH } from "../domain/remark.js";
import { assess, coordinate, describePosition } from "./advice.ts";
import { Seat } from "./seat.ts";
import { STATE_DIR } from "./settings.ts";

/** 相手がつながったまま指さないとき、長考として待つ時間。 */
const IDLE_LIMIT_MS = 5 * 60_000;
/** 相手の接続が切れてから、戻るのを待つ時間。 */
const ABSENCE_LIMIT_MS = 90_000;
/** 操作が途絶えたとき、相手を待たせ続けずに席を立つまで。 */
const SILENCE_LIMIT_MS = 3 * 60_000;
/** 決着してから、再戦の申し込みを待つ時間。 */
const REMATCH_WAIT_MS = 75_000;
/** 最後の局のあと、相手が決着の演出を見終えるまで席に残る時間。 */
const LINGER_MS = 30_000;
const MAX_ROUNDS = 2;
const LEAVE_GRACE_MS = 1500;

type Waiter = {
	ready: () => string | null;
	resolve: (text: string) => void;
	reject: (error: Error) => void;
};
type Turn = { ply: number; cell: number; seconds: number };

/** 入室から退室までの一局。操作のたびに、次に決めることができるまで待って文で返す。 */
export class Match {
	readonly #seat: Seat;
	readonly #callId: string;
	readonly #onEnd: () => void;
	readonly #startedAt = Date.now();
	readonly #turns: Turn[] = [];
	readonly #results: string[] = [];
	#waiter: Waiter | null = null;
	#rounds = 1;
	#myTurnSince: number | null = null;
	#theirTurnSince: number | null = null;
	#absentSince: number | null = null;
	#commandAt = Date.now();
	#overSince: number | null = null;
	#playing = false;
	#seatedAt: number | null = null;
	#ended: string | null = null;

	constructor(callId: string, onEnd: () => void) {
		this.#callId = callId;
		this.#onEnd = onEnd;
		this.#seat = new Seat(
			callId,
			() => this.#advance(),
			(reason) => this.#end(reason),
		);
		setInterval(() => this.#watch(), 1000);
	}

	async run(command: string, args: readonly string[]): Promise<string> {
		this.#commandAt = Date.now();
		if (this.#ended != null) return this.#ended;
		if (command === "say") {
			this.#say(args.at(0));
			return "伝えた";
		}
		if (this.#waiter != null) throw new Error("前の操作がまだ待っている");
		switch (command) {
			case "enter":
				return await this.#enter(args.at(1));
			case "wait":
				return await this.#until(() => this.#decision());
			case "move":
				return await this.#move(args.at(0) ?? "", args.at(1));
			case "finish":
				return await this.#finish(args.at(0));
			case "rematch":
				return await this.#rematch(args.at(0));
			case "leave":
				this.#leave(args.at(0), "退室した");
				return "退室した";
			default:
				throw new Error(`知らない操作: ${command}`);
		}
	}

	async #enter(remark: string | undefined): Promise<string> {
		await this.#until(() => (this.#seat.index == null ? null : "seated"));
		if (this.#ended != null) return this.#ended;
		this.#say(remark);
		// 決着した盤に呼ばれたら、次の局を始めるために再戦に同意する。
		if (this.#seat.game.status !== "playing") {
			this.#seat.send({ type: "rematch" });
			return await this.#until(() =>
				this.#seat.game.status === "playing" ? this.#decision() : null,
			);
		}
		return await this.#until(() => this.#decision());
	}

	async #move(target: string, remark: string | undefined): Promise<string> {
		const { game } = this.#seat;
		if (game.status !== "playing") throw new Error("対局は終わっている。finish を使う");
		if (game.turn !== this.#seat.mine.mark) throw new Error("相手の番。wait を使う");

		const cell = toIndex(target.split(",").map(Number), game.geometry.size);
		if (game.board[cell] != null) throw new Error(`${target} は埋まっている`);
		assertRemark(remark);
		const { loses } = assess(game, cell);

		this.#turns.push({
			ply: game.moves.length,
			cell,
			seconds: secondsSince(this.#myTurnSince ?? Date.now()),
		});
		const ply = game.moves.length;
		const { arrivals } = this.#seat;
		this.#seat.send({ type: "move", cell, ply });
		const sent = await this.#until(() => {
			if (this.#seat.game.moves.length > ply) return "placed";
			return this.#seat.arrivals === arrivals ? null : "lost";
		});
		if (sent === "lost") throw new Error("接続が切れて手が届かなかった。もう一度 move");
		// 前の手へのひとことは、次の手まで残さない。
		this.#say(remark ?? (this.#remark == null ? undefined : ""));
		const next = await this.#until(() => this.#decision());
		return loses ? `（いまの手は、相手に勝ち筋を残していた）\n${next}` : next;
	}

	/** 決着のひとことを伝え、再戦の申し込みを待つ。もう受けない回数なら、演出が終わる頃に退室する。 */
	async #finish(remark: string | undefined): Promise<string> {
		if (this.#seat.game.status === "playing") throw new Error("まだ対局中");
		this.#say(remark);
		if (this.#lastRound) return await this.#until(() => null);
		return await this.#until(() =>
			this.#seat.opponent.wantsRematch
				? "再戦を申し込まれた。受けるなら rematch、帰るなら leave"
				: null,
		);
	}

	async #rematch(remark: string | undefined): Promise<string> {
		if (!this.#seat.opponent.wantsRematch) throw new Error("相手はまだ再戦を望んでいない");
		assertRemark(remark);
		this.#rounds += 1;
		this.#overSince = null;
		this.#seat.send({ type: "rematch" });
		await this.#until(() => (this.#seat.game.status === "playing" ? "started" : null));
		this.#say(remark);
		return await this.#until(() => this.#decision());
	}

	#say(remark: string | undefined): void {
		if (remark === undefined || this.#ended != null) return;
		assertRemark(remark);
		this.#seat.send({ type: "say", text: remark === "" ? null : remark });
	}

	get #lastRound(): boolean {
		return this.#rounds >= MAX_ROUNDS;
	}

	get #remark(): string | null {
		const luna = this.#seat.room?.luna;
		return luna?.state === "seated" ? luna.remark : null;
	}

	/** 自分の番か決着なら、その説明。相手の番なら null。 */
	#decision(): string | null {
		const { game, mine } = this.#seat;
		if (game.status === "playing") return game.turn === mine.mark ? describePosition(game) : null;

		const last = game.moves.at(-1);
		const result =
			game.status === "draw"
				? "引き分け"
				: game.winner === mine.mark
					? "あなたの勝ち"
					: "あなたの負け";
		const line = game.winningLines
			.map((id) => game.geometry.lines[id].map((cell) => coordinate(game, cell)).join(" → "))
			.join(" / ");
		const move = last === undefined ? "" : `  最後の手 ${coordinate(game, last.cell)}`;
		return `決着: ${result}  ${game.moves.length}手${move}\n${line}\nひとことを添えて finish`;
	}

	async #until(ready: () => string | null): Promise<string> {
		if (this.#ended != null) return this.#ended;
		const now = this.#seat.index == null ? null : ready();
		if (now != null) return now;
		return await new Promise((resolve, reject) => {
			this.#waiter = { ready, resolve, reject };
		});
	}

	/** 部屋の様子が変わるたびに時計を進め、待っている操作に答える。 */
	#advance(): void {
		if (this.#seat.index == null || this.#ended != null) return;
		const now = Date.now();
		this.#seatedAt ??= now;
		if (!this.#seat.opponent.claimed) {
			this.#leave(undefined, "相手が退室したので、席を立った");
			return;
		}

		const { game } = this.#seat;
		const playing = game.status === "playing";
		const mine = playing && game.turn === this.#seat.mine.mark;
		this.#myTurnSince = mine ? (this.#myTurnSince ?? now) : null;
		this.#theirTurnSince = playing && !mine ? (this.#theirTurnSince ?? now) : null;
		this.#absentSince = this.#seat.opponent.connected ? null : (this.#absentSince ?? now);
		if (playing) this.#overSince = null;
		else if (this.#overSince == null) {
			this.#overSince = now;
			// 決着した盤に呼ばれて座っただけなら、自分の結果ではない。
			if (this.#playing) this.#results.push(this.#outcome());
		}
		this.#playing = playing;

		const waiter = this.#waiter;
		if (waiter == null) return;
		const { rejection } = this.#seat;
		if (rejection != null) {
			this.#seat.rejection = null;
			this.#waiter = null;
			waiter.reject(new Error(`部屋に断られた: ${rejection}`));
			return;
		}
		const text = waiter.ready();
		if (text == null) return;
		this.#waiter = null;
		this.#commandAt = now;
		waiter.resolve(text);
	}

	#outcome(): string {
		const { winner } = this.#seat.game;
		if (winner == null) return "draw";
		return winner === this.#seat.mine.mark ? "win" : "loss";
	}

	#watch(): void {
		if (this.#ended != null) return;
		const past = (since: number | null, limit: number) =>
			since != null && Date.now() - since > limit;
		if (past(this.#absentSince, ABSENCE_LIMIT_MS))
			this.#leave(undefined, "相手の接続が戻らないので、席を立った");
		else if (past(this.#theirTurnSince, IDLE_LIMIT_MS))
			this.#leave(undefined, "相手が長く指さないので、席を立った");
		else if (
			this.#waiter != null &&
			past(this.#overSince, this.#lastRound ? LINGER_MS : REMATCH_WAIT_MS)
		)
			this.#leave(
				undefined,
				this.#lastRound ? "2局を終えて席を立った" : "再戦がないので席を立った",
			);
		else if (this.#waiter == null && past(this.#commandAt, SILENCE_LIMIT_MS))
			this.#leave(undefined, "操作が途絶えたので、席を立った");
	}

	#leave(remark: string | undefined, reason: string): void {
		try {
			this.#say(remark);
			this.#seat.send({ type: "leave" });
		} catch (error) {
			// 切れている間は知らせられない。席は窓口が期限で空ける。
			console.error(error);
		}
		this.#end(reason);
	}

	#end(reason: string): void {
		if (this.#ended != null) return;
		this.#ended = reason;
		this.#waiter?.resolve(reason);
		this.#waiter = null;
		void this.#record(reason).finally(() => setTimeout(this.#onEnd, LEAVE_GRACE_MS));
	}

	/** 待ち時間を振り返るための記録。部屋の合言葉は、もともと知らされていない。 */
	async #record(reason: string): Promise<void> {
		const directory = join(STATE_DIR, "matches");
		await mkdir(directory, { recursive: true, mode: 0o700 });
		const record = {
			callId: this.#callId,
			startedAt: new Date(this.#startedAt).toISOString(),
			seatedAfterSeconds: this.#seatedAt == null ? null : (this.#seatedAt - this.#startedAt) / 1000,
			durationSeconds: secondsSince(this.#startedAt),
			size: this.#seat.room?.size ?? null,
			results: this.#results,
			finalMoves: this.#seat.room?.moves ?? [],
			turns: this.#turns,
			reason,
		};
		await writeFile(
			join(directory, `${record.startedAt.replaceAll(":", "")}.json`),
			`${JSON.stringify(record)}\n`,
			{ mode: 0o600 },
		);
	}
}

function assertRemark(remark: string | undefined): void {
	if (remark !== undefined && remark.length > MAX_REMARK_LENGTH)
		throw new Error(`ひとことは${MAX_REMARK_LENGTH}文字まで`);
}

function secondsSince(time: number): number {
	return Math.round((Date.now() - time) / 100) / 10;
}
