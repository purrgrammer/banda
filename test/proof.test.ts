/**
 * The proof artifact (scripts/dev/proof-artifact.ts): only what `npm run try` took goes out, within a size it sends;
 * there is one proof a pull request, tied to the head it read; and what is said of a run is what the pull request then
 * holds. GitHub is a list of artifacts here, with what gh's pr-artifact extension was seen to do.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import fc from "fast-check";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { Stop } from "../scripts/dev/command.ts";
import {
	attachments,
	frameFile,
	type Gh,
	Manifest,
	MOST_BYTES,
	proofWords,
	publishProof,
	shaOf,
} from "../scripts/dev/proof-artifact.ts";
import { tempHome } from "./helpers.ts";
import { pbtRuns } from "./pbt.ts";

const HEAD = "a".repeat(40);

/** A folder as `npm run try` leaves it. */
async function taken(sides: readonly ("before" | "after")[] = ["after"]) {
	const folder = await tempHome();
	const files: Record<string, string> = {};
	for (const side of sides) {
		await mkdir(join(folder, side));
		for (const width of ["desktop", "phone"])
			for (const scheme of ["light", "dark"]) {
				const file = `${side}/chat-${width}-${scheme}.png`;
				await writeFile(join(folder, file), `${side} ${width} ${scheme}`);
				files[file] = shaOf(await readFile(join(folder, file)));
			}
	}
	const manifest: Manifest = {
		scene: "chat",
		commit: HEAD,
		dirty: false,
		...(sides.includes("before") ? { base: "b".repeat(40) } : {}),
		files,
	};
	await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
	const words = proofWords(manifest, { about: "A chat.", facts: { after: { desktop: { open: 1 } } } });
	await writeFile(join(folder, "proof.md"), words);
	return { folder, manifest, words };
}

/**
 * GitHub and `gh` with its pr-artifact extension, as measured: a name publishes again in place, as a new version tied to
 * the commit given; `uploads` of the files go up before the rest fail; `heads` are what the pull request's head reads
 * as, one read after another, the last staying.
 */
function github({ extension = true, refuse = "", uploads = Number.POSITIVE_INFINITY, heads = [HEAD] } = {}) {
	const artifacts: { number: number; name: string; commitOid: string; body: string; url: string }[] = [];
	const state = { uploads, sent: [] as (readonly string[])[], heads: [...heads] };
	const gh: Gh = async (args, cwd = "") => {
		const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
		const [first, second] = args;
		const value = (flag: string) => args[args.indexOf(flag) + 1] ?? "";
		if (first === "pr-artifact" && args.includes("--help"))
			return extension
				? ok("--commit OID   Associate with a full commit OID")
				: { code: 1, stdout: "", stderr: 'unknown command "pr-artifact"' };
		if (first === "repo") return ok("o/r\n");
		if (first === "pr" && second === "view") {
			const head = state.heads.length > 1 ? state.heads.shift() : state.heads[0];
			return ok(JSON.stringify({ headRefOid: head, state: "OPEN" }));
		}
		if (refuse !== "") return { code: 1, stdout: "", stderr: refuse };
		if (second === "list") return ok(JSON.stringify(artifacts.filter((each) => each.commitOid === value("--commit"))));
		state.sent.push(args);
		let body = await readFile(join(cwd, value("--body-file")), "utf8");
		const files = args.flatMap((arg, n) => (args[n - 1] === "--attach" ? [arg] : []));
		const up = files.slice(0, state.uploads);
		if (up.length < files.length) return { code: 1, stdout: "", stderr: "upload failed: too slow" };
		for (const file of up)
			body = body.replaceAll(`(${file})`, `(https://github.com/user-attachments/assets/${shaOf(Buffer.from(file))})`);
		const name = value("--name");
		const found = artifacts.find((each) => each.name === name);
		const number = found?.number ?? artifacts.length + 1;
		const artifact = {
			number,
			name,
			commitOid: value("--commit"),
			body,
			url: `https://github.com/o/r/pull/7/artifacts/${number}`,
		};
		if (found === undefined) artifacts.push(artifact);
		else Object.assign(found, artifact);
		return ok(`created 1 ${name}`);
	};
	return { gh, artifacts, state };
}

describe("what goes out", () => {
	it("is the images proof.md shows, each as it was taken", async () => {
		const { folder, manifest, words } = await taken(["before", "after"]);
		expect(words).toContain("- after, desktop: open `1`");
		const named = await attachments(folder, words, manifest);
		expect(named.map((name) => name.slice(2)).sort()).toEqual(Object.keys(manifest.files).sort());
	});

	it("says what the page logged as an error, on one line, and nothing when it logged none", async () => {
		const { folder, manifest, words } = await taken();
		expect(words).not.toContain("logged errors");
		const errors = [
			"desktop: TypeError: no `x` ![y](./z.png) at http://127.0.0.1:1/a?token=t#s\n    at draw",
			"phone: again",
			"phone: again",
		];
		const withErrors = { ...manifest, errors };
		expect(Value.Check(Manifest, withErrors)).toBe(true);
		const said = proofWords(withErrors, { about: "A chat.", facts: { after: {} } });
		expect(said.split("\n").filter((line) => line.includes("logged errors"))).toEqual([
			"**The page logged errors while it was taken:** `desktop: TypeError: no 'x' !'y'(./z.png) at http://127.0.0.1:1/a`; `phone: again`",
		]);
		expect(await attachments(folder, said, manifest)).toHaveLength(4);
	});

	it("is never a file the manifest does not name, one that changed, or one outside the folder", async () => {
		const { folder, manifest, words } = await taken();
		await writeFile(join(folder, "after/mine.png"), "from somewhere else");
		for (const name of ["./after/mine.png", "../secret.png", "/etc/passwd", "./manifest.json", "after/constructor"])
			await expect(attachments(folder, `${words}\n![x](${name})`, manifest)).rejects.toThrow(/not in manifest\.json/);
		await writeFile(join(folder, "after/chat-phone-dark.png"), "retouched");
		await expect(attachments(folder, words, manifest)).rejects.toThrow(/changed since/);
	});

	it("takes no frame whose name the manifest then refuses, and says which names it takes", () => {
		const held = (file: string) =>
			Value.Check(Manifest, {
				scene: "chat",
				commit: HEAD,
				dirty: false,
				files: { [`after/${file}`]: "0".repeat(64) },
			});
		expect(frameFile("chat", "desktop", "light", "after-allow-2")).toBe("chat-after-allow-2-desktop-light.png");
		for (const name of ["Big_Card", "afterAllow", "two words", "v1.2", "../card", "card\n", ""])
			expect(() => frameFile("chat", "phone", "dark", name), name).toThrow(/lowercase words and numbers joined by "-"/);
		const name = fc.oneof(fc.string(), fc.stringMatching(/^[a-zA-Z0-9_. -]{1,8}$/));
		fc.assert(
			fc.property(name, (extra) => {
				let file: string;
				try {
					file = frameFile("chat", "phone", "dark", extra);
				} catch {
					return;
				}
				expect(held(file), file).toBe(true);
			}),
			{ numRuns: pbtRuns(200) },
		);
	});

	it("refuses a manifest that names what no scene makes", async () => {
		const { folder, manifest } = await taken();
		await writeFile(
			join(folder, "manifest.json"),
			JSON.stringify({ ...manifest, files: { "../../home/secret.png": "0".repeat(64) } }),
		);
		await expect(publishProof({ gh: github().gh, pr: "7", folder })).rejects.toThrow(/not one npm run try wrote/);
	});
});

describe("publishing", () => {
	it("publishes one artifact tied to the exact head it read, and a run again updates it in place", async () => {
		const { folder } = await taken();
		const head = fc.stringMatching(/^[0-9a-f]{40}$/);
		await fc.assert(
			fc.asyncProperty(fc.array(head, { minLength: 1, maxLength: 3 }), async (pushed) => {
				const { gh, artifacts, state } = github();
				for (const at of pushed) {
					state.heads = [at];
					expect(await publishProof({ gh, pr: "7", folder })).toMatch(/Published: .*\/artifacts\/1$/);
					const args = state.sent.at(-1) ?? [];
					expect(args[args.indexOf("--commit") + 1]).toBe(at);
				}
				expect(artifacts).toHaveLength(1);
				expect(artifacts[0]?.commitOid).toBe(pushed.at(-1));
				expect(artifacts[0]?.body).not.toContain("](./");
			}),
			{ numRuns: pbtRuns(20) },
		);
	});

	it("refuses when the head moved while it published: the artifact names the head it read", async () => {
		const { folder } = await taken();
		const later = "c".repeat(40);
		const { gh, artifacts } = github({ heads: [HEAD, later] });
		const refused = await publishProof({ gh, pr: "7", folder }).catch((error: Stop) => error);
		expect(refused).toBeInstanceOf(Stop);
		expect((refused as Stop).code).toBe(1);
		expect((refused as Stop).message).toMatch(/^Published at aaaaaaaaaa, but #7 moved to cccccccccc/);
		expect(artifacts[0]?.commitOid).toBe(HEAD);
	});

	it("without the extension says how to install it, and sends nothing", async () => {
		const { folder } = await taken();
		const { gh, state } = github({ extension: false });
		await expect(publishProof({ gh, pr: "7", folder })).rejects.toThrow(
			"Install it: gh extension install github/gh-pr-artifact",
		);
		expect(state.sent).toEqual([]);
	});

	it("says to turn the preview on when GitHub does not know artifacts", async () => {
		const { folder } = await taken();
		const { gh } = github({ refuse: "HTTP 404: Not Found" });
		await expect(publishProof({ gh, pr: "7", folder })).rejects.toThrow(
			"enable Pull Request Artifacts in GitHub Feature preview",
		);
	});

	it("refuses words and images over the limit before sending any", async () => {
		const { folder, manifest } = await taken();
		const file = "after/chat-desktop-light.png";
		await writeFile(join(folder, file), Buffer.alloc(MOST_BYTES));
		const big = { ...manifest, files: { ...manifest.files, [file]: shaOf(await readFile(join(folder, file))) } };
		await writeFile(join(folder, "manifest.json"), JSON.stringify(big));
		const { gh, state } = github();
		await expect(publishProof({ gh, pr: "7", folder })).rejects.toThrow(/over the 8 MB .*a guess/);
		expect(state.sent).toEqual([]);
	});

	it("says what is there after a failed upload, and the same command again makes it whole", async () => {
		const { folder } = await taken();
		const { gh, state, artifacts } = github({ uploads: 2 });
		await expect(publishProof({ gh, pr: "7", folder })).rejects.toThrow(/^Nothing was published: upload failed/);
		state.uploads = Number.POSITIVE_INFINITY;
		expect(await publishProof({ gh, pr: "7", folder })).toMatch(/^Published/);
		expect(artifacts).toHaveLength(1);
	});

	it("with --dry-run sends nothing and writes nothing", async () => {
		const { folder } = await taken();
		const { gh, state } = github();
		const before = await readdir(folder);
		const said = await publishProof({ gh, pr: "7", folder, dryRun: true });
		expect(said).toContain(
			`gh pr-artifact publish 7 -R o/r --name proof --body-file proof.md --commit ${HEAD} --attach ./after/chat-desktop-light.png`,
		);
		expect(state.sent).toEqual([]);
		expect(await readdir(folder)).toEqual(before);
	});
});
