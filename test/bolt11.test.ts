import { describe, expect, it } from "vitest";
import { invoiceOf } from "../src/core/bolt11.ts";

// BOLT 11's own example: 2500 µBTC for a cup of coffee, payable for one minute
const COFFEE =
	"lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpu9qrsgquk0rl77nj30yxdy8j9vdx85fkpmdla2087ne0xh8nhedh8w27kyke0lp53ut353s06fv3qfegext0eh0ymjpf39tuven09sam30g4vgpfna3rh";

describe("a Lightning invoice", () => {
	it("says its own amount, note and expiry", () => {
		expect(invoiceOf(COFFEE)).toEqual({ amount: 250_000, note: "1 cup coffee", expires: (1496314658 + 60) * 1000 });
	});

	it("is nothing once any character of it changed", () => {
		for (let at = 4; at < COFFEE.length; at++) {
			const other = COFFEE[at] === "q" ? "p" : "q";
			expect(invoiceOf(COFFEE.slice(0, at) + other + COFFEE.slice(at + 1))).toBeUndefined();
		}
	});
});
