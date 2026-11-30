import * as v from "valibot";

import type { Player } from "../domain/game.js";

/** 1手の送信は数十バイトなので、余裕を持たせても小さく抑える。 */
export const MAX_MESSAGE_BYTES = 256;

const BoardSizeSchema = v.picklist([3, 4]);

export const ClientMessageSchema = v.variant("type", [
	v.strictObject({
		type: v.literal("join"),
		size: BoardSizeSchema,
		token: v.nullable(v.pipe(v.string(), v.uuid())),
	}),
	v.strictObject({
		type: v.literal("move"),
		cell: v.pipe(v.number(), v.integer()),
		ply: v.pipe(v.number(), v.integer()),
	}),
	v.strictObject({ type: v.literal("rematch") }),
	v.strictObject({ type: v.literal("leave") }),
]);

export type BoardSize = v.InferOutput<typeof BoardSizeSchema>;
export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

export type SeatIndex = 0 | 1;

export type SeatView = {
	mark: Player;
	claimed: boolean;
	connected: boolean;
	wantsRematch: boolean;
};

export type RoomView = {
	size: BoardSize;
	round: number;
	moves: number[];
	seats: [SeatView, SeatView];
	spectators: number;
};

export type RejectReason =
	| "not-a-player"
	| "waiting-for-opponent"
	| "not-your-turn"
	| "stale-move"
	| "illegal-move"
	| "game-in-progress"
	| "game-over"
	| "already-voted";

export type ServerMessage =
	| {
			type: "welcome";
			role: "player";
			seat: SeatIndex;
			token: string;
			resumed: boolean;
			room: RoomView;
	  }
	| { type: "welcome"; role: "spectator"; room: RoomView }
	| { type: "room"; room: RoomView }
	| { type: "rejected"; reason: RejectReason; room: RoomView };

/** 4000 番台はアプリケーションが意味を定義できる close code の範囲。 */
export const CLOSE_CODES = {
	roomFull: 4001,
	seatTakenOver: 4002,
	left: 4003,
} as const;
