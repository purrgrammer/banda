/**
 * Regenerates src/core/model-catalog.json: the chat models a newer pi-ai's catalog has and the installed one lacks.
 *
 *   node scripts/model-catalog.ts <pi-ai version>
 *
 * It packs that exact version from npm into a temp folder, compares its provider data with the installed package's
 * and keeps an added model only when the installed pi-ai can run it as it is: a chat model, of a provider it already
 * has, on an API that provider already speaks, with no field (at any depth) the installed catalog never uses, since
 * the installed code would ignore it. Every model left out is printed with why. Nothing here is edited by hand.
 */
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Entry = Record<string, unknown> & { id: string; api: string; type?: string };
type Catalog = Record<string, Entry>;

const root = fileURLToPath(new URL("..", import.meta.url));
const installed = join(root, "node_modules/@earendil-works/pi-ai");
const out = join(root, "src/core/model-catalog.json");

/** Every entry of one provider's data file, by its catalog key ("chat:<id>"). */
async function entries(file: string): Promise<Catalog> {
	const groups = JSON.parse(await readFile(file, "utf8")) as Record<string, Catalog>;
	const flat: Catalog = {};
	for (const group of Object.values(groups)) {
		if (group && typeof group === "object") Object.assign(flat, group);
	}
	return flat;
}

/** Each field's path in an entry; arrays are leaves. */
function paths(value: unknown, prefix = "", into = new Set<string>()): Set<string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return into;
	for (const [key, inner] of Object.entries(value)) {
		into.add(prefix + key);
		paths(inner, `${prefix + key}.`, into);
	}
	return into;
}

async function main() {
	const version = process.argv[2];
	if (!version || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("usage: node scripts/model-catalog.ts <x.y.z>");
	const base = JSON.parse(await readFile(join(installed, "package.json"), "utf8")).version as string;
	const temp = await mkdtemp(join(tmpdir(), "banda-model-catalog-"));
	try {
		execFileSync("npm", ["pack", `@earendil-works/pi-ai@${version}`, "--pack-destination", temp], { stdio: "ignore" });
		const tarball = (await readdir(temp)).find((name) => name.endsWith(".tgz"));
		if (!tarball) throw new Error(`npm pack left no tarball for ${version}`);
		execFileSync("tar", ["xzf", join(temp, tarball), "-C", temp]);
		const newerData = join(temp, "package/dist/providers/data");
		const baseData = join(installed, "dist/providers/data");

		const baseFiles = (await readdir(baseData)).filter((name) => name.endsWith(".json") && !name.startsWith("."));
		const known = new Set<string>();
		const apisOf = new Map<string, Set<string>>();
		const baseOf = new Map<string, Catalog>();
		for (const file of baseFiles) {
			const catalog = await entries(join(baseData, file));
			baseOf.set(file, catalog);
			apisOf.set(file, new Set(Object.values(catalog).map((entry) => entry.api)));
			for (const entry of Object.values(catalog)) paths(entry, "", known);
		}

		const providers: Record<string, Entry[]> = {};
		const left: string[] = [];
		for (const file of baseFiles) {
			const newer = await entries(join(newerData, file)).catch(() => undefined);
			if (!newer) continue;
			const old = baseOf.get(file) ?? {};
			for (const [key, entry] of Object.entries(newer)) {
				if (old[key] || entry.type !== "chat") continue;
				const unknown = [...paths(entry)].filter((path) => !known.has(path));
				if (!apisOf.get(file)?.has(entry.api)) left.push(`${file} ${entry.id}: api ${entry.api}`);
				else if (unknown.length > 0) left.push(`${file} ${entry.id}: ${unknown.join(", ")}`);
				else {
					const id = file.replace(/\.json$/, "");
					providers[id] = [...(providers[id] ?? []), entry];
				}
			}
		}
		const count = Object.values(providers).reduce((sum, list) => sum + list.length, 0);
		await writeFile(out, `${JSON.stringify({ from: version, base, providers }, null, "\t")}\n`);
		console.log(`${count} models from pi-ai ${version} over ${base} → ${out}`);
		for (const line of left) console.log(`left out: ${line}`);
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}

await main();
