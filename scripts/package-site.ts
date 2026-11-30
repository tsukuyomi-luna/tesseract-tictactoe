import { cp, glob, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** ブラウザーが読むファイル。変換せずにそのまま配信する。 */
const SITE_FILES = [
	"index.html",
	"style.css",
	"LICENSE",
	"public/**/*",
	"src/domain/*.js",
	"src/usecases/*.js",
	"src/ui/**/*.js",
	"vendor/three/*.js",
	"vendor/three/LICENSE",
];

async function main() {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const destination = `${root}_site/`;

	await rm(destination, { recursive: true, force: true });
	for (const pattern of SITE_FILES) {
		for await (const file of glob(pattern, { cwd: root, withFileTypes: false })) {
			const target = destination + file.replace(/^public\//u, "");
			await mkdir(dirname(target), { recursive: true });
			await cp(root + file, target, { recursive: true });
		}
	}
	console.log(`Packaged site: ${destination}`);
}

await main();
