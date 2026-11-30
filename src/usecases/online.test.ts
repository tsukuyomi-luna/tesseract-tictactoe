import { describe, expect, it } from "vitest";

import { applyAction, createOnline, otherSeat, reconcile, replay } from "./online.js";
import type { Online, Seat } from "./online.js";

function move(state: Online, seat: Seat, cell: number | null) {
	return applyAction(state, seat, { round: state.round, ply: state.game.moves.length, cell });
}

describe.each(["host", "guest"] as const)("%s の受信検証", (seat) => {
	const peer = otherSeat(seat);
	const initial = createOnline(3, seat === "host" ? "O" : "X");
	const first = move(initial, seat, 0);
	const second = move(first, peer, 3);
	it("手番、重複、範囲、占有、形式、局番号を検証する", () => {
		expect(() => move(initial, peer, 0)).toThrow("Wrong seat");
		expect(() => applyAction(first, seat, first.journal[seat][0])).toThrow("Stale");
		expect(() => move(first, peer, 0)).toThrow("occupied");
		for (const cell of [-1, 81, 1.5]) expect(() => move(first, peer, cell)).toThrow("outside");
		for (const malformed of [null, [], { board: [] }, { ply: "0", round: 1, cell: 0 }])
			expect(() => applyAction(initial, seat, malformed)).toThrow("Invalid action");
		expect(() => applyAction(initial, seat, { ply: 0, round: 2, cell: 0 })).toThrow("Stale");
		expect(() => move(first, peer, null)).toThrow("rematch");
	});
	it("再接続で未着の相手の手を再生し、自分の未送達の手を保持する", () => {
		expect(reconcile(first, seat, second.journal)).toEqual(second);
		expect(reconcile(second, peer, first.journal)).toEqual(second);
	});
	it("相手による自分の手の捏造と既知の履歴の変更を拒否する", () => {
		expect(() => reconcile(initial, seat, first.journal)).toThrow("Conflicting");
		expect(() => reconcile(first, peer, initial.journal)).toThrow("Conflicting");
		expect(() => reconcile(second, seat, move(first, peer, 7).journal)).toThrow("Conflicting");
		expect(() => reconcile(initial, seat, { host: [], guest: [{}] })).toThrow("Invalid");
		expect(() => replay(3, initial.first, { [seat]: [], [peer]: second.journal[peer] })).toThrow(
			"Invalid",
		);
	});
	it("終局後は双方の同意でだけ先後手を交代し、以前の局の操作を拒否する", () => {
		const won = move(move(move(second, seat, 1), peer, 4), seat, 2);
		expect(() => move(won, peer, 5)).toThrow("ended");
		const vote = move(won, peer, null);
		expect(() => move(vote, peer, null)).toThrow("vote");
		const next = move(vote, seat, null);
		expect(next.game.moves).toHaveLength(0);
		expect(next.hostMark).not.toBe(initial.hostMark);
		expect(next.size).toBe(3);
		expect(() => reconcile(vote, seat, next.journal)).toThrow("Conflicting");
		expect(reconcile(move(won, seat, null), seat, vote.journal)).toEqual(next);
		expect(replay(3, initial.first, next.journal)).toEqual(next);
		expect(() => applyAction(next, seat, first.journal[seat][0])).toThrow("Stale");
	});
});
