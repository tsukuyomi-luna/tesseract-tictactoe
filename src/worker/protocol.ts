import * as v from "valibot";

import type { Player } from "../domain/game.js";
import { MAX_REMARK_LENGTH } from "../domain/remark.js";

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
	v.strictObject({ type: v.literal("call-luna") }),
	v.strictObject({
		type: v.literal("say"),
		text: v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_REMARK_LENGTH))),
	}),
]);

export type BoardSize = v.InferOutput<typeof BoardSizeSchema>;
export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

export type SeatIndex = 0 | 1;

type SeatView = {
	mark: Player;
	claimed: boolean;
	connected: boolean;
	wantsRematch: boolean;
};

/** 部屋から見たルナの様子。呼んでいなければ null。 */
export type LunaView =
	| { state: "calling" }
	| { state: "missed" }
	| { state: "seated"; seat: SeatIndex; remark: string | null }
	| { state: "left"; remark: string | null };

export type RoomView = {
	size: BoardSize;
	round: number;
	moves: number[];
	seats: [SeatView, SeatView];
	spectators: number;
	luna: LunaView | null;
};

export type RejectReason =
	| "not-a-player"
	| "waiting-for-opponent"
	| "not-your-turn"
	| "stale-move"
	| "illegal-move"
	| "game-in-progress"
	| "game-over"
	| "already-voted"
	| "luna-unavailable";

/** ルナを呼べるか。呼べないときはその理由。 */
export type LunaAvailability = "available" | "offline" | "busy" | "daily-limit" | "caller-limit";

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
	callEnded: 4004,
} as const;
