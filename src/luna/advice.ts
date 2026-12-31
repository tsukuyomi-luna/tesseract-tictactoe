import { emptyCells, rankMoves } from "../domain/cpu.js";
import { opponent, play, threats } from "../domain/game.js";
import type { Game, Player } from "../domain/game.js";
import { toCoordinate } from "../domain/geometry.js";

const CANDIDATE_COUNT = 8;
const MARKS: Record<Player, string> = { O: "○", X: "×" };

type Candidate = { cell: number; notes: string[]; loses: boolean };

/** 評価の高い手と、指した直後に起きること。どれを指すかは読み手が決める。 */
function candidates(game: Game): Candidate[] {
	const cells = emptyCells(game);
	const wins = new Set(threats(game, game.turn).keys());
	const blocks = new Set(threats(game, opponent(game.turn)).keys());
	const ranked = rankMoves(game, cells, "strong").map(({ cell }) => cell);
	const winning = ranked.filter((cell) => wins.has(cell));
	const blocking = ranked.filter((cell) => blocks.has(cell));
	return [...new Set([...winning, ...blocking, ...ranked])]
		.slice(0, CANDIDATE_COUNT)
		.map((cell) => assess(game, cell));
}

/** 一手指したあとの、勝ち・リーチ・相手の勝ち筋を調べる。 */
export function assess(game: Game, cell: number): Candidate {
	const me = game.turn;
	const rival = opponent(me);
	const blocks = threats(game, rival).has(cell);
	const next = play(game, cell);
	if (next.status === "won") return { cell, notes: ["この手で勝ち"], loses: false };

	const notes: string[] = [];
	if (blocks) notes.push("相手のリーチを止める");
	const mine = threats(next, me).size;
	if (mine === 1) notes.push("リーチ");
	if (mine >= 2) notes.push(`${mine}か所のリーチ`);

	const loses = threats(next, rival).size > 0;
	if (loses) notes.push("警告: 次に相手が勝てる");
	else if (mine === 0 && canFork(next)) notes.push("注意: 次に相手が2か所のリーチを作れる");
	return { cell, notes, loses };
}

/** 手番の側が、一手で2か所以上のリーチを作れるか。 */
function canFork(game: Game): boolean {
	return emptyCells(game).some((cell) => {
		const next = play(game, cell);
		return next.status === "playing" && threats(next, game.turn).size >= 2;
	});
}

export function coordinate(game: Game, cell: number): string {
	return toCoordinate(cell, game.geometry.size).join(",");
}

/** 盤面、直前の手、候補を、一手を選ぶのに足りるだけの文にする。 */
export function describePosition(game: Game): string {
	const latest = game.moves.at(-1);
	const lines = [
		`盤 ${game.geometry.size}⁴  ${game.moves.length}手目まで  あなたは${MARKS[game.turn]}  座標は w,x,y,z`,
		latest === undefined
			? "あなたが最初の手を指す"
			: `直前の手 ${MARKS[latest.player]} ${coordinate(game, latest.cell)}`,
		...(["O", "X"] as const).map((player) => `${MARKS[player]} ${stones(game, player)}`),
		"候補",
		...candidates(game).map(({ cell, notes }) =>
			`  ${coordinate(game, cell)}  ${notes.join("、")}`.trimEnd(),
		),
	];
	return lines.join("\n");
}

function stones(game: Game, player: Player): string {
	const cells = game.moves.filter((move) => move.player === player);
	return cells.length === 0 ? "なし" : cells.map(({ cell }) => coordinate(game, cell)).join(" ");
}
