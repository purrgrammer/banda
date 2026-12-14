/**
 * The workspace's "before" files (DESIGN.md "The workspace"): the files in these folders take effect only once the
 * owner accepts them. The daemon tells the model of each it changed (src/box/tools.ts) and the app asks the owner of
 * each (web/src/lib/segments/changes.ts), both through `beforeFile` and the note's words here, so the two can never
 * read a path differently.
 */

/** An agent's name, which is its file's: lowercase words joined by `-`. A before file's name is one too. */
export const AGENT_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** The shared folders, at the workspace's top. */
export const BEFORE = ["agents", "routines", "watches"] as const;
export type BeforeFolder = (typeof BEFORE)[number];

/** The folders in an agent's own folder, `agents/<agent>/<folder>/`. */
export const OWN = ["routines", "watches"] as const satisfies readonly BeforeFolder[];
export type OwnFolder = (typeof OWN)[number];

/** A before file, as its path says: its folder, its name (without `.md`), and the agent whose own folder holds it. */
export type BeforeFile = { readonly folder: BeforeFolder; readonly name: string; readonly agent?: string };

const isBefore = (folder: string): folder is BeforeFolder => (BEFORE as readonly string[]).includes(folder);
const isOwn = (folder: string): folder is OwnFolder => (OWN as readonly string[]).includes(folder);

/**
 * The before file at `path`, relative to the workspace and already normalised (no `.`, `..` or empty segment):
 * `<folder>/<name>.md` for a folder of `BEFORE`, or `agents/<agent>/<folder>/<name>.md` for one of `OWN`. Undefined
 * for any other path: one level deeper or shallower, another folder, or a name that is not an agent name.
 */
export function beforeFile(path: string): BeforeFile | undefined {
	const parts = path.split("/");
	const file = parts.at(-1) ?? "";
	const name = file.endsWith(".md") ? file.slice(0, -".md".length) : "";
	if (!AGENT_NAME.test(name)) return undefined;
	if (parts.length === 2) {
		const [folder = ""] = parts;
		return isBefore(folder) ? { folder, name } : undefined;
	}
	if (parts.length === 4) {
		const [top, agent = "", folder = ""] = parts;
		return top === "agents" && AGENT_NAME.test(agent) && isOwn(folder) ? { folder, name, agent } : undefined;
	}
	return undefined;
}

const AWAITS = " takes effect only once the owner accepts it in the app";

/** What the model is told of before file `path` a call changed; it begins with the path, which `awaitedPath` reads. */
export const awaitingWords = (path: string) =>
	`${path}${AWAITS}; until then the accepted version stays in effect. Tell them it waits for them, not that it is done.`;

/** The before file a note in `awaitingWords` names; undefined for any other words. */
export function awaitedPath(text: string): string | undefined {
	const at = text.indexOf(AWAITS);
	return at > 0 ? text.slice(0, at) : undefined;
}
