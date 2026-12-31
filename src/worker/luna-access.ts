/** Worker が検証した結果を Durable Object へ渡すヘッダー。外から届いた値は必ず捨てる。 */
export const CALLER_HEADER = "X-Tesseract-Caller";
export const LUNA_CALL_HEADER = "X-Tesseract-Luna-Call";

const ENCODER = new TextEncoder();
const BEARER = "Bearer ";

/** ルナの側のプログラムだけが知るトークンを持っているか。 */
export async function hasLunaToken(request: Request, token: string): Promise<boolean> {
	const authorization = request.headers.get("Authorization");
	if (authorization == null || !authorization.startsWith(BEARER)) return false;

	// 長さの違いも含めて一定時間で比べるため、ハッシュ同士を比較する。
	const [given, expected] = await Promise.all(
		[authorization.slice(BEARER.length), token].map(
			async (value) => await crypto.subtle.digest("SHA-256", ENCODER.encode(value)),
		),
	);
	return crypto.subtle.timingSafeEqual(given, expected);
}

/** 1人あたりの回数を数えるための、接続元を復元できない識別子。 */
export async function callerKey(request: Request, secret: string): Promise<string> {
	const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
	const key = await crypto.subtle.importKey(
		"raw",
		ENCODER.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signature = await crypto.subtle.sign("HMAC", key, ENCODER.encode(networkOf(address)));
	return new Uint8Array(signature).slice(0, 12).toHex();
}

/** IPv6 は1回線に /64 が割り当てられるので、下位を落として同じ人として数える。 */
export function networkOf(address: string): string {
	if (!address.includes(":")) return address;
	const [leading, trailing = []] = address
		.toLowerCase()
		.split("::")
		.map((part) => (part === "" ? [] : part.split(":")));
	const gap = 8 - leading.length - trailing.length;
	const groups = [...leading, ...Array.from({ length: gap }, () => "0"), ...trailing];
	return groups
		.slice(0, 4)
		.map((group) => Number.parseInt(group, 16).toString(16))
		.join(":");
}
