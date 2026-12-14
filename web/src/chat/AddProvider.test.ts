import { expect, it } from "vitest";
import { soleModel } from "./AddProvider.tsx";

const model = (id: string) => ({ id }) as never;

// A provider without a preset starts on the model the owner picks; with one model there is nothing to pick.
it("picks a list's model when it has one alone, and none of two or none", () => {
	expect(soleModel({ models: [model("only")] })).toBe("only");
	expect(soleModel({ models: [model("a"), model("b")] })).toBeUndefined();
	expect(soleModel({ models: [] })).toBeUndefined();
});
