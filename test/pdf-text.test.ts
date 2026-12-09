/**
 * A PDF's text, every page (src/core/pdf.ts): pages in order with what each inherits, words and lines told apart by
 * where strings are drawn, each font read through its map to Unicode or its encoding, and a page that gives no text
 * said for what it is (no text drawn, fonts that cannot be read, content that does not open) instead of noise. Bounded
 * in what it reads and in time, and it never throws.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pdfText } from "../src/core/pdf.ts";
import { glyphText } from "../src/core/pdf-glyphs.ts";
import { bin, HELVETICA, pages, pdf, stream } from "./fixtures/pdf.ts";
import { pbtRuns } from "./pbt.ts";

const texts = (file: Uint8Array, max = 50_000) => pdfText(file, max).read.map((page) => page.text);

describe("a PDF's text", () => {
	it("reads every page in order, down a tree whose pages inherit their fonts", () => {
		const file = pdf(
			[
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 3 /Resources << /Font << /F1 10 0 R >> >> >>",
				"<< /Type /Pages /Parent 2 0 R /Kids [4 0 R 5 0 R] /Count 2 >>",
				"<< /Type /Page /Parent 3 0 R /Contents 7 0 R >>",
				"<< /Type /Page /Parent 3 0 R /Contents [8 0 R 12 0 R] >>",
				"<< /Type /Page /Parent 2 0 R /Contents 9 0 R >>",
				stream("", "BT /F1 12 Tf 72 720 Td (One) Tj ET"),
				stream("", "BT /F1 12 Tf 72 720 Td (Two) Tj ET"),
				stream("", "BT /F1 12 Tf 72 720 Td (Three) Tj ET"),
				HELVETICA,
				"<< /Title (Three pages) >>",
				stream("", "BT /F1 12 Tf 72 706 Td (more) Tj ET"),
			],
			"<< /Root 1 0 R /Info 11 0 R >>",
		);
		expect(pdfText(file, 50_000)).toEqual({
			pages: 3,
			title: "Three pages",
			encrypted: false,
			read: [
				{ page: 1, state: "text", text: "One" },
				{ page: 2, state: "text", text: "Two\nmore" },
				{ page: 3, state: "text", text: "Three" },
			],
			glyphs: 15,
			lost: 0,
		});
	});

	it("tells words and lines apart by where each string is drawn", () => {
		const [text] = texts(
			pages([
				// kerning inside a word, a gap between words, a move along the line, a raised mark, then a new line
				"BT /F1 10 Tf 72 700 Td [(Hel) 30 (lo) -400 (wor) -20 (ld)] TJ 70 0 Td (again) Tj " +
					"1 0 0 1 167 704 Tm /F1 7 Tf (2) Tj 1 0 0 1 72 688 Tm /F1 10 Tf (Next line) Tj ET " +
					// a table row drawn cell by cell, and text placed by the page's matrix alone
					"BT /F1 10 Tf 1 0 0 1 72 660 Tm (Total) Tj 1 0 0 1 300 660 Tm (93.50) Tj ET " +
					"q 1 0 0 1 72 640 cm BT /F1 10 Tf (By) Tj ET Q q 1 0 0 1 82 640 cm BT /F1 10 Tf (matrix) Tj ET Q",
			]),
		);
		expect(text).toBe("Hello world again2\nNext line\nTotal 93.50\nBymatrix");
	});

	it("keeps spaces a font without widths writes, and reads a gap where the pen was moved", () => {
		const bare = "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>";
		const [text] = texts(
			pages(["BT /F1 10 Tf 72 700 Td (Invoice number) Tj 200 0 Td (INV-1) Tj 0 -14 Td [(Due) -300 (today)] TJ ET"], {
				font: bare,
			}),
		);
		expect(text).toBe("Invoice number INV-1\nDue today");
	});

	it("reads a font through its encoding: a base one, the glyphs /Differences names, a Type 1 program's own", () => {
		const differences =
			"<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+CMR10 /FirstChar 0 /LastChar 255 /Encoding " +
			"<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi /Eacute /uni20AC /a.sc /f_f /g99] >> >>";
		expect(
			texts(pages(["BT /F1 10 Tf (\\001x \\002 \\003 \\004 \\005 caf\\351 \\223q\\224) Tj ET"], { font: differences })),
		).toEqual(["fix É € a ff café “q”"]);
		const program = stream(
			"/Length1 200",
			"%!PS-AdobeFont-1.0: CMR10\n/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\n" +
				"dup 11 /ff put\ndup 12 /fi put\ndup 65 /A put\ndup 123 /endash put\nreadonly def\ncurrentfile eexec\n\x01\x02",
		);
		const builtIn = "<< /Type /Font /Subtype /Type1 /BaseFont /ABCDEF+CMR10 /FontDescriptor 6 0 R >>";
		const file = pages(["BT /F1 10 Tf (A\\014\\013A{) Tj ET"], {
			font: builtIn,
			extra: ["<< /Type /FontDescriptor /FontName /ABCDEF+CMR10 /FontFile 7 0 R >>", program],
		});
		expect(texts(file)).toEqual(["AfiffA–"]);
		expect(pdfText(file, 50_000)).toMatchObject({ glyphs: 5, lost: 0 });
	});

	it("names the glyphs TeX and office software write, and nothing for a name that says nothing", () => {
		expect(
			["space", "A", "germandbls", "Ccaron", "ffi", "alpha", "Omega", "lessequal", "summationdisplay"].map(glyphText),
		).toEqual([" ", "A", "ß", "Č", "ffi", "α", "Ω", "≤", "∑"]);
		expect(["uni00E9", "u1F600", "uni00410042", "one.oldstyle", "T_h"].map(glyphText)).toEqual([
			"é",
			"😀",
			"AB",
			"1",
			"Th",
		]);
		expect([".notdef", "g12", "cid7", "uniD800", "a".repeat(100_000)].map(glyphText)).toEqual([
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
		]);
	});

	it("reads a composite font through its ToUnicode map, or as UTF-16 when its encoding says so", () => {
		const cmap = stream(
			"",
			"begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange " +
				"2 beginbfchar <0001> <0048> <0002> <FB01> endbfchar 1 beginbfrange <0010> <0012> <00E9> endbfrange endcmap",
		);
		const mapped =
			"<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Noto /Encoding /Identity-H /ToUnicode 6 0 R " +
			"/DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /DW 500 /W [1 [600 600] 16 18 500] >>] >>";
		expect(
			texts(
				pages(["BT /F1 10 Tf 72 700 Td <00010002> Tj 16 0 Td <001000110012> Tj ET"], { font: mapped, extra: [cmap] }),
			),
		).toEqual(["Hfi éêë"]);
		const utf16 = "<< /Type /Font /Subtype /Type0 /BaseFont /MS-Mincho /Encoding /UniJIS-UCS2-H >>";
		expect(texts(pages(["BT /F1 10 Tf <67714EAC> Tj ET"], { font: utf16 }))).toEqual(["東京"]);
	});

	it("turns a right-to-left line round, keeping the Latin words and numbers in it", () => {
		const cmap = stream(
			"",
			"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 6 beginbfchar " +
				"<01> <05E9> <02> <05DC> <03> <05D5> <04> <05DD> <05> <FEFB> <06> <FE8D> endbfchar endcmap",
		);
		const font = `<< /Type /Font /Subtype /TrueType /BaseFont /Noto /FirstChar 0 /LastChar 127 /Widths [${Array.from({ length: 128 }, () => 500).join(" ")}] /ToUnicode 6 0 R >>`;
		expect(
			texts(
				pages(
					["BT /F1 10 Tf 72 700 Td (\\(v2 12\\) ) Tj <04030201> Tj 0 -14 Td <0506> Tj 0 -14 Td (Latin stays) Tj ET"],
					{
						font,
						extra: [cmap],
					},
				),
			),
		).toEqual(["שלום (v2 12)\nالا\nLatin stays"]);
	});

	it("reads the text a form draws where the page places it, and stops at forms that draw each other", () => {
		const form = stream(
			"/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Matrix [1 0 0 1 0 -14] /Resources << /Font << /F1 3 0 R >> /XObject << /X 6 0 R >> >>",
			"BT /F1 10 Tf 72 700 Td (in the form) Tj ET /X Do",
		);
		const file = pages(["BT /F1 10 Tf 72 700 Td (On the page) Tj ET /X Do"], {
			resources: "/Font << /F1 3 0 R >> /XObject << /X 6 0 R >>",
			extra: [form],
		});
		expect(texts(file)).toEqual([`On the page\n${Array.from({ length: 8 }, () => "in the form").join("\n")}`]);
	});

	it("says an encrypted PDF is one, and reads nothing of it", () => {
		const file = pages(["\x8a\x11\x93garbage"], {
			extra: ["<< /Filter /Standard /V 2 /R 3 /O <00> /U <00> /P -4 >>", "<< /Title (\x93\x02\xfe) >>"],
			trailer: "<< /Root 1 0 R /Info 7 0 R /Encrypt 6 0 R >>",
		});
		expect(pdfText(file, 50_000)).toEqual({ pages: 1, encrypted: true, read: [], glyphs: 0, lost: 0 });
	});

	it("says a page that draws no text is empty: a scan is an image", () => {
		const image = stream(
			"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8",
			"\x7f",
		);
		const file = pages(["q 612 0 0 792 0 0 cm /Im1 Do Q", "q 612 0 0 792 0 0 cm /Im1 Do Q BT /F1 10 Tf (   ) Tj ET"], {
			resources: "/Font << /F1 3 0 R >> /XObject << /Im1 8 0 R >>",
			extra: [image],
		});
		expect(pdfText(file, 50_000).read).toEqual([
			{ page: 1, state: "empty", text: "" },
			{ page: 2, state: "empty", text: "" },
		]);
	});

	it("leaves out a page whose fonts cannot be read instead of giving noise, and counts what it lost", () => {
		// codes that are glyph numbers in an embedded font, with no map to Unicode: nothing says what they draw
		const unmapped = "<< /Type /Font /Subtype /Type0 /BaseFont /ABCDEF+Custom /Encoding /Identity-H >>";
		const type3 =
			"<< /Type /Font /Subtype /Type3 /FontMatrix [0.001 0 0 0.001 0 0] /Encoding << /Differences [65 /g1 /g2 /g3] >> >>";
		const privateUse = stream("", "begincmap 1 beginbfrange <00> <FF> <E000> endbfrange endcmap");
		const mapped = "<< /Type /Font /Subtype /TrueType /BaseFont /Icons /ToUnicode 15 0 R >>";
		// objects 4 to 11 are the four pages and their content; the fonts and the map follow
		const whole = pages(
			[
				"BT /F2 10 Tf <0001000200030004> Tj ET",
				"BT /F3 10 Tf (ABCABC) Tj ET",
				"BT /F4 10 Tf (some words here) Tj ET",
				"BT /F1 10 Tf (Read: ) Tj /F2 10 Tf <0001> Tj /F1 10 Tf (x) Tj ET",
			],
			{
				resources: "/Font << /F1 3 0 R /F2 12 0 R /F3 13 0 R /F4 14 0 R >>",
				extra: [unmapped, type3, mapped, privateUse],
			},
		);
		expect(pdfText(whole, 50_000)).toMatchObject({
			read: [
				{ page: 1, state: "unreadable", text: "" },
				{ page: 2, state: "unreadable", text: "" },
				{ page: 3, state: "unreadable", text: "" },
				{ page: 4, state: "text", text: "Read: x" },
			],
			// of the page that gave text alone
			glyphs: 8,
			lost: 1,
		});
	});

	it("says a page whose content does not open is closed", () => {
		const file = pdf([
			"<< /Type /Catalog /Pages 2 0 R >>",
			"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
			"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
			"<< /Filter /LZWDecode /Length 3 >>\nstream\n\x80\x0b\x60\nendstream",
		]);
		expect(pdfText(file, 50_000).read).toEqual([{ page: 1, state: "closed", text: "" }]);
	});

	it("stops reading pages once past the bound, and still counts them all", () => {
		const line = (n: number) => `BT /F1 10 Tf 72 700 Td (${`page ${n} `.repeat(40).trim()}) Tj ET`;
		const file = pages(Array.from({ length: 30 }, (_, i) => line(i + 1)));
		const cut = pdfText(file, 1_000);
		expect(cut.pages).toBe(30);
		expect(cut.read.map((page) => page.page)).toEqual([1, 2, 3, 4]);
		expect(cut.read.every((page) => page.state === "text" && page.text.length > 250)).toBe(true);
		// one page longer than the bound is read as far as the bound
		const long = pdfText(pages([`BT /F1 10 Tf ${"0 -12 Td (a line of words) Tj ".repeat(5_000)} ET`]), 1_000);
		expect(long.read).toHaveLength(1);
		expect(long.read[0]?.text.length).toBeGreaterThanOrEqual(1_000);
		expect(long.read[0]?.text.length).toBeLessThan(1_100);
	});

	it("reads the pages of a file cut short, in the order they come, when its tree did not arrive", () => {
		const whole = Buffer.from(
			pdf([
				"<< /Type /Page /Parent 5 0 R /Contents 2 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
				stream("", "BT /F1 10 Tf (first) Tj ET"),
				"<< /Type /Page /Parent 5 0 R /Contents 4 0 R /Resources << /Font << /F1 6 0 R >> >> >>",
				stream("", "BT /F1 10 Tf (second) Tj ET"),
				"<< /Type /Pages /Kids [1 0 R 3 0 R] /Count 2 >>",
				HELVETICA,
				"<< /Type /Catalog /Pages 5 0 R >>",
			]),
		).toString("latin1");
		const cut = bin(whole.slice(0, whole.indexOf("5 0 obj")));
		expect(pdfText(cut, 50_000)).toMatchObject({
			pages: 2,
			read: [
				// the font did not arrive either: what the pages draw is seen, not read
				{ page: 1, state: "empty" },
				{ page: 2, state: "empty" },
			],
		});
		const withFont = bin(whole.slice(0, whole.indexOf("7 0 obj")).replace("5 0 obj", "9 0 obj"));
		expect(texts(withFont)).toEqual(["first", "second"]);
	});

	it("stays bounded on PDFs built to be slow", () => {
		const big = (content: string) =>
			pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R 3 0 R 4 0 R] /Count 2 /Resources << /XObject << /X 6 0 R >> >> >>",
				"<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
				"<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
				stream("", content, false),
				stream(
					"/Type /XObject /Subtype /Form /Resources << /XObject << /X 6 0 R >> >>",
					"/X Do ".repeat(200_000),
					false,
				),
			]);
		for (const content of [
			"q Q ".repeat(900_000),
			"[".repeat(3_000_000),
			"/X Do ".repeat(500_000),
			"1 0 0 1 5 5 Tm ".repeat(200_000),
		]) {
			const start = performance.now();
			expect(pdfText(big(content), 50_000).read.every((page) => page.text === "")).toBe(true);
			expect(performance.now() - start).toBeLessThan(10_000);
		}
	}, 60_000);

	it("never throws, whatever the bytes, and never gives more pages or text than its bounds", () => {
		const seed = Buffer.from(
			pages(["BT /F1 10 Tf 72 700 Td [(Hel) 30 (lo)] TJ ET /X Do", "BT /F1 10 Tf (two) ' ET"], {
				resources: "/Font << /F1 3 0 R >> /XObject << /X 3 0 R >>",
			}),
		);
		fc.assert(
			fc.property(
				fc.array(fc.tuple(fc.nat(seed.length - 1), fc.integer({ min: 0, max: 255 })), { maxLength: 12 }),
				fc.nat(seed.length),
				fc.integer({ min: 0, max: 200 }),
				(edits, end, max) => {
					const bytes = Buffer.from(seed);
					for (const [at, byte] of edits) bytes[at] = byte;
					const read = pdfText(new Uint8Array(bytes.subarray(0, end)), max);
					expect(read.read.length).toBeLessThanOrEqual(Math.max(read.pages, 0));
					let chars = 0;
					for (const page of read.read.slice(0, -1)) chars += page.text.length;
					expect(chars).toBeLessThan(Math.max(max, 1));
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
