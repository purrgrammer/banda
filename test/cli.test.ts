import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { API } from "../src/server/api.ts";
import { tempHome } from "./helpers.ts";

const run = promisify(execFile);

describe("cli", () => {
	it("prints its version and usage", async () => {
		const { stdout } = await run(process.execPath, ["src/cli/index.ts", "--help"]);
		expect(stdout).toMatch(/^banda \d+\.\d+\.\d+/);
		expect(stdout).toContain("banda say");
		expect(stdout).toContain("banda approve <id>");
	});

	it("says there is no daemon when none runs", async () => {
		const failed = await run(process.execPath, ["src/cli/index.ts", "status", "--home", "/nonexistent/banda"]).catch(
			(e) => e,
		);
		expect(failed.code).toBe(1);
		expect(failed.stderr).toContain("no banda daemon runs on /nonexistent/banda");
	});

	it("says the API it speaks on every request, a call and a stream alike: it is no older app", async () => {
		const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
		const server = createServer((req, res) => {
			seen.push({ path: req.url ?? "", headers: req.headers });
			if (req.url === "/api/status")
				return void res
					.writeHead(200, { "content-type": "application/json" })
					.end(JSON.stringify({ chats: [], waits: [], parked: [] }));
			res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "not now" }));
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		try {
			const home = await tempHome();
			const { port } = server.address() as AddressInfo;
			await writeFile(join(home, "daemon.json"), JSON.stringify({ pid: process.pid, port, token: "t" }));
			await run(process.execPath, ["src/cli/index.ts", "status", "--home", home]);
			await run(process.execPath, ["src/cli/index.ts", "say", "hi", "--home", home]).catch(() => undefined);
			expect(seen.map((each) => each.path)).toEqual(["/api/status", "/api/say"]);
			for (const { headers } of seen) {
				expect(headers["x-banda-api"]).toBe(String(API));
				expect(headers.authorization).toBe("Bearer t");
			}
		} finally {
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
