/**
 * A definition in the workspace is its own file: one that is a link (to another agent's, or to anywhere a command could
 * point it) is never read and never in effect, on a box with no isolation too. The folders of routines and watches are
 * held by routine-scope.test.ts and watch-identity.test.ts, band.json by band-file.test.ts.
 */
import { mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRegistry } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { openBox } from "../src/box/box.ts";
import { Accepted } from "../src/core/agents.ts";
import { context, openStore } from "../src/core/store.ts";
import { agents, type Workspace } from "../src/server/agents.ts";
import { boxMemory } from "../src/server/memory.ts";
import { routines } from "../src/server/routines.ts";
import { reconcileSkills, skills } from "../src/server/skills.ts";
import { watches } from "../src/server/watches.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome } from "./helpers.ts";

/** Each kind of definition file, with a word in it that only reading that file can show. */
const FILES: { readonly [path: string]: string } = {
	"agents/linked.md": "---\nname: Linked\ndescription: An agent.\n---\nAGENT-WORDS\n",
	"skills/linked/SKILL.md": "---\nname: linked\ndescription: A skill.\n---\nSKILL-WORDS\n",
	"routines/linked.md": "---\ndescription: ROUTINE-WORDS\nevery: 1d\n---\nGo.\n",
	"agents/curro/routines/linked.md": "---\ndescription: OWN-ROUTINE-WORDS\nevery: 1d\n---\nGo.\n",
	"watches/linked.md": "---\nobject: slack/C0TESTBBB02\n---\nWATCH-WORDS\n",
	"agents/curro/watches/linked.md": "---\nobject: slack/C0TESTBBB03\n---\nOWN-WATCH-WORDS\n",
	"memory/global.md": "- MEMORY-WORDS\n",
	"memory/agents/linked.md": "- OWN-MEMORY-WORDS\n",
};
const wordsOf = (text: string) => /[A-Z-]+-WORDS/.exec(text)?.[0] ?? "";

it("a definition file that is a link is never read nor in effect; the same bytes as a file are", async () => {
	const home = await tempHome();
	const box = openBox(hostBox(home), () => {});
	const harness = await openStore(home, { models: echoModels().models, registry: createRegistry() });
	const workspace: Workspace = { env: () => box.env(), root: box.workspace, tools: () => [], known: () => true };
	const memory = boxMemory(workspace);
	/** The words of every definition the daemon's readers show, or that it put in effect. */
	const shown = async () => {
		await reconcileSkills(harness, workspace);
		const read = await Promise.all([
			agents(harness, workspace),
			skills(harness, workspace),
			routines(harness, workspace, Date.now()),
			watches(harness, workspace),
			...["memory/global.md", "memory/agents/linked.md"].map((path) =>
				memory.read(path, context).catch((error: Error) => error.message),
			),
			harness.snapshot(Accepted, context),
		]);
		const all = JSON.stringify(read);
		return Object.keys(FILES).filter((path) => new RegExp(`(?<![A-Z-])${wordsOf(FILES[path]!)}`).test(all));
	};
	const outside = join(home, "outside");
	try {
		for (const [path, text] of Object.entries(FILES)) {
			const at = join(box.workspace, path);
			for (const file of [at, join(outside, path)]) await mkdir(dirname(file), { recursive: true });
			await writeFile(join(outside, path), text);
			await symlink(join(outside, path), at);
		}
		expect(await shown()).toEqual([]);
		// the readers do look there: each shows the very same file once it is one
		for (const path of Object.keys(FILES)) {
			await rm(join(box.workspace, path));
			await rename(join(outside, path), join(box.workspace, path));
		}
		expect(await shown()).toEqual(Object.keys(FILES));
	} finally {
		await harness.close(context);
		await box.close();
	}
});
