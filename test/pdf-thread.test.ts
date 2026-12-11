/**
 * A PDF's text read on a thread of its own (src/core/pdf-thread.ts): the same reading as on the caller's thread, and
 * a file that takes too long or too much memory stopped there, while the caller's event loop goes on turning.
 */
import { describe, expect, it } from "vitest";
import { pdfText } from "../src/core/pdf.ts";
import { PDF_QUEUE, PDF_READERS, readPdf } from "../src/core/pdf-thread.ts";
import { ligatures, pages, pdf, stream } from "./fixtures/pdf.ts";

/** Forty pages, each drawing a form of a million `q Q` four times: the parser's whole budget, most of a second. */
const slow = pdf([
	"<< /Type /Catalog /Pages 2 0 R >>",
	`<< /Type /Pages /Kids [${Array.from({ length: 40 }, (_, i) => `${4 + i} 0 R`).join(" ")}] /Count 40 /Resources << /XObject << /X 3 0 R >> >> >>`,
	stream("/Type /XObject /Subtype /Form", "q Q ".repeat(1_000_000)),
	...Array.from({ length: 40 }, () => "<< /Type /Page /Parent 2 0 R /Contents 44 0 R >>"),
	stream("", "/X Do /X Do /X Do /X Do"),
]);

describe("a PDF read on a thread of its own", () => {
	it("reads what the parser reads", async () => {
		const file = pages(["BT /F1 12 Tf 72 720 Td (One) Tj ET", "BT /F1 12 Tf 72 720 Td (Two) Tj ET"]);
		expect(await readPdf(file, 50_000)).toEqual({ read: pdfText(file, 50_000) });
	});

	it("is stopped at its deadline, and the caller's event loop turns all the while", async () => {
		let longest = 0;
		let last = performance.now();
		const ticks = setInterval(() => {
			const now = performance.now();
			longest = Math.max(longest, now - last);
			last = now;
		}, 5);
		const start = performance.now();
		const reading = await readPdf(slow, 50_000, { timeoutMs: 100 });
		const took = performance.now() - start;
		clearInterval(ticks);
		// the deadline is what stopped it (the file takes most of a second); the clock only guards against catastrophe
		expect(reading).toEqual({ unread: "slow" });
		expect(took).toBeLessThan(10_000);
		// read on this thread, the same file holds it for most of a second; a thread's start and a busy runner, less
		expect(longest).toBeLessThan(500);
	});

	it("is stopped when it needs more memory than the thread is given", async () => {
		const file = pages([`BT /F1 1 Tf [${"(a) -300 ".repeat(440_000)}] TJ ET`]);
		expect(await readPdf(file, 50_000, { limits: { maxOldGenerationSizeMb: 8 } })).toEqual({ unread: "memory" });
	});

	it("reads two at once, keeps a few waiting, and turns the rest away", async () => {
		const many = Array.from({ length: PDF_READERS + PDF_QUEUE + 1 }, () =>
			readPdf(slow, 50_000, { timeoutMs: 300, waitMs: 2_000 }),
		);
		const readings = await Promise.all(many);
		expect(readings.at(-1)).toEqual({ unread: "busy" });
		// each that waited got its own deadline once it ran
		expect(readings.slice(0, -1).every((reading) => "unread" in reading && reading.unread === "slow")).toBe(true);
		// once they are gone, a file is read again
		const file = pages(["BT /F1 12 Tf 72 720 Td (after) Tj ET"]);
		expect(await readPdf(file, 50_000)).toMatchObject({ read: { read: [{ text: "after" }] } });
	});

	it("says a reading that waited past its time for a thread was not read for being busy, not slow", async () => {
		// two readings hold both threads for most of a second; one waiting 300 ms for a thread never started, and was once
		// told it took too long to read
		const holding = Array.from({ length: PDF_READERS }, () => readPdf(slow, 50_000, { timeoutMs: 1_000 }));
		const start = performance.now();
		expect(await readPdf(slow, 50_000, { timeoutMs: 300, waitMs: 300 })).toEqual({ unread: "busy" });
		expect(performance.now() - start).toBeLessThan(10_000);
		await Promise.all(holding);
	});

	it("reads a page of ligatures to its bound, spelled out, and hands it back", async () => {
		// spelled out after the bound was measured, 60,000 of U+FB03 once read past it, and the reading was refused
		const reading = await readPdf(ligatures(60_000), 50_000);
		expect("read" in reading && reading.read.read[0]?.text.length).toBe(50_000);
	});

	it("hands back no reading larger than its bounds, whatever the parser gave", async () => {
		// a parser that gives a page of a million characters for a bound of a thousand
		const module = new URL("./fixtures/pdf-oversized.ts", import.meta.url).href;
		const file = pages(["BT /F1 12 Tf 72 720 Td (One) Tj ET"]);
		expect(await readPdf(file, 1_000, { module })).toEqual({ unread: "broken" });
		// within them, the same stand-in's reading crosses
		expect(await readPdf(file, 2_000_000, { module })).toMatchObject({ read: { read: [{ page: 1 }] } });
	});
});
