import { readFileSync } from "node:fs";

/** ホスト側のプログラムの設定。値は環境変数で渡し、このリポジトリには書かない。 */
const SITE = required("TESSERACT_SITE");
export const STATE_DIR = required("TESSERACT_STATE_DIR");

export function endpoint(path: string): URL {
	const url = new URL(path, SITE);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	return url;
}

export function authorization(): { Authorization: string } {
	const token = readFileSync(required("TESSERACT_LUNA_TOKEN_FILE"), "utf8").trim();
	return { Authorization: `Bearer ${token}` };
}

function required(name: string): string {
	const value = process.env[name];
	if (value === undefined || value === "") throw new Error(`Set ${name}.`);
	return value;
}
