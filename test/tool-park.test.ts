/**
 * A parked call passes through the box's tool wrappers as it is (pi-durable 1.6: `execute()` may return a `ToolPark`
 * instead of a result). A park ran nothing, so `telling` reads no accepted files and `accepting` notes no change; and a
 * wrapper that returned anything but the park its base gave would make it an invalid park.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineTool, type ToolExecutionApi, type ToolPark, type ToolRegistration } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import { accepting, telling } from "../src/box/tools.ts";

const WORKSPACE = "/workspace";
const PARKS: readonly ToolPark[] = [
	{ kind: "sleep", until: 1_000 },
	{ kind: "wait", on: [], policy: "allSettled" },
];

const parking = (park: ToolPark) =>
	defineTool({
		name: "parks",
		description: "parks",
		parameters: Type.Object({ path: Type.Optional(Type.String()) }),
		execute: async () => park,
	}) as ToolRegistration;

/** An api whose box has an empty workspace: every "before" folder is missing, so the files before are known (none). */
const api = () => {
	const missing = { ok: false, error: { code: "not_found" } };
	const made = {
		env: { cwd: WORKSPACE, listDir: vi.fn(async () => missing), fileInfo: vi.fn(async () => missing) },
		snapshot: vi.fn(async () => undefined),
		diagnostic: vi.fn(),
	};
	return { made, as: made as unknown as ToolExecutionApi };
};

describe("a wrapped tool that parks", () => {
	it.each(PARKS)("comes back from `telling` as the park it returned ($kind)", async (park) => {
		const { made, as } = api();
		const result = await telling(parking(park), WORKSPACE).execute({}, as, BACKGROUND_CONTEXT);
		expect(result).toBe(park);
		// the files were read once, before the command; nothing is compared or told for a call that has not run
		expect(made.snapshot).not.toHaveBeenCalled();
		expect(made.diagnostic).not.toHaveBeenCalled();
	});

	it.each(PARKS)("comes back from `accepting` as the park it returned ($kind)", async (park) => {
		const { made, as } = api();
		// a "before" file and a skill's instructions: a result for either is told, a park for neither
		for (const path of ["agents/sancho.md", "skills/notes/SKILL.md"]) {
			const result = await accepting(parking(park), WORKSPACE).execute({ path }, as, BACKGROUND_CONTEXT);
			expect(result).toBe(park);
		}
		expect(made.diagnostic).not.toHaveBeenCalled();
		expect(made.env.fileInfo).not.toHaveBeenCalled();
	});
});
