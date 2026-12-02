import { readFileSync } from "node:fs";

/** The banda build this process runs, as its package.json names it: from src/ and from dist/ alike. */
export const BANDA_VERSION = (
	JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }
).version;
