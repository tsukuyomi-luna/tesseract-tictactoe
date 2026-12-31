import * as v from "valibot";

import type { LunaView, SeatIndex } from "./protocol.ts";

/** 部屋に保存するルナの様子。盤面の記録とは別に持ち、呼ばれたことのない部屋には残さない。 */
export const LunaVisitSchema = v.variant("state", [
	v.strictObject({ state: v.literal("calling"), callId: v.string() }),
	v.strictObject({ state: v.literal("missed") }),
	v.strictObject({
		state: v.literal("seated"),
		callId: v.string(),
		seat: v.picklist([0, 1]),
		remark: v.nullable(v.string()),
	}),
	v.strictObject({ state: v.literal("left"), remark: v.nullable(v.string()) }),
]);

export type LunaVisit = v.InferOutput<typeof LunaVisitSchema>;

/** 呼び出しの ID は参加者に見せない。 */
export function viewOfVisit(visit: LunaVisit | null): LunaView | null {
	if (visit == null) return null;
	switch (visit.state) {
		case "calling":
		case "missed":
			return { state: visit.state };
		case "seated":
			return { state: "seated", seat: visit.seat, remark: visit.remark };
		case "left":
			return visit;
		default: {
			const unexpected: never = visit;
			throw new Error(`Unexpected visit: ${JSON.stringify(unexpected)}.`);
		}
	}
}

/** 呼び出し中か着席中なら、その呼び出しの ID。 */
export function activeCallId(visit: LunaVisit | null): string | null {
	return visit?.state === "calling" || visit?.state === "seated" ? visit.callId : null;
}

export function isLunaSeat(
	visit: LunaVisit | null,
	seat: SeatIndex,
): visit is Extract<LunaVisit, { state: "seated" }> {
	return visit?.state === "seated" && visit.seat === seat;
}
