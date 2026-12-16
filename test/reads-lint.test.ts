/**
 * The lint rule that keeps a read from being written by hand (biome/reads.grit): it fires on a read whose value an
 * effect puts in state itself, whatever holds it, and never on `useRead`, a subscription, a timer or an owner's act.
 * And on a `useRead` whose caller draws what was read and never what failed.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

type Plugin = { path: string; includes: string[] };

/** The files of `code` (by path) the rule fires on, linted with the plugin as biome.json wires it. */
function found(code: Record<string, string>, says = "A read"): string[] {
	const { plugins } = JSON.parse(readFileSync(join(root, "biome.json"), "utf8")) as { plugins: (string | Plugin)[] };
	const plugin = plugins.find((each): each is Plugin => typeof each === "object" && each.path === "./biome/reads.grit");
	if (plugin === undefined) throw new Error("biome.json wires no reads.grit");
	const home = mkdtempSync(join(tmpdir(), "banda-reads-"));
	try {
		const config = {
			root: true,
			plugins: [{ ...plugin, path: join(root, plugin.path) }],
			linter: { rules: { recommended: false } },
		};
		writeFileSync(join(home, "biome.json"), JSON.stringify(config));
		for (const [path, text] of Object.entries(code)) {
			mkdirSync(dirname(join(home, path)), { recursive: true });
			writeFileSync(join(home, path), text);
		}
		const run = spawnSync(
			join(root, "node_modules/.bin/biome"),
			["lint", "--reporter=json", "--max-diagnostics=none", "."],
			{ cwd: home, encoding: "utf8" },
		);
		const { diagnostics } = JSON.parse(run.stdout) as {
			diagnostics: { message: string; location: { path: string | { file: string } } }[];
		};
		const at = diagnostics
			.filter((each) => JSON.stringify(each).includes(says))
			.map(({ location: { path } }) => (typeof path === "string" ? path : path.file));
		return [...new Set(at)].sort();
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}

const flagged = (body: string) => `useEffect(() => {
	let gone = false;
	${body}
	return () => {
		gone = true;
	};
}, [id]);`;

/** Each as a file of its own, so one run of the linter reads them all. */
const files = (samples: readonly string[], folder = "web/src/app") =>
	Object.fromEntries(samples.map((text, n) => [`${folder}/sample-${n}.tsx`, text]));

const BY_HAND = [
	// the shape #300 fixed one of: its failure says nothing
	flagged("void api('/x').then((next) => { if (!gone) setView(next); }, () => {});"),
	flagged("api('/x').then((next) => !gone && setView(next), () => !gone && setFailed(true));"),
	flagged("api('/x').then((page) => { if (!gone) dispatch({ type: 'read', page }); }, say);"),
	flagged("void (async () => { const next = await api('/x'); if (!gone) setView(next); })();"),
	flagged("const timer = setTimeout(() => { void api('/x').then((hits) => { if (!gone) setHits(hits); }); }, 200);"),
	// with no flag, and held by a controller
	"useEffect(() => { void api('/x').then(setView); }, []);",
	"useEffect(() => { void api('/x').then(keep, (error) => setError(String(error))); }, []);",
	"useLayoutEffect(() => { const c = new AbortController(); fetch('/x', c).then((r) => { setView(r); }); return () => c.abort(); }, []);",
];

const component = (body: string) => `function List() {
	const list = useRead("list", () => api("/list"));
	${body}
}`;

/** The shape that lost the words of a provider's model list that could not be read: what failed is never looked at. */
const UNSAID = [
	component(
		"const rows = list.state === 'read' ? list.value : undefined; return rows === undefined ? null : draw(rows);",
	),
	component(
		"if (list.state === 'reading') return <Spinner />; return list.state === 'read' ? draw(list.value) : null;",
	),
	component("return list.state !== 'read' ? <Spinner /> : draw(list.value);").replace(
		"function List()",
		"const List = () =>",
	),
	// the type said by hand
	component("return list.state === 'read' ? draw(list.value) : null;").replace("useRead(", "useRead<string[]>("),
	// Try again, with no word of what failed
	component("return list.state === 'read' ? draw(list.value) : <Again onClick={list.again} />;"),
	// another read's failure is not its own
	component(
		"const other = useRead('o', o); if (other.state === 'failed') return say(other.error); return list.state === 'read' ? draw(list.value) : null;",
	),
];

const SAID = [
	component(
		"if (list.state === 'failed') return say(list.error, list.again); return list.state === 'read' ? draw(list.value) : null;",
	),
	component(
		"if (list.state === 'reading') return null; return list.error === undefined ? draw(list.value) : say(list.error);",
	),
	component("return list.state !== 'failed' ? draw(list.state) : say(list.again);"),
	component("return list.state === 'failed' ? say(list.error) : draw(list.state);").replace(
		"useRead(",
		"useRead<string[]>(",
	),
	component(
		"switch (list.state) { case 'reading': return null; case 'failed': return say(list.error); case 'read': return draw(list.value); }",
	),
	// handed on whole, it is another's to say
	component("return listOf(list);"),
	"const tint = () => useQuietRead('x', () => api('/x')) ?? 'flat';",
];

const NOT_ONE = [
	"const view = useRead('x', () => api('/x'));",
	// a subscription, a timer, a stream held by a controller
	"useEffect(() => { const heard = () => setView(now()); bus.on('x', heard); return () => bus.off('x', heard); }, []);",
	"useEffect(() => { const timer = setInterval(() => { void look().then(setView); }, 1500); return () => clearInterval(timer); }, []);",
	"useEffect(() => { const stop = new AbortController(); void (async () => { await events(id, (e) => setBusy(e.busy), stop.signal); })(); return () => stop.abort(); }, [id]);",
	// a flag with nothing read, and a promise that sets no state
	"useEffect(() => { let on = true; const frame = () => { if (on) draw(); }; frame(); return () => { on = false; }; }, []);",
	"useEffect(() => { void listening.then((handle) => handle.remove()); }, []);",
	// what the owner asked for, outside any effect
	"const save = () => { void send().then(setSaved, setError); };",
];

describe("reads.grit", () => {
	it("fires on a read an effect puts in state itself", () => {
		const code = files(BY_HAND);
		expect(found(code, "A read written by hand")).toEqual(Object.keys(code).sort());
	});

	it("fires on a read whose failure its caller never looks at, and not on one that says it", () => {
		const code = files(UNSAID);
		expect(found({ ...code, ...files(SAID, "web/src/said") }, "never drawn")).toEqual(Object.keys(code).sort());
	});

	it("is quiet on useRead, its own file, what is no read, and outside the web app", () => {
		expect(
			found({
				...files(NOT_ONE),
				...files(BY_HAND, "desktop/src"),
				"web/src/lib/use-read.ts": BY_HAND[0] ?? "",
			}),
		).toEqual([]);
	});
});
