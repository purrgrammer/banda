/**
 * The proof of a pull request, as one of its artifacts: its words from what `npm run try` took, which files may go
 * with them, and the artifact that holds them, tied to the commit it proves. GitHub is asked through `gh` and its
 * pr-artifact extension, given by the caller, so all of it is tested with none.
 */
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { type Ended, Stop } from "./command.ts";
import { type Fact, NAME, type Scheme, type Width } from "./scene.ts";

/** The artifact's name: one proof a pull request, so a run again makes a new version of it. */
export const ARTIFACT = "proof";

/**
 * A guess at what an artifact takes, words and images together: GitHub names no limit. A 12 MB body was refused, as
 * "storage is temporarily unavailable", and images of 5 MB went.
 */
export const MOST_BYTES = 8 * 1024 * 1024;

export const INSTALL = "gh extension install github/gh-pr-artifact";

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
	let bytes = Buffer.byteLength(words);
	for (const name of named) {
		const file = name.replace(/^\.\//, "");
		const sha = Object.hasOwn(manifest.files, file) ? manifest.files[file] : undefined;
		const own = `Only what npm run try took goes out, as it took it: that is how we know it shows a throwaway home.`;
		if (sha === undefined || !file.endsWith(".png")) throw new Stop(1, `${name} is not in manifest.json. ${own}`);
		const path = join(folder, file);
		const plain = await lstat(path).catch(() => undefined);
		if (plain?.isFile() !== true || shaOf(await readFile(path)) !== sha)
			throw new Stop(1, `${name} is not the file manifest.json names: it is gone or changed since. ${own}`);
		bytes += plain.size;
	}
	if (bytes > MOST_BYTES)
		throw new Stop(
			1,
			`proof.md and its images come to ${(bytes / 1024 / 1024).toFixed(1)} MB, over the ${MOST_BYTES / 1024 / 1024} MB this sends to an artifact (a guess: GitHub names no limit): leave some out.`,
		);
	return named;
}

export type Gh = (args: readonly string[], cwd?: string) => Promise<Ended>;

/** What a pull request artifact is, as `gh pr-artifact` gives it. */
type Artifact = {
	readonly number: number;
	readonly name: string;
	readonly commitOid: string;
	readonly body: string;
	readonly url: string;
};

/** gh's words, and the one thing to do when they say the preview is not on. */
const failed = (stderr: string) => {
	const words = stderr.trim() || "gh said nothing";
	return /\b404\b|not found|preview/i.test(words)
		? `${words}\nIf Pull Request Artifacts is not on for this account: enable Pull Request Artifacts in GitHub Feature preview.`
		: words;
};

/**
 * Publish the proof of `folder` as artifact `proof` of pull request `pr`, tied to the head it read; what to say of it.
 * With `dryRun` nothing is sent.
 */
export async function publishProof({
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

	const help = await gh(["pr-artifact", "publish", "--help"]);
	if (!dryRun && (help.code !== 0 || !help.stdout.includes("--commit")))
		throw new Stop(2, `This gh has no pr-artifact extension that takes --commit. Install it: ${INSTALL}`);
	const asked = async (what: string, args: readonly string[]) => {
		const { code, stdout, stderr } = await gh(args);
		if (code !== 0) throw new Stop(2, `Could not read ${what}: ${failed(stderr)}`);
		return stdout.trim();
	};
	const repo = await asked("which repository this is", [
		"repo",
		"view",
		"--json",
		"nameWithOwner",
		"--jq",
		".nameWithOwner",
	]);
	const headOf = async () =>
		JSON.parse(await asked(`pull request #${pr}`, ["pr", "view", pr, "-R", repo, "--json", "headRefOid,state"])) as {
			headRefOid: string;
			state: string;
		};
	const about = await headOf();
	const head = about.headRefOid;
	const args = [
		"pr-artifact",
		"publish",
		pr,
		"-R",
		repo,
		"--name",
		ARTIFACT,
		"--body-file",
		"proof.md",
		// the head it read, never the one there when GitHub gets to it: the artifact names the commit it proves
		"--commit",
		head,
		...files.flatMap((file) => ["--attach", file]),
	];
	const notes = [
		...(about.state === "OPEN" ? [] : [`Note: #${pr} is ${about.state.toLowerCase()}.`]),
		...(head === manifest.commit && !manifest.dirty
			? []
			: [
					`Note: the images were taken at ${manifest.commit.slice(0, 10)}${manifest.dirty ? " with uncommitted changes" : ""} and #${pr} is at ${head.slice(0, 10)}. proof.md says where they were taken.`,
				]),
	];
	if (dryRun)
		return [
			...notes,
			`It would publish artifact ${ARTIFACT} on #${pr}, at ${head}, from ${folder}:`,
			`gh ${args.join(" ")}`,
			"Nothing was sent.",
		].join("\n");

	const sent = await gh(args, folder);
	if (sent.code !== 0)
		throw new Stop(2, `Nothing was published: ${failed(sent.stderr)}\nFix that and run the same command again.`);
	const listed = await asked(`the artifacts of #${pr}`, [
		"pr-artifact",
		"list",
		pr,
		"-R",
		repo,
		"--commit",
		head,
		"--json",
		"number,name,commitOid,body,url",
	]);
	const proof = (JSON.parse(listed) as Artifact[]).find((each) => each.name === ARTIFACT && each.commitOid === head);
	if (proof === undefined)
		throw new Stop(
			2,
			`gh said it published, but #${pr} has no ${ARTIFACT} at ${head.slice(0, 10)}. Open its Artifacts tab.`,
		);
	const missing = files.filter((file) => proof.body.includes(`(${file})`));
	if (missing.length > 0)
		throw new Stop(
			2,
			`Published, but not whole: ${proof.url}\nStill to attach: ${missing.join(", ")}\nRun the same command again: it makes a new version.`,
		);
	const now = (await headOf()).headRefOid;
	if (now !== head)
		throw new Stop(
			1,
			`Published at ${head.slice(0, 10)}, but #${pr} moved to ${now.slice(0, 10)} meanwhile, so its Artifacts tab does not show it: ${proof.url}\nTake the images again at the new head.`,
		);
	return [...notes, `Published: ${proof.url}`].join("\n");
}
