/**
 * Artifacts in the app (DESIGN.md "The app"): a published version as its card after the message, named by the
 * Library and never by the model's words alone; the owner's version as their own card; a table from its CSV; a page's
 * document, its policy first, so inline interactions can run without loading outside code or reaching banda.
 */
import { readFileSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import type { ArtifactView, Item } from "../src/server/api.ts";
import { APP_POLICY, FRAME_POLICY, INERT_POLICY, SERVED_POLICY } from "../src/server/policy.ts";
import {
	elementHandlers,
	PAGE_POLICY,
	pageDocument,
	pageNotice,
	pagePath,
	parseCsv,
} from "../web/src/lib/artifacts.ts";
import { view } from "../web/src/lib/chat.ts";
import { pageScripts } from "../web/src/lib/page-scripts.ts";

const library: ArtifactView[] = [
	{
		id: "a1",
		title: "Lisbon trip plan",
		path: "/workspace/plan.md",
		mimeType: "text/markdown",
		kind: "markdown",
		versions: [
			{ n: 1, sha: "1".repeat(64), size: 1, at: 1, by: "companion", chat: 3, call: "c1" },
			{
				n: 2,
				sha: "2".repeat(64),
				size: 1,
				at: 2,
				by: "owner",
				said: "Edited “Lisbon trip plan” (v2)",
				box: "written",
			},
		],
		published: { "3:c1": 1, "4:c1": 1 },
		chat: 3,
		at: 2,
	},
];

const items: Item[] = [
	{ id: 1, role: "user", text: "plan the trip", at: 1 },
	{
		id: 2,
		role: "assistant",
		text: "",
		at: 1,
		calls: [
			{ id: "m1", name: "message_user", args: { text: "Here it is." } },
			{ id: "c1", name: "publish", args: { path: "plan.md", title: "Trip" } },
		],
	},
	{
		id: 3,
		role: "tool",
		call: "c1",
		name: "publish",
		text: "Published as version 1; its id is a1.",
		error: false,
		at: 1,
	},
	{ id: 4, role: "user", text: "Edited “Lisbon trip plan” (v2)", at: 2, artifact: { id: "a1", n: 2 } },
];

const live = { busy: false, running: [], thinking: false };

describe("artifacts in the app", () => {
	it("a published version is its card after the message, named by the Library; the owner's version is theirs", () => {
		const segments = view(items, [], live, { artifacts: { chat: 3, library } });
		// the owner's words are the tasks area's own kind once it has passed
		expect(segments.map((segment) => segment.kind)).toEqual(["owner-message", "companion", "artifact", "artifact"]);
		expect(segments[2]).toMatchObject({
			by: "companion",
			id: "a1",
			n: 1,
			title: "Lisbon trip plan",
			artifactKind: "markdown",
		});
		expect(segments[3]).toMatchObject({ by: "owner", id: "a1", n: 2, title: "Lisbon trip plan" });
		// another chat's call of the same id is not this one's: its card names what the call said, and opens nothing
		const elsewhere = view(items, [], live, { artifacts: { chat: 5, library } });
		expect(elsewhere[2]).toMatchObject({ title: "Trip" });
		expect(elsewhere[2]).not.toHaveProperty("id");
		expect(view(items, [], live)[2]).not.toHaveProperty("id");
	});

	it("a message showing an artifact again draws its card at the version its receipt names, and none once removed", () => {
		const again: Item[] = [
			{ id: 1, role: "user", text: "the plan again?", at: 1 },
			{
				id: 2,
				role: "assistant",
				text: "",
				at: 1,
				calls: [{ id: "s1", name: "message_user", args: { text: "Here it is.", artifacts: ["a1"] } }],
			},
			{
				id: 3,
				role: "tool",
				call: "s1",
				name: "message_user",
				text: "Sent.",
				error: false,
				at: 1,
				receipt: { kind: "artifacts", artifacts: [{ id: "a1", n: 1 }] },
			},
		];
		const segments = view(again, [], live, { artifacts: { chat: 3, library } });
		expect(segments.map((segment) => segment.kind)).toEqual(["owner-message", "companion", "artifact"]);
		// the version it showed, though the Library's newest is 2
		expect(segments[2]).toMatchObject({ by: "companion", id: "a1", n: 1, title: "Lisbon trip plan", shown: true });
		const removed = view(again, [], live, { artifacts: { chat: 3, library: [] } })[2];
		expect(removed).toMatchObject({ kind: "artifact", removed: true });
		expect(removed).not.toHaveProperty("id");
		// not sent: no card
		const refused = again.map((item) => (item.role === "tool" ? { ...item, error: true } : item));
		expect(view(refused, [], live, { artifacts: { chat: 3, library } }).map((segment) => segment.kind)).not.toContain(
			"artifact",
		);
	});

	it("a message showing what its own run just published, at that very version, draws no second card", () => {
		const plans: ArtifactView[] = [
			{
				...library[0]!,
				versions: [
					{ n: 1, sha: "1".repeat(64), size: 1, at: 1, by: "companion", chat: 3, call: "p1" },
					{ n: 2, sha: "2".repeat(64), size: 1, at: 2, by: "companion", chat: 3, call: "p2" },
				],
				published: { "3:p1": 1, "3:p2": 2 },
			},
			{ ...library[0]!, id: "b2", title: "Budget", path: "/workspace/budget.md", versions: [], published: {} },
		];
		const publish = (id: number, call: string): Item[] => [
			{ id, role: "assistant", text: "", at: id, calls: [{ id: call, name: "publish", args: { path: "plan.md" } }] },
			{ id: id + 1, role: "tool", call, name: "publish", text: "Published.", error: false, at: id },
		];
		const show = (id: number, call: string, shown: { id: string; n: number }[]): Item[] => [
			{
				id,
				role: "assistant",
				text: "",
				at: id,
				calls: [{ id: call, name: "message_user", args: { text: "Here.", artifacts: shown.map((one) => one.id) } }],
			},
			{
				id: id + 1,
				role: "tool",
				call,
				name: "message_user",
				text: "Sent.",
				error: false,
				at: id,
				receipt: { kind: "artifacts", artifacts: shown },
			},
		];
		const cards = (items: Item[]) =>
			view(items, [], live, { artifacts: { chat: 3, library: plans } }).flatMap((segment) =>
				segment.kind === "artifact" ? [`${segment.id}:${segment.n}${segment.shown === true ? " again" : ""}`] : [],
			);
		const asked = (id: number): Item => ({ id, role: "user", text: "and?", at: id });
		// published then shown in one run: the publish's card alone; another artifact it shows beside it stays
		expect(cards([asked(1), ...publish(2, "p1"), ...show(4, "s1", [{ id: "a1", n: 1 }])])).toEqual(["a1:1"]);
		expect(
			cards([
				asked(1),
				...publish(2, "p1"),
				...show(4, "s1", [
					{ id: "a1", n: 1 },
					{ id: "b2", n: 1 },
				]),
			]),
		).toEqual(["a1:1", "b2:1 again"]);
		// a newer version published since in the run: the newest card is the one it shows
		expect(cards([asked(1), ...publish(2, "p1"), ...publish(4, "p2"), ...show(6, "s1", [{ id: "a1", n: 2 }])])).toEqual(
			["a1:1", "a1:2"],
		);
		// the same version shown after the owner wrote again, or by a routine's later run: shown on purpose
		expect(cards([asked(1), ...publish(2, "p1"), asked(4), ...show(5, "s1", [{ id: "a1", n: 1 }])])).toEqual([
			"a1:1",
			"a1:1 again",
		]);
		const wake: Item = { id: 4, role: "wake", routine: "daily", text: "Daily", at: 4 };
		expect(cards([asked(1), ...publish(2, "p1"), wake, ...show(5, "s1", [{ id: "a1", n: 1 }])])).toEqual([
			"a1:1",
			"a1:1 again",
		]);
		const told: Item = { id: 4, role: "agentMessage", from: "writer", text: "Look at it again", at: 4 };
		expect(cards([asked(1), ...publish(2, "p1"), told, ...show(5, "s1", [{ id: "a1", n: 1 }])])).toEqual([
			"a1:1",
			"a1:1 again",
		]);
		// the owner's words answering its question are that call's result, drawn on their side: the run goes on
		const answered: Item[] = [
			{
				id: 4,
				role: "assistant",
				text: "",
				at: 4,
				calls: [{ id: "q1", name: "ask_user", args: { question: "Good?" } }],
			},
			{
				id: 5,
				role: "wait",
				call: "q1",
				ask: { type: "question", question: "Good?" },
				outcome: "answered",
				answer: "yes",
				message: "m1",
				at: 5,
			},
			{ id: 6, role: "tool", call: "q1", name: "ask_user", text: "yes", error: false, at: 6 },
		];
		expect(cards([asked(1), ...publish(2, "p1"), ...answered, ...show(7, "s1", [{ id: "a1", n: 1 }])])).toEqual([
			"a1:1",
		]);
		// an older version than the run published: not the card it drew
		expect(cards([asked(1), ...publish(2, "p2"), ...show(4, "s1", [{ id: "a1", n: 1 }])])).toEqual([
			"a1:2",
			"a1:1 again",
		]);
		// shown before the publish that drew it: both, in their order
		expect(cards([asked(1), ...show(2, "s1", [{ id: "a1", n: 1 }]), ...publish(4, "p1")])).toEqual([
			"a1:1 again",
			"a1:1",
		]);
	});

	it("the owner's card is matched to its version by the entry's {id, n}, never by its words", () => {
		const second: ArtifactView = {
			...library[0]!,
			id: "b2",
			path: "/workspace/work/plan.md",
			published: {},
		};
		const twice: Item[] = [
			{ id: 4, role: "user", text: "Edited “Lisbon trip plan” (v2)", at: 2, artifact: { id: "a1", n: 2 } },
			{ id: 5, role: "user", text: "Edited “Lisbon trip plan” (v2)", at: 3, artifact: { id: "b2", n: 2 } },
			// the owner typing the same words is their message, not a card
			{ id: 6, role: "user", text: "Edited “Lisbon trip plan” (v2)", at: 4 },
		];
		const segments = view(twice, [], live, { artifacts: { chat: 3, library: [library[0]!, second] } });
		expect(segments.map((segment) => (segment.kind === "artifact" ? segment.id : segment.kind))).toEqual([
			"a1",
			"b2",
			"owner-message",
		]);
	});

	it("a card whose artifact was removed from the Library says so; one still publishing waits", () => {
		const removed = view(items, [], live, { artifacts: { chat: 3, library: [] } });
		expect(removed[2]).toMatchObject({ kind: "artifact", by: "companion", removed: true });
		expect(removed[2]).not.toHaveProperty("id");
		expect(removed[3]).toMatchObject({ kind: "artifact", by: "owner", removed: true });
		expect(removed[3]).not.toHaveProperty("id");
		// its call has not ended: publishing, not removed
		const publishing = view(
			items.filter((item) => item.role !== "tool"),
			[],
			live,
			{ artifacts: { chat: 3, library: [] } },
		);
		expect(publishing.find((segment) => segment.kind === "artifact")).not.toHaveProperty("removed");
	});

	it("a refused publish is a refused card", () => {
		const refused = items.map(
			(item): Item =>
				item.role === "tool" ? { ...item, error: true, text: "Not sent: plan.md: it is a link or not a file." } : item,
		);
		expect(view(refused, [], live).find((segment) => segment.kind === "artifact")).toMatchObject({ failed: true });
	});

	it("the app frames its own origin alone, from the daemon and the dev server alike", async () => {
		expect(FRAME_POLICY).toBe("frame-src 'self'");
		// the daemon's whole policy is in web.test.ts; the dev server sends the frame's part of it
		const { default: config } = await import("../web/vite.config.ts");
		expect(config.server?.headers?.["content-security-policy"]).toBe(FRAME_POLICY);
	});

	it("the built app carries its own policy, so the phone's shell, which sends no header, holds to it too", async () => {
		const { policyMeta } = await import("../web/vite.config.ts");
		const transform = policyMeta().transformIndexHtml as (html: string) => string;
		const html = transform('<head>\n<meta charset="utf-8" />\n<script src="/a.js"></script>');
		const meta = `<meta http-equiv="Content-Security-Policy" content="${APP_POLICY}" />`;
		expect(html.indexOf(meta)).toBeGreaterThan(html.indexOf("charset"));
		expect(html.indexOf(meta)).toBeLessThan(html.indexOf("<script"));
		expect(APP_POLICY).toContain(FRAME_POLICY);
		expect(SERVED_POLICY).toBe(`${APP_POLICY}; frame-ancestors 'none'`);
		expect(() => transform("<head></head>")).toThrow();
	});

	it("the built worker and the phone's shell answer a frame with the same headers, from one place", async () => {
		const { FRAMES, stampWorker } = await import("../web/vite.config.ts");
		expect(FRAMES.page["content-security-policy"]).toBe(`sandbox allow-scripts; ${PAGE_POLICY}`);
		expect(FRAMES.inert["content-security-policy"]).toBe(INERT_POLICY);
		const out = await mkdtemp(join(tmpdir(), "banda-frames-"));
		try {
			await copyFile(new URL("../web/public/sw.js", import.meta.url), join(out, "sw.js"));
			const stamp = stampWorker() as unknown as {
				configResolved(config: unknown): void;
				generateBundle(options: unknown, bundle: object): void;
				closeBundle(): Promise<void>;
			};
			stamp.configResolved({ root: out, build: { outDir: out } });
			stamp.generateBundle({}, { "assets/a.js": {} });
			await stamp.closeBundle();
			// the phone's shell reads this file (mobile/android/app/src/main/java/app/banda/Pages.kt)
			expect(JSON.parse(await readFile(join(out, "frames.json"), "utf8"))).toEqual(FRAMES);
			const listeners = new Map<string, (event: unknown) => void>();
			runInNewContext(await readFile(join(out, "sw.js"), "utf8"), {
				self: {
					location: { origin: "https://app" },
					addEventListener: (type: string, fn: never) => listeners.set(type, fn),
				},
				caches: {
					open: async () => ({ match: async (url: string) => (url.endsWith("/1") ? new Response("page") : undefined) }),
				},
				Response,
				URL,
			});
			const frame = async (path: string) => {
				let answered: Promise<Response> | undefined;
				const request = { url: `https://app${path}`, mode: "navigate", destination: "iframe", method: "GET" };
				listeners.get("fetch")?.({ request, respondWith: (response: Promise<Response>) => (answered = response) });
				const response = await (answered as Promise<Response>);
				return { status: response.status, headers: Object.fromEntries(response.headers.entries()) };
			};
			expect(await frame("/page/a/1")).toEqual({ status: 200, headers: FRAMES.page });
			expect(await frame("/page/a/2")).toEqual({ status: 404, headers: FRAMES.inert });
			expect(await frame("/")).toEqual({ status: 404, headers: FRAMES.inert });
		} finally {
			await rm(out, { recursive: true, force: true });
		}
	});

	it("a CSV parses with quotes, doubled quotes and both line ends", () => {
		expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([
			["a", "b, c", 'd "e"'],
			["1", "2", "3"],
		]);
		expect(parseCsv("x\ny")).toEqual([["x"], ["y"]]);
		expect(parseCsv("")).toEqual([]);
	});

	it("a page's policy and its guard come before anything of its own: inline interactions run, no outside code loads", () => {
		const page = pageDocument(
			'<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src *"><script>1</script>',
		);
		expect(page.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">`)).toBe(
			true,
		);
		expect(page.match(/<!doctype/gi)).toHaveLength(1);
		// the guard is there, right after the policy and before anything of the page's: a document that is not sandboxed
		// after all shows and runs none of it
		const guard = `<script>if (self.origin !== "null") document.write("<plaintext hidden>");</script>`;
		expect(page).toBe(
			`<!doctype html><meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">${guard}<meta http-equiv="Content-Security-Policy" content="default-src *"><script>1</script>`,
		);
		expect(PAGE_POLICY).toMatch(/default-src 'none'/);
		expect(PAGE_POLICY).toMatch(/script-src 'unsafe-inline'/);
		expect(PAGE_POLICY).not.toMatch(/'unsafe-eval'|'self'|http:/);
		expect(PAGE_POLICY).toMatch(/img-src data: https:;/);
		const preview = readFileSync(new URL("../web/src/components/ai-elements/web-preview.tsx", import.meta.url), "utf8");
		expect(preview).toContain('sandbox: "allow-scripts"');
		expect(preview).not.toContain("allow-same-origin");
	});

	it("a version's page has a path of its own under /page/", () => {
		expect(pagePath("a1b2", 3)).toBe("/page/a1b2/3");
		expect(pagePath("../x", 1)).toBe("/page/..%2Fx/1");
	});
});

describe("whether a page needs scripts", () => {
	const HTML = "http://www.w3.org/1999/xhtml";
	const SVG = "http://www.w3.org/2000/svg";
	const MATHML = "http://www.w3.org/1998/Math/MathML";
	// a browser's elements, cut down to the handlers each takes
	const document = {
		createElementNS: (namespace: string, name: string) => {
			// as a browser refuses a qualified name with no local name, or the xmlns prefix outside its namespace
			if (name.endsWith(":") || name.startsWith("xmlns:")) throw new DOMException(name, "InvalidCharacterError");
			return Object.fromEntries(
				[
					"id",
					...(namespace === HTML ? ["onclick", "onmouseover"] : ["onclick"]),
					...(namespace === HTML && name === "body" ? ["onafterprint"] : []),
					...(namespace === SVG && name === "animate" ? ["onbegin"] : []),
				].map((key) => [key, null]),
			);
		},
	};
	const read = (page: string) => {
		const { elements, scripts } = pageScripts(page);
		return scripts(elementHandlers(document, elements));
	};
	const needs = (page: string) => read(page).needs;

	it("a page with no script needs none, whatever it shows", () => {
		for (const page of ["<p>Hello</p>", "", `<a href="https://example.com/javascript:">x</a>`])
			expect(needs(page), page).toBe("none");
	});

	it("a script, a handler or a javascript: URL the browser follows is a script, wherever it is", () => {
		const scripted = [
			"<script>draw()</script><p>Chart</p>",
			`<button onclick="go()">Go</button>`,
			`<p ONMOUSEOVER="go()">Go</p>`,
			`<body onafterprint="go()">Go</body>`,
			`<a href=" \u0001JaVaScRiPt:go()">Go</a>`,
			`<a href="java\tscript:go()">Go</a>`,
			`<map><area href="javascript:go()"></map><p>Go</p>`,
			`<p>Go</p><iframe src="javascript:go()"></iframe>`,
			`<svg><a xlink:href="javascript:go()"><text>Go</text></a></svg>`,
			`<svg><a href="javascript:go()"><text>Go</text></a></svg>`,
			`<svg onclick="go()"></svg>`,
			`<math onclick="go()"><mi>x</mi></math>`,
			`<svg><animate attributeName="x" dur="1s" onbegin="go()"/></svg><p>Go</p>`,
			// an element the parser makes and the browser's document refuses to: any attribute beginning "on" may run
			`<a: onclick="go()">Go</a:>`,
			`<svg><xmlns:a onbegin="go()"/></svg><p>Go</p>`,
			// an SVG animation that sets a link to one
			`<svg><a><set attributeName="href" to="javascript:go()"/><text>Go</text></a></svg>`,
			`<svg><a><animate attributeName="xlink:href" values="#a;javascript:go()"/><text>Go</text></a></svg>`,
			`<svg><a><animate attributeName="href" from="javascript:go()" to="#a"/><text>Go</text></a></svg>`,
			`<svg><a><animate attributeName="href" by="javascript:go()"/><text>Go</text></a></svg>`,
			// a template the parser makes its parent's shadow root shows and runs as the page does
			`<div><template shadowrootmode="open"><p onclick="go()">Go</p></template></div>`,
			`<div><template shadowrootmode="CLOSED"><script>go()</script><p>Go</p></template></div>`,
		];
		for (const page of scripted) expect(needs(page), page).toBe("parts");
	});

	it("an attribute is a script only where the browser reads it as one", () => {
		const unscripted = [
			`<p title="javascript: the good parts">Book</p>`,
			`<meta name="description" content="JavaScript: The Definitive Guide"><p>Book</p>`,
			// a name that begins like a handler's and is none of the element's
			`<p once onfoo="go()" onafterprint="go()">Book</p>`,
			// a form's javascript: URL never runs (the page's form-action 'none'), nor a link on what is no link
			`<form action="javascript:go()"><button formaction="javascript:go()">Book</button></form>`,
			`<math><mtext href="javascript:go()">Book</mtext></math>`,
			`<p href="javascript:go()" src="javascript:go()">Book</p><img src="javascript:go()">`,
			`<svg><a><set attributeName="fill" to="javascript:go()"/><text>Book</text></a></svg>`,
			// what is inside noscript is text once scripts are on, and a template's content runs nothing
			`<p>Book</p><noscript><p onclick="go()">Turn on scripts</p></noscript>`,
			`<p>Book</p><template><script>go()</script><p onclick="go()"></p></template>`,
			`<div><template shadowrootmode="none"><script>go()</script></template><p>Book</p></div>`,
			// one value of an animation's values is a URL, not the list
			`<svg><a><animate attributeName="href" to="#a;javascript:go()"/><text>Book</text></a></svg>`,
		];
		for (const page of unscripted) expect(needs(page), page).toBe("none");
	});

	it("a frame the page makes of its own text is read too, and shows where the page shows", () => {
		expect(read(`<h1>Chart</h1><iframe srcdoc="<script>draw()</script>"></iframe>`)).toEqual({
			needs: "parts",
			outside: false,
		});
		expect(read(`<iframe srcdoc="<p>Chart</p><script>draw()</script>"></iframe>`)).toEqual({
			needs: "parts",
			outside: false,
		});
		expect(read(`<iframe srcdoc="<p>Chart</p>"></iframe>`)).toEqual({ needs: "none", outside: false });
	});

	it("a script from outside the page is one, and is said to be: a page never loads it", () => {
		const outside = (scripts: string) => read(`<p>Chart</p>${scripts}`);
		expect(outside(`<script src="https://cdn.example/chart.js"></script>`)).toEqual({ needs: "parts", outside: true });
		expect(outside(`<script src="data:text/javascript,1">ignored</script>`)).toEqual({ needs: "parts", outside: true });
		expect(outside(`<script src="https://cdn.example/chart.js"></script><script>draw()</script>`)).toEqual({
			needs: "parts",
			outside: true,
		});
		// an SVG's script names its file as a link does; an HTML one does not
		expect(outside(`<svg><script href="chart.js"></script></svg>`)).toEqual({ needs: "parts", outside: true });
		expect(outside(`<script href="chart.js">draw()</script>`)).toEqual({ needs: "parts", outside: false });
		// a module may import what is outside, which only running it tells
		expect(outside(`<script type="module">import "https://cdn.example/chart.js";</script>`)).toEqual({
			needs: "parts",
			outside: true,
		});
		// what a browser does not run is not outside code either
		expect(outside(`<script type="application/json" src="data.json"></script>`)).toEqual({
			needs: "none",
			outside: false,
		});
	});

	it("a page's text is read as the frame parses it, with scripts on", () => {
		// what noscript holds in the head is its text, not a paragraph the body shows
		expect(needs("<head><script>draw()</script><noscript><p>Turn on scripts</p></noscript></head>")).toBe("all");
	});

	it("an element's handlers are what the browser's own element of its name takes", () => {
		// the elements the page has that may have handlers, each by its namespace and name
		const { elements } = pageScripts(
			`<body onload="go()"><p onclick="go()" title="x">Go</p><b>Go</b><svg><animate onbegin="go()"/></svg><math onclick="go()"></math></body>`,
		);
		expect([...elements].sort()).toEqual([`${MATHML} math`, `${HTML} body`, `${HTML} p`, `${SVG} animate`]);
		const table = elementHandlers(document, elements);
		expect(table[`${HTML} body`]).toEqual(["onclick", "onmouseover", "onafterprint"]);
		expect(table[`${SVG} animate`]).toEqual(["onclick", "onbegin"]);
		expect(table[`${MATHML} math`]).toEqual(["onclick"]);
		expect(table[`${HTML} b`]).toBeUndefined();
	});

	it("an element the browser's document refuses to make may take any handler, and reading it throws nothing", () => {
		const { elements, scripts } = pageScripts(`<p>Go</p><a: onfoo="go()">Go</a:><svg><xmlns:a once/></svg>`);
		expect([...elements].sort()).toEqual([`${HTML} a:`, `${SVG} xmlns:a`]);
		const table = elementHandlers(document, elements);
		expect(table).toEqual({ [`${HTML} a:`]: "any", [`${SVG} xmlns:a`]: "any" });
		expect(scripts(table).needs).toBe("parts");
		// "once" is an attribute beginning "on", as a handler's name does: no element's handler is safe to rule out
		expect(scripts({ [`${HTML} a:`]: [], [`${SVG} xmlns:a`]: "any" }).needs).toBe("parts");
		expect(scripts({ [`${HTML} a:`]: [], [`${SVG} xmlns:a`]: [] }).needs).toBe("none");
	});

	it("the notice says Reload banda exactly when a reload would run the scripts", () => {
		const own = { needs: "all", outside: false } as const;
		expect(pageNotice(own, true)).toBe("This page uses scripts. Reload banda to run them.");
		expect(pageNotice(own, false)).toBe("This page uses scripts, which banda can't run here.");
		expect(pageNotice({ needs: "parts", outside: false }, true)).toBe(
			"Parts of this page need scripts. Reload banda to run them.",
		);
		expect(pageNotice({ needs: "parts", outside: false }, false)).toBe(
			"Parts of this page need scripts, which banda can't run here.",
		);
		// outside code never loads, so no reload runs it: alone, or beside scripts of the page's own
		expect(pageNotice({ needs: "all", outside: true }, true)).toBe(
			"This page uses scripts, which banda can't run here.",
		);
		expect(pageNotice({ needs: "parts", outside: true }, true)).toBe(
			"Parts of this page need scripts, which banda can't run here.",
		);
		for (const reload of [true, false]) expect(pageNotice({ needs: "none", outside: false }, reload)).toBeUndefined();
	});

	it("a script is one a browser runs: by its type, its language when it has none, and never a nomodule one", () => {
		const typed = (attributes: Record<string, string>) =>
			needs(
				`<p>Recipe</p><script ${Object.entries(attributes)
					.map(([key, value]) => `${key}="${value}"`)
					.join(" ")}>{}</script>`,
			);
		const run: Record<string, string>[] = [
			{},
			{ type: "" },
			{ type: " Text/JavaScript\n" },
			{ TYPE: "application/ecmascript" },
			{ type: "module" },
			{ type: "MODULE", nomodule: "" },
			{ language: "" },
			{ language: "JavaScript1.5" },
			{ type: "text/javascript", language: "vbscript" },
		];
		for (const one of run) expect(typed(one), JSON.stringify(one)).toBe("parts");
		const data: Record<string, string>[] = [
			{ type: "application/ld+json" },
			{ type: "application/json" },
			{ type: "importmap" },
			{ type: "speculationrules" },
			{ type: "text/template" },
			{ type: "text/javascript; charset=utf-8" },
			{ type: " " },
			{ type: "text/plain", language: "javascript" },
			{ language: "vbscript" },
			{ nomodule: "" },
		];
		for (const one of data) expect(typed(one), JSON.stringify(one)).toBe("none");
		// what a browser does not run does not show either
		expect(needs(`<script type="application/ld+json">{}</script><p onclick="x()"></p>`)).toBe("all");
	});

	it("a page that shows nothing once its scripts are gone needs them all", () => {
		expect(needs(`<div id="chart"></div><script>draw('a long text')</script>`)).toBe("all");
		// its title, its styles and what shows only without scripts are not what it shows
		expect(
			needs(
				`<title>Chart</title><style>p{}</style><noscript>Turn on scripts</noscript><canvas onclick="x()"></canvas>  \n `,
			),
		).toBe("all");
		expect(needs(`<p onclick="x()"></p><noscript>Turn on scripts</noscript>`)).toBe("all");
		// a shadow root the parser makes of a template shows as the page does; a plain template's content does not
		expect(needs(`<div><template shadowrootmode="open"><p>Chart</p></template></div><script>draw()</script>`)).toBe(
			"parts",
		);
		expect(needs(`<template><p>Chart</p></template><script>draw()</script>`)).toBe("all");
		// an image, a drawing or a video shows without them
		for (const shown of ["<img>", "<svg></svg>", "<video></video>"])
			expect(needs(`${shown}<script></script>`), shown).toBe("parts");
	});
});
