/**
 * The proof comment (scripts/dev/proof-comment.ts): only what `npm run try` took goes out; there is one proof a pull
 * request, and no run of it edits the owner's own comment or posts a second one blindly; and what is said of a run is
 * what the pull request then holds, whatever `gh` said. GitHub is a list of comments here, with `gh`'s own behaviour:
 * it edits only the account's newest comment, and posts with the files that went up before one failed.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import fc from "fast-check";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import {
	attachments,
	type Comment,
	commentOf,
	frameFile,
	type Gh,
	MARKER,
	Manifest,
	planFor,
	postProof,
	proofWords,
	shaOf,
} from "../scripts/dev/proof-comment.ts";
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

/** GitHub and `gh`, with `uploads` of the files going up before the rest fail. */
function github({ attach = true, uploads = Number.POSITIVE_INFINITY } = {}) {
	const comments: Comment[] = [];
	const state = { uploads, sent: 0, unread: false };
	const say = (author: string, body: string) => {
		const id = comments.length + 1;
		comments.push({ id, author, body, url: `https://github.com/o/r/pull/7#issuecomment-${id}` });
	};
	const gh: Gh = async (args, cwd = "") => {
		const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
		const [first, second] = args;
		if (args.includes("--help")) return ok(attach ? "--attach file" : "--body-file file");
		if (first === "repo") return ok("o/r\n");
		if (second === "user") return ok("me\n");
		if (first === "pr" && second === "view") return ok(JSON.stringify({ headRefOid: HEAD, state: "OPEN" }));
		if (first === "api")
			return state.unread && state.sent > 0
				? { code: 1, stdout: "", stderr: "offline" }
				: ok(comments.map((comment) => `${JSON.stringify(comment)}\n`).join(""));
		state.sent++;
		let body = await readFile(join(cwd, args[args.indexOf("--body-file") + 1] ?? ""), "utf8");
		const files = args.flatMap((arg, n) => (args[n - 1] === "--attach" ? [arg] : []));
		const up = files.slice(0, state.uploads);
		const failed = { code: 1, stdout: "", stderr: "upload failed: too slow" };
		if (up.length === 0) return failed;
		for (const file of up)
			body = body.replaceAll(`(${file})`, `(https://github.com/user-attachments/${shaOf(Buffer.from(file))})`);
		const newest = comments.map((comment) => comment.author).lastIndexOf("me");
		if (args.includes("--edit-last")) comments[newest] = { ...(comments[newest] as Comment), body };
		else say("me", body);
		return up.length < files.length ? failed : ok("");
	};
	return { gh, comments, say, state };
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
		await expect(postProof({ gh: github().gh, pr: "7", folder })).rejects.toThrow(/not one npm run try wrote/);
	});
});

it("edits only a proof that is the account's newest comment, whatever was said on the pull request", () => {
	const comment = fc.record({
		author: fc.constantFrom("me", "ana"),
		body: fc.constantFrom("looks good", `${MARKER}\nproof`),
	});
	fc.assert(
		fc.property(fc.array(comment, { maxLength: 8 }), (said) => {
			const comments = said.map((each, n) => ({ ...each, id: n, url: `u${n}` }));
			const mine = comments.filter((each) => each.author === "me");
			const plan = planFor(comments, "me");
			if (plan.kind === "edit") {
				expect(plan.comment).toBe(mine.at(-1));
				expect(plan.comment.body).toContain(MARKER);
			} else {
				expect(mine.at(-1)?.body.includes(MARKER) ?? false).toBe(false);
				expect(plan.replaces).toBe(mine.filter((each) => each.body.includes(MARKER)).at(-1));
			}
			// what it writes is found again as the proof
			expect(commentOf("words", plan).startsWith(MARKER)).toBe(true);
		}),
		{ numRuns: pbtRuns(100) },
	);
});

describe("posting", () => {
	it("posts once, then edits it, and after the owner spoke posts one that says what it replaces", async () => {
		const { folder } = await taken();
		const { gh, comments, say } = github();
		expect(await postProof({ gh, pr: "7", folder })).toMatch(/^Posted: .*-1$/);
		expect(await postProof({ gh, pr: "7", folder })).toMatch(/^Edited: .*-1$/);
		expect(comments).toHaveLength(1);
		say("me", "Please make the button bigger.");
		expect(await postProof({ gh, pr: "7", folder })).toMatch(/^Posted: .*-3$/);
		expect(comments[1]?.body).toBe("Please make the button bigger.");
		expect(comments[2]?.body).toContain(
			"This replaces [the earlier proof](https://github.com/o/r/pull/7#issuecomment-1)",
		);
		expect(comments[2]?.body).not.toContain("](./");
	});

	it("says what is there after a failed upload, and the same command again leaves one whole comment", async () => {
		const { folder } = await taken();
		const none = github({ uploads: 0 });
		await expect(postProof({ gh: none.gh, pr: "7", folder })).rejects.toThrow(/^Nothing was posted: upload failed/);
		const some = github({ uploads: 2 });
		await expect(postProof({ gh: some.gh, pr: "7", folder })).rejects.toThrow(/^Posted, but not whole: .*-1\nStill to/);
		some.state.uploads = Number.POSITIVE_INFINITY;
		expect(await postProof({ gh: some.gh, pr: "7", folder })).toMatch(/^Edited/);
		expect(some.comments).toHaveLength(1);
		// what was posted cannot be read back: it never says which, so nobody posts again blindly
		const blind = github();
		blind.state.unread = true;
		await expect(postProof({ gh: blind.gh, pr: "7", folder })).rejects.toThrow(/^Could not tell .*Open #7/);
	});

	it("with --dry-run sends nothing and writes nothing", async () => {
		const { folder } = await taken();
		const { gh, state } = github();
		const before = await readdir(folder);
		const said = await postProof({ gh, pr: "7", folder, dryRun: true });
		expect(said).toContain("gh pr comment 7 -R o/r --body-file comment.md --attach ./after/chat-desktop-light.png");
		expect(state.sent).toBe(0);
		expect(await readdir(folder)).toEqual(before);
	});

	it("with a gh that cannot attach gives the words, says the media are still to attach, and sends nothing", async () => {
		const { folder, words } = await taken();
		const { gh, state } = github({ attach: false });
		const refused = await postProof({ gh, pr: "7", folder }).catch((error: Error) => error.message);
		expect(refused).toContain("the media are still to attach");
		expect(refused).toContain(words.trim());
		expect(state.sent).toBe(0);
	});
});
