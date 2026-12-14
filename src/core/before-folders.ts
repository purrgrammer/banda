/**
 * The workspace's "before" folders (DESIGN.md "The workspace"): the files in them take effect only once the owner
 * accepts them. The daemon tells the model of each it changed (src/box/tools.ts) and the app asks the owner of each
 * (web/src/lib/segments/changes.ts), both from these lists, so a folder added here is one both must cover.
 */

/** The shared folders, at the workspace's top. */
export const BEFORE = ["agents", "routines", "watches"] as const;
export type BeforeFolder = (typeof BEFORE)[number];

/** The folders in an agent's own folder, `agents/<agent>/<folder>/`. */
export const OWN = ["routines", "watches"] as const satisfies readonly BeforeFolder[];
export type OwnFolder = (typeof OWN)[number];
