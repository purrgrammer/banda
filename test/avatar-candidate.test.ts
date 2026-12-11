import { getExample } from "open-bot-avatar";
import { describe, expect, it } from "vitest";
import { avatarCandidate } from "../src/core/avatar-candidate.ts";

describe("avatar candidates", () => {
	it("accepts a bundled definition and returns normalized geometry", () => {
		const result = avatarCandidate(JSON.stringify(getExample("mug")));
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.definition.id).toBe("mug");
	});
	it("refuses malformed and oversized input before validation", () => {
		expect(avatarCandidate("{")).toEqual({ ok: false, errors: ["A face must be a JSON object."] });
		expect(avatarCandidate("é".repeat(8193))).toEqual({
			ok: false,
			errors: ["The face definition is too large (16 KB maximum)."],
		});
	});
	it("refuses markup, unknown fields and excessive paths", () => {
		const base = getExample("mug");
		if (!base) throw new Error("missing example");
		for (const input of [
			{ ...base, script: "alert(1)" },
			{ ...base, body: { path: "<svg onload=alert(1)>" } },
			{ ...base, body: { path: `M10 10 ${"L10 10 ".repeat(1000)}Z` } },
		])
			expect(avatarCandidate(JSON.stringify(input)).ok).toBe(false);
	});
	it("refuses empty and too-detailed geometry with the words the model revises against", () => {
		const base = getExample("chat");
		const refused = (path: string) => avatarCandidate(JSON.stringify({ ...base, body: { path } }));
		expect(refused("")).toEqual({ ok: false, errors: ["body.path must be a non-empty SVG path."] });
		// Within every parser cap but the flattened points: refused before upstream rasterises it.
		expect(refused(`M10 50${"c0-40 80-40 80 0c0 40-80 40-80 0".repeat(150)}`)).toEqual({
			ok: false,
			errors: ["body.path is too detailed: use fewer, simpler curves."],
		});
	});
	// 0.5.2 sorts a row's crossings by insertion: a comb drawn right to left, well inside the point budget, made its
	// raster check quadratic (about 130 ms a check on the event loop). Refused by banda's own words, so upstream never ran.
	it("refuses a body that crosses one row too many times, before upstream rasterises it", () => {
		const base = getExample("chat");
		const thin = Array.from({ length: 15 }, (_, i) => `M${8 + i * 0.4} 6h.2v88h-.2z`).join("");
		let comb = "M94 94";
		for (let k = 1; k <= 318; k++) comb += `L${(94 - (k * 78) / 318).toFixed(2)} ${k % 2 ? 6 : 94}`;
		expect(avatarCandidate(JSON.stringify({ ...base, body: { path: `${thin}${comb}Z` } }))).toEqual({
			ok: false,
			errors: ["body.path crosses itself too often: use fewer, simpler parts."],
		});
	});
});
