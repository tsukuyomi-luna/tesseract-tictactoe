import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const destination = new URL("_site/", root);
await rm(destination, { recursive: true, force: true });
await mkdir(destination);
for (const name of ["index.html", "style.css", "LICENSE"]) {
	await cp(new URL(name, root), new URL(name, destination));
}
for (const layer of ["domain", "usecases", "ui"]) {
	const source = new URL(`src/${layer}/`, root);
	const target = new URL(`src/${layer}/`, destination);
	await mkdir(target, { recursive: true });
	for (const name of await readdir(source)) {
		if (name.endsWith(".js")) await cp(new URL(name, source), new URL(name, target));
	}
}
await cp(new URL("vendor/", root), new URL("vendor/", destination), {
	recursive: true,
	filter: (source) => !source.endsWith(".ts"),
});
console.log(`Static site: ${fileURLToPath(destination)}`);
