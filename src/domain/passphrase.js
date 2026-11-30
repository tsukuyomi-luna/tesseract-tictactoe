/** 口頭やチャットで伝えられる長さに収める。 */
export const PASSPHRASE_MAX_LENGTH = 24;

const GRAPHEMES = new Intl.Segmenter("ja", { granularity: "grapheme" });

export class PassphraseError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "PassphraseError";
	}
}

/**
 * 全角・半角や大文字・小文字、前後と連続する空白の違いで別の部屋にならないよう揃える。
 *
 * @param {string} input
 * @returns {string}
 */
export function normalizePassphrase(input) {
	const value = input.normalize("NFKC").trim().replaceAll(/\s+/gu, " ").toLowerCase();
	const length = [...GRAPHEMES.segment(value)].length;
	if (length === 0) throw new PassphraseError("Passphrase is empty.");
	if (length > PASSPHRASE_MAX_LENGTH) throw new PassphraseError("Passphrase is too long.");
	return value;
}
