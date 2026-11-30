import { createGame, opponent, play } from "../domain/game.js";

/** @typedef {'host'|'guest'} Seat */
/** @typedef {import('../domain/game.js').Player} Player */
/** @typedef {Readonly<{round:number, ply:number, cell:number|null}>} Action */
/** @typedef {Readonly<Record<Seat, readonly Action[]>>} Journal */
/** @typedef {Readonly<{size:number, first:Player, hostMark:Player, game:import('../domain/game.js').Game, round:number, votes:readonly Seat[], journal:Journal}>} Online */

class ProtocolError extends Error {}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function record(value) {
	return typeof value === "object" && value != null && !Array.isArray(value);
}

/** @param {Seat} seat @returns {Seat} */
export function otherSeat(seat) {
	return seat === "host" ? "guest" : "host";
}

/** @param {unknown} size @param {unknown} first @returns {Online} */
export function createOnline(size, first) {
	if ((size !== 3 && size !== 4) || (first !== "O" && first !== "X"))
		throw new ProtocolError("Invalid room settings.");
	return Object.freeze({
		size,
		first,
		hostMark: first,
		game: createGame(size),
		round: 1,
		votes: Object.freeze([]),
		journal: Object.freeze({ host: Object.freeze([]), guest: Object.freeze([]) }),
	});
}

/** @param {unknown} value @returns {Action} */
function action(value) {
	if (
		!record(value) ||
		typeof value["round"] !== "number" ||
		typeof value["ply"] !== "number" ||
		value["cell"] === undefined ||
		(value["cell"] != null && typeof value["cell"] !== "number")
	)
		throw new ProtocolError("Invalid action.");
	return Object.freeze({ round: value["round"], ply: value["ply"], cell: value["cell"] });
}

/** @param {Online} state @param {Seat} seat @param {unknown} value @returns {Online} */
export function applyAction(state, seat, value) {
	const entry = action(value);
	if (entry.round !== state.round || entry.ply !== state.game.moves.length)
		throw new ProtocolError("Stale action.");
	const journal = Object.freeze({
		...state.journal,
		[seat]: Object.freeze([...state.journal[seat], entry]),
	});
	if (entry.cell != null) {
		const mark = seat === "host" ? state.hostMark : opponent(state.hostMark);
		if (state.game.turn !== mark) throw new ProtocolError("Wrong seat.");
		return Object.freeze({ ...state, journal, game: play(state.game, entry.cell) });
	}
	if (state.game.status === "playing" || state.votes.includes(seat))
		throw new ProtocolError("Invalid rematch vote.");
	if (state.votes.length === 0)
		return Object.freeze({ ...state, journal, votes: Object.freeze([seat]) });
	return Object.freeze({
		...state,
		journal,
		round: state.round + 1,
		hostMark: opponent(state.hostMark),
		game: createGame(state.size),
		votes: Object.freeze([]),
	});
}

/** @param {readonly unknown[]} entries */
function parseEntries(entries) {
	return entries.map(action);
}

/** @param {unknown} value */
function readJournal(value) {
	if (!record(value) || !Array.isArray(value["host"]) || !Array.isArray(value["guest"]))
		throw new ProtocolError("Invalid history.");
	return { host: parseEntries(value["host"]), guest: parseEntries(value["guest"]) };
}

/** @param {Online} state @returns {Seat} */
function nextSeat(state) {
	return state.game.turn === state.hostMark ? "host" : "guest";
}

/** @param {unknown} size @param {unknown} first @param {unknown} value */
export function replay(size, first, value) {
	return replayJournal(size, first, readJournal(value));
}

/** @param {unknown} size @param {unknown} first @param {Journal} journal */
function replayJournal(size, first, journal) {
	let state = createOnline(size, first);
	while (
		state.journal.host.length + state.journal.guest.length <
		journal.host.length + journal.guest.length
	) {
		let seat = nextSeat(state);
		if (state.game.status !== "playing") {
			const hostVote = journal.host.at(state.journal.host.length);
			seat = hostVote?.round === state.round && !state.votes.includes("host") ? "host" : "guest";
		}
		state = applyAction(state, seat, journal[seat][state.journal[seat].length]);
	}
	return state;
}

/** @param {readonly Action[]} prefix @param {readonly Action[]} full */
function isPrefix(prefix, full) {
	return (
		prefix.length <= full.length &&
		prefix.every(
			(entry, i) =>
				entry.round === full[i].round && entry.ply === full[i].ply && entry.cell === full[i].cell,
		)
	);
}

/** @param {Online} state @param {Seat} own @param {unknown} value */
export function reconcile(state, own, value) {
	const remote = readJournal(value);
	const peer = otherSeat(own);
	if (!isPrefix(remote[own], state.journal[own]) || !isPrefix(state.journal[peer], remote[peer]))
		throw new ProtocolError("Conflicting history.");
	// 相手側の履歴も単独で合法であることを確認してから、未送達の自分の操作を戻す。
	const observed = replayJournal(state.size, state.first, remote);
	if (remote[own].length === state.journal[own].length) return observed;
	return replayJournal(state.size, state.first, { ...remote, [own]: state.journal[own] });
}
