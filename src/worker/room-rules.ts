import * as v from "valibot";

import { createGame, GameError, opponent, play } from "../domain/game.js";
import type { Game, Player } from "../domain/game.js";
import type { BoardSize, RejectReason, SeatIndex } from "./protocol.ts";

export const RoomRecordSchema = v.strictObject({
	size: v.picklist([3, 4]),
	round: v.pipe(v.number(), v.integer(), v.minValue(1)),
	moves: v.array(v.pipe(v.number(), v.integer())),
	tokens: v.tuple([v.nullable(v.string()), v.nullable(v.string())]),
	rematch: v.tuple([v.boolean(), v.boolean()]),
});

/** 部屋の永続化する状態。盤面は moves から再生して求める。 */
export type RoomRecord = v.InferOutput<typeof RoomRecordSchema>;

export type Room = Readonly<{ record: RoomRecord; game: Game }>;

export class RoomRuleError extends Error {
	readonly reason: RejectReason;

	constructor(reason: RejectReason) {
		super(`Rejected: ${reason}.`);
		this.name = "RoomRuleError";
		this.reason = reason;
	}
}

export const SEATS: readonly SeatIndex[] = [0, 1];

export function createRoom(size: BoardSize): Room {
	return {
		record: { size, round: 1, moves: [], tokens: [null, null], rematch: [false, false] },
		game: createGame(size),
	};
}

export function restoreRoom(record: RoomRecord): Room {
	const game = record.moves.reduce((state, cell) => play(state, cell), createGame(record.size));
	return { record, game };
}

/** 奇数局は先に座った席が先手になり、再戦のたびに先後を入れ替える。 */
export function markOf(record: RoomRecord, seat: SeatIndex): Player {
	const firstSeatMark: Player = record.round % 2 === 1 ? "O" : "X";
	return seat === 0 ? firstSeatMark : opponent(firstSeatMark);
}

export function seatWithToken(record: RoomRecord, token: string): SeatIndex | null {
	return SEATS.find((seat) => record.tokens[seat] === token) ?? null;
}

export function claimSeat(room: Room, token: string): { room: Room; seat: SeatIndex } | null {
	const seat = SEATS.find((candidate) => room.record.tokens[candidate] == null);
	if (seat === undefined) return null;

	const tokens = withSeat(room.record.tokens, seat, token);
	return { room: { ...room, record: { ...room.record, tokens } }, seat };
}

export function releaseSeat(room: Room, seat: SeatIndex): Room {
	const tokens = withSeat(room.record.tokens, seat, null);
	const rematch = withSeat(room.record.rematch, seat, false);
	return { ...room, record: { ...room.record, tokens, rematch } };
}

export function playMove(room: Room, seat: SeatIndex, cell: number, ply: number): Room {
	const { record, game } = room;
	if (record.tokens.some((token) => token == null)) throw new RoomRuleError("waiting-for-opponent");
	if (game.status !== "playing") throw new RoomRuleError("game-over");
	if (ply !== game.moves.length) throw new RoomRuleError("stale-move");
	if (markOf(record, seat) !== game.turn) throw new RoomRuleError("not-your-turn");

	let next: Game;
	try {
		next = play(game, cell);
	} catch (error) {
		if (error instanceof GameError) throw new RoomRuleError("illegal-move");
		throw error;
	}
	return { record: { ...record, moves: [...record.moves, cell] }, game: next };
}

/** 両席がそろって同意したら、先後を入れ替えて次の局を始める。 */
export function voteRematch(room: Room, seat: SeatIndex): Room {
	const { record } = room;
	if (room.game.status === "playing") throw new RoomRuleError("game-in-progress");
	if (record.rematch[seat]) throw new RoomRuleError("already-voted");

	const rematch = withSeat(record.rematch, seat, true);
	if (!rematch.every(Boolean)) return { ...room, record: { ...record, rematch } };

	return {
		record: { ...record, round: record.round + 1, moves: [], rematch: [false, false] },
		game: createGame(record.size),
	};
}

function withSeat<T>(pair: readonly [T, T], seat: SeatIndex, value: T): [T, T] {
	return seat === 0 ? [value, pair[1]] : [pair[0], value];
}
