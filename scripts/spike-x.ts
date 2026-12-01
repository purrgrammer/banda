/**
 * Spike: sign in to X's hosted MCP server as banda's shipped client (PKCE, a loopback redirect on port 7788), then list
 * its tools and, given `--call name '{json}'`, call them. The token stays in this process; the tool list is written to
 * the path given as `--out`. Run it on a computer where no banda listens on 7788.
 */
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const MCP = "https://api.x.com/mcp";
const REDIRECT = "http://127.0.0.1:7788/oauth/callback";
const client = process.env.BANDA_X_CLIENT_ID ?? "";
if (client === "") throw new Error("set BANDA_X_CLIENT_ID to your X app's client id");
const scopes = (process.env.X_SCOPES ?? "tweet.read users.read offline.access").split(" ");
const arg = (name: string) => {
	const at = process.argv.indexOf(name);
	return at === -1 ? undefined : process.argv[at + 1];
};

const verifier = randomBytes(48).toString("base64url");
const state = randomBytes(24).toString("base64url");
const authorize = new URL("https://x.com/i/oauth2/authorize");
for (const [k, v] of Object.entries({
	response_type: "code",
	client_id: client,
	redirect_uri: REDIRECT,
	scope: scopes.join(" "),
	state,
	code_challenge: createHash("sha256").update(verifier).digest("base64url"),
	code_challenge_method: "S256",
	resource: MCP,
}))
	authorize.searchParams.set(k, v);
console.log(`open: ${authorize}`);

const code = await new Promise<string>((resolve, reject) => {
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", REDIRECT);
		if (url.pathname !== "/oauth/callback") return void res.writeHead(404).end();
		res.end("done: you can close this tab");
		server.close();
		if (url.searchParams.get("state") !== state) return reject(new Error("state mismatch"));
		const got = url.searchParams.get("code");
		got === null ? reject(new Error(`refused: ${url.searchParams.get("error")}`)) : resolve(got);
	}).listen(7788, "127.0.0.1");
});

const tokenAnswer = await fetch("https://api.x.com/2/oauth2/token", {
	method: "POST",
	headers: { "content-type": "application/x-www-form-urlencoded" },
	body: new URLSearchParams({
		grant_type: "authorization_code",
		code,
		redirect_uri: REDIRECT,
		code_verifier: verifier,
		client_id: client,
		resource: MCP,
	}),
});
const tokens = (await tokenAnswer.json()) as Record<string, unknown>;
if (typeof tokens.access_token !== "string")
	throw new Error(`token refused: ${tokenAnswer.status} ${JSON.stringify(tokens.error ?? "")}`);
console.log(
	`granted: ${tokens.scope} expires_in=${tokens.expires_in} refresh=${typeof tokens.refresh_token === "string"}`,
);

let session: string | undefined;
let id = 0;
async function rpc(method: string, params: unknown) {
	const response = await fetch(MCP, {
		method: "POST",
		headers: {
			authorization: `Bearer ${tokens.access_token}`,
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"mcp-protocol-version": "2025-06-18",
			...(session === undefined ? {} : { "mcp-session-id": session }),
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
	});
	session = response.headers.get("mcp-session-id") ?? session;
	const text = await response.text();
	const data = text.startsWith("{")
		? text
		: (text
				.split("\n")
				.find((line) => line.startsWith("data: "))
				?.slice(6) ?? text);
	return { status: response.status, body: JSON.parse(data) as Record<string, unknown> };
}

const init = await rpc("initialize", {
	protocolVersion: "2025-06-18",
	capabilities: {},
	clientInfo: { name: "banda-spike", version: "0" },
});
console.log("initialize:", init.status, JSON.stringify(init.body).slice(0, 600));
const listed = await rpc("tools/list", {});
const tools = ((listed.body.result as { tools?: unknown[] } | undefined)?.tools ?? []) as { name: string }[];
console.log(`tools: ${tools.length}`, tools.map((t) => t.name).join(", "));
const out = arg("--out");
if (out !== undefined) writeFileSync(out, JSON.stringify(listed.body, null, 2));
for (let at = process.argv.indexOf("--call"); at !== -1; at = process.argv.indexOf("--call", at + 1)) {
	const name = process.argv[at + 1] ?? "";
	const called = await rpc("tools/call", { name, arguments: JSON.parse(process.argv[at + 2] ?? "{}") });
	console.log(`call ${name}:`, called.status, JSON.stringify(called.body).slice(0, 3000));
}
