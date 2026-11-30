import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

export function startServer(root: URL, port: number) {
	const server = createServer((request, response) => {
		void (async () => {
			if (request.url === undefined) throw new Error("Request URL is missing.");
			const pathname = new URL(request.url, "http://localhost").pathname;
			const name = pathname === "/" ? "index.html" : pathname.slice(1);
			const allowed =
				/^(?:index\.html|style\.css|LICENSE|vendor\/peerjs\/(?:peerjs\.min\.js|LICENSE)|vendor\/three\/(?:three\.(?:module|core)\.js|LICENSE)|src\/(?:domain|usecases|ui)\/[a-z-]+\.js)$/u.test(
					name,
				);
			if (!allowed || (request.method !== "GET" && request.method !== "HEAD")) {
				response.writeHead(404).end();
				return;
			}
			const body = await readFile(new URL(name, root));
			const extension = name.split(".").at(-1);
			const type =
				extension === "html"
					? "text/html; charset=utf-8"
					: extension === "css"
						? "text/css; charset=utf-8"
						: extension === "js"
							? "text/javascript; charset=utf-8"
							: "text/plain; charset=utf-8";
			response.writeHead(200, { "Content-Type": type });
			response.end(request.method === "HEAD" ? undefined : body);
		})().catch((error: unknown) => {
			console.error(error);
			response.writeHead(500).end();
		});
	});
	return new Promise<typeof server>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => resolve(server));
	});
}

if (process.argv[1] === import.meta.filename) {
	await startServer(new URL("../", import.meta.url), 4173);
	console.log("http://127.0.0.1:4173");
}
