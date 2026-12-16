/**
 * The proof comment of a pull request: its words from what `npm run try` took, which files may go with them, and
 * whether to edit the one that is there or post another. GitHub is asked through `gh`, given by the caller, so all of
 * it is tested with none.
 */
import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { type Ended, Stop } from "./command.ts";
import { type Fact, NAME, type Scheme, type Width } from "./scene.ts";

/** In the comment, unseen: how the next run finds it. */
export const MARKER = "<!-- banda:proof -->";

/** GitHub's limits on what a comment attaches. */
const MOST_FILES = 50;
const MOST_BYTES = 10 * 1024 * 1024;

const Sha = Type.String({ pattern: "^[0-9a-f]{64}$" });
const Commit = Type.String({ pattern: "^[0-9a-f]{40}$" });
/** What a folder of `npm run try` holds. Only files it names go out: they were taken on a throwaway home. */
export const Manifest = Type.Object({
	scene: Type.String({ pattern: "^[a-z0-9-]+$" }),
	commit: Commit,
	/** The checkout had changes no commit holds. */
	dirty: Type.Boolean(),
	/** Where the images of `before/` were taken. */
	base: Type.Optional(Commit),
	/** What the page threw or logged as an error while it was taken, which no image shows. */
	errors: Type.Optional(Type.Array(Type.String())),
	files: Type.Record(Type.String({ pattern: "^(before|after)/[a-z0-9-]+\\.(png|json)$" }), Sha, {
		additionalProperties: false,
	}),
});
export type Manifest = Type.Static<typeof Manifest>;

export const shaOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const FRAME = /^(before|after)\/(.+)-(desktop|phone)-(light|dark)\.png$/;

/**
 * The file of a scene's frame, `extra` being the name it gave `shoot`. A name the manifest could not hold is refused
 * here, as it is taken: later, all there is to say is that the folder cannot be posted.
 */
export function frameFile(scene: string, width: Width, scheme: Scheme, extra?: string): string {
	if (extra !== undefined && !NAME.test(extra))
		throw new Error(
			`shoot(${JSON.stringify(extra)}) cannot name a frame: use lowercase words and numbers joined by "-", as in shoot("after-allow").`,
		);
	return `${[scene, ...(extra === undefined ? [] : [extra]), width, scheme].join("-")}.png`;
}

/** An error of the page as a comment shows it: its first line, with no address's query or fragment, and no markdown. */
const errorWords = (error: string) =>
	`\`${(error.split("\n")[0] ?? "")
		.replace(/(\w+:\/\/[^\s?#"'<>)]*)[?#][^\s"'<>)]*/g, "$1")
		.replace(/[`[\]]/g, "'")
		.slice(0, 200)
		.trim()}\``;

type Facts = { readonly [width in Width]?: Fact };

/** The words `npm run try` leaves in proof.md, for the agent to add what changed to. */
export function proofWords(
	manifest: Manifest,
	{ about, facts, noBefore }: { about: string; facts: { after: Facts; before?: Facts }; noBefore?: string | undefined },
): string {
	const short = (commit: string) => `\`${commit.slice(0, 10)}\``;
	const frames = Object.keys(manifest.files).flatMap((file) => {
		const [, side = "", name = "", width = "", scheme = ""] = FRAME.exec(file) ?? [];
		return side === "" ? [] : [{ file, side, name, width, scheme }];
	});
	const image = (side: string, name: string, width: string, scheme: string) => {
		const found = frames.find((f) => f.side === side && f.name === name && f.width === width && f.scheme === scheme);
		return found === undefined ? "not taken" : `![${side}, ${name}, ${width}, ${scheme}](./${found.file})`;
	};
	const compared = manifest.base !== undefined;
	const lines = [
		`**${manifest.scene}**: ${about}`,
		"",
		`Taken by \`npm run try\` at ${short(manifest.commit)}${manifest.dirty ? " with uncommitted changes" : ""}${
			manifest.base === undefined ? "" : `, before at ${short(manifest.base)} where the branch started`
		}, on a throwaway home with a scripted model.${noBefore === undefined ? "" : ` ${noBefore}`}`,
	];
	const errors = [...new Set(manifest.errors?.map(errorWords))];
	if (errors.length > 0)
		lines.push("", `**The page logged errors while it was taken${compared ? " (after)" : ""}:** ${errors.join("; ")}`);
	const views = new Map(frames.filter((f) => f.side === "after").map((f) => [`${f.name}, ${f.width}`, f]));
	for (const [title, { name, width }] of views) {
		const row = compared
			? (scheme: string) => `| ${image("before", name, width, scheme)} | ${image("after", name, width, scheme)} |`
			: undefined;
		const schemes = ["light", "dark"].filter((scheme) =>
			frames.some((f) => f.name === name && f.width === width && f.scheme === scheme),
		);
		lines.push(
			"",
			`#### ${title}`,
			"",
			...(row === undefined
				? [
						`| ${schemes.map((scheme) => scheme[0]?.toUpperCase() + scheme.slice(1)).join(" | ")} |`,
						`|${" --- |".repeat(schemes.length)}`,
						`| ${schemes.map((scheme) => image("after", name, width, scheme)).join(" | ")} |`,
					]
				: ["| Before | After |", "| --- | --- |", ...schemes.map(row)]),
		);
	}
	lines.push("", "What the store held, read through the API:", "");
	for (const side of ["before", "after"] as const)
		for (const [width, fact] of Object.entries(facts[side] ?? {})) {
			const held = Object.entries(fact).map(([name, value]) => `${name} \`${value}\``);
			lines.push(`- ${side}, ${width}: ${held.join(", ")}`);
		}
	lines.push("");
	return lines.join("\n");
}

/** The local files `words` show, as they name them. */
const shown = (words: string) => [
	...new Set(
		[...words.matchAll(/!\[[^\]]*\]\(\s*<?([^)>\s]+)>?[^)]*\)/g)]
			.map((match) => match[1] ?? "")
			.filter((to) => !/^https?:/i.test(to)),
	),
];

/** The images `words` show, each held to the manifest: one it does not name, or that changed since, is refused. */
export async function attachments(folder: string, words: string, manifest: Manifest): Promise<string[]> {
	const named = shown(words);
	if (named.length === 0) throw new Stop(1, "proof.md shows no image: it has nothing to prove with.");
	if (named.length > MOST_FILES)
		throw new Stop(
			1,
			`proof.md shows ${named.length} images and GitHub takes ${MOST_FILES} a comment: leave some out.`,
		);
	for (const name of named) {
		const file = name.replace(/^\.\//, "");
		const sha = Object.hasOwn(manifest.files, file) ? manifest.files[file] : undefined;
		const own = `Only what npm run try took goes out, as it took it: that is how we know it shows a throwaway home.`;
		if (sha === undefined || !file.endsWith(".png")) throw new Stop(1, `${name} is not in manifest.json. ${own}`);
		const path = join(folder, file);
		const plain = await lstat(path).catch(() => undefined);
		if (plain?.isFile() !== true || shaOf(await readFile(path)) !== sha)
			throw new Stop(1, `${name} is not the file manifest.json names: it is gone or changed since. ${own}`);
		if (plain.size > MOST_BYTES) throw new Stop(1, `${name} is over the 10 MB GitHub takes: leave it out.`);
	}
	return named;
}

export type Comment = { readonly id: number; readonly author: string; readonly body: string; readonly url: string };

export type Plan =
	| { readonly kind: "edit"; readonly comment: Comment }
	/** `replaces`: an earlier proof that cannot be edited, as a newer comment of the account stands after it. */
	| { readonly kind: "post"; readonly replaces?: Comment };

const isProof = (comment: Comment) => comment.body.includes(MARKER);

/**
 * `gh` edits only the account's newest comment, and the owner's own comments come from the same account: it is edited
 * only when it is the proof. `comments` are the pull request's, oldest first.
 */
export function planFor(comments: readonly Comment[], me: string): Plan {
	const mine = comments.filter((comment) => comment.author === me);
	const newest = mine.at(-1);
	if (newest !== undefined && isProof(newest)) return { kind: "edit", comment: newest };
	const earlier = mine.filter(isProof).at(-1);
	return { kind: "post", ...(earlier === undefined ? {} : { replaces: earlier }) };
}

/** The comment whole: marked, and saying which earlier one it replaces. */
export function commentOf(words: string, plan: Plan): string {
	const replaces =
		plan.kind === "post" && plan.replaces !== undefined
			? `This replaces [the earlier proof](${plan.replaces.url}).\n\n`
			: "";
	return `${MARKER}\n${replaces}${words.replaceAll(MARKER, "").trim()}\n`;
}

export type Gh = (args: readonly string[], cwd?: string) => Promise<Ended>;

/** Put the proof of `folder` on pull request `pr`; what to say of it. With `dryRun` nothing is sent. */
export async function postProof({
	gh,
	pr,
	folder,
	dryRun = false,
}: {
	gh: Gh;
	pr: string;
	folder: string;
	dryRun?: boolean;
}): Promise<string> {
	const read = async (name: string) =>
		readFile(join(folder, name), "utf8").catch(() => {
			throw new Stop(2, `${folder} has no ${name}: give the folder npm run try printed last.`);
		});
	let manifest: unknown;
	try {
		manifest = JSON.parse(await read("manifest.json"));
	} catch (error) {
		if (error instanceof Stop) throw error;
	}
	if (!Value.Check(Manifest, manifest))
		throw new Stop(1, "manifest.json is not one npm run try wrote: take the images again.");
	const words = await read("proof.md");
	const files = await attachments(folder, words, manifest);

	const asked = async (what: string, args: readonly string[]) => {
		const { code, stdout, stderr } = await gh(args);
		if (code !== 0) throw new Stop(2, `Could not read ${what}: ${stderr.trim() || "gh said nothing"}`);
		return stdout.trim();
	};
	const commentsOf = async (repo: string): Promise<Comment[]> =>
		(
			await asked(`pull request #${pr}`, [
				"api",
				"--paginate",
				`repos/${repo}/issues/${pr}/comments?per_page=100`,
				"--jq",
				".[] | {id, author: .user.login, body, url: .html_url} | tojson",
			])
		)
			.split("\n")
			.filter((line) => line !== "")
			.map((line) => JSON.parse(line) as Comment);
	const argsFor = (plan: Plan, repo: string) => [
		"pr",
		"comment",
		pr,
		"-R",
		repo,
		...(plan.kind === "edit" ? ["--edit-last"] : []),
		"--body-file",
		"comment.md",
		...files.flatMap((file) => ["--attach", file]),
	];

	const help = await gh(["pr", "comment", "--help"]);
	const attaches = help.code === 0 && help.stdout.includes("--attach");
	if (!attaches && !dryRun)
		throw new Stop(
			2,
			`This gh cannot attach files: it takes 2.99.0 or later. Post these words by hand; the media are still to attach.\n\n${commentOf(words, { kind: "post" })}\nStill to attach, from ${folder}:\n${files.join("\n")}`,
		);
	const repo = await asked("which repository this is", [
		"repo",
		"view",
		"--json",
		"nameWithOwner",
		"--jq",
		".nameWithOwner",
	]);
	// a comment goes on an issue of that number too: this one must be a pull request
	const about = JSON.parse(
		await asked(`pull request #${pr}`, ["pr", "view", pr, "-R", repo, "--json", "headRefOid,state"]),
	) as { headRefOid: string; state: string };
	const me = await asked("which account gh uses", ["api", "user", "--jq", ".login"]);
	const before = await commentsOf(repo);
	const plan = planFor(before, me);
	const comment = commentOf(words, plan);
	const notes = [
		...(about.state === "OPEN" ? [] : [`Note: #${pr} is ${about.state.toLowerCase()}.`]),
		...(about.headRefOid === manifest.commit && !manifest.dirty
			? []
			: [
					`Note: the images were taken at ${manifest.commit.slice(0, 10)}${manifest.dirty ? " with uncommitted changes" : ""} and #${pr} is at ${about.headRefOid.slice(0, 10)}. The comment says where they were taken.`,
				]),
	];
	if (dryRun)
		return [
			...notes,
			plan.kind === "edit" ? `It would edit ${plan.comment.url} to:` : `It would post on #${pr}:`,
			"",
			comment,
			`From ${folder}, with the words above in comment.md:`,
			`gh ${argsFor(plan, repo).join(" ")}`,
			"Nothing was sent.",
		].join("\n");

	await writeFile(join(folder, "comment.md"), comment);
	const sent = await gh(argsFor(plan, repo), folder);
	const why = sent.stderr.trim() || "gh said nothing";
	// what is there now decides, never the exit code: gh posts with the files that went up before one failed
	const after = await commentsOf(repo).catch(() => undefined);
	if (after === undefined)
		throw new Stop(2, `Could not tell whether it was posted (${why}). Open #${pr} before trying again.`);
	const now = after.filter((each) => each.author === me).at(-1);
	const was = plan.kind === "edit" ? plan.comment : before.filter((each) => each.author === me).at(-1);
	if (now === undefined || !isProof(now) || (now.id === was?.id && now.body === was.body && sent.code !== 0))
		throw new Stop(2, `Nothing was posted: ${why}\nFix that and run the same command again.`);
	const missing = Object.keys(manifest.files).filter((file) => now.body.includes(`${file})`));
	if (sent.code !== 0 || missing.length > 0)
		throw new Stop(
			2,
			`Posted, but not whole: ${now.url}\n${missing.length > 0 ? `Still to attach: ${missing.join(", ")}\n` : ""}${why}\nFix that and run the same command again: it edits that comment.`,
		);
	return [...notes, `${plan.kind === "edit" ? "Edited" : "Posted"}: ${now.url}`].join("\n");
}
