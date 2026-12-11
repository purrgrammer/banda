/**
 * A PDF's text, every page (src/core/pdf.ts): pages in order with what each inherits, words and lines told apart by
 * where strings are drawn, each font read through its map to Unicode or its encoding, and a page that gives no text
 * said for what it is (no text drawn, fonts that cannot be read, content that does not open) instead of noise. Bounded
 * in what it reads and in time, and it never throws.
 */
import { constants, deflateSync } from "node:zlib";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pdfText, withinBounds } from "../src/core/pdf.ts";
import { glyphText } from "../src/core/pdf-glyphs.ts";
import { bin, HELVETICA, ligatures, pages, pdf, stream } from "./fixtures/pdf.ts";
import { pbtRuns } from "./pbt.ts";

const texts = (file: Uint8Array, max = 50_000) => pdfText(file, max).read.map((page) => page.text);
/**
 * A wall-clock guard against catastrophe only: the readings here take under a second on a Mac and twice that on a
 * shared CI runner, and what bounds them is the work they are paid, which the tests assert.
 */
const CATASTROPHE_MS = 10_000;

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
			spent: false,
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
		expect(pdfText(file, 50_000)).toEqual({ pages: 1, encrypted: true, read: [], glyphs: 0, lost: 0, spent: false });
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
		expect(cut.read.every((page) => page.state === "text")).toBe(true);
		// the page that reaches the bound is read as far as the bound, inside the string that reaches it
		expect(cut.read.slice(0, -1).every((page) => page.text.length > 250)).toBe(true);
		expect(cut.read.reduce((chars, page) => chars + page.text.length + 1, 0)).toBeLessThanOrEqual(1_001);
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
			// a guard against catastrophe only, not a measure: what bounds the reading is its work, and a shared CI
			// runner takes twice a Mac's time
			expect(performance.now() - start).toBeLessThan(CATASTROPHE_MS);
		}
	}, 60_000);

	describe("costs what its budget allows, on files built to be slow", () => {
		/**
		 * `read`, and what it gives, with a guard against catastrophe only. What each test asserts of the reading (the
		 * text, `spent`, what the work left reached) is what holds it; where only a clock can see a regression (a number
		 * pattern that backtracks: 26 s here) it is far past the guard.
		 */
		const quick = <T>(read: () => T): T => {
			const start = performance.now();
			const result = read();
			expect(performance.now() - start).toBeLessThan(CATASTROPHE_MS);
			return result;
		};

		it("reads a long word as no number without a pattern that backtracks over it", () => {
			// a run of digits ending in a letter once took the number pattern time quadratic in its length: 26 s here,
			// past any guard a slow runner needs
			const digits = pages([`BT /F1 12 Tf 72 700 Td (hello) Tj ET\n${"1".repeat(300_000)}x`]);
			expect(quick(() => texts(digits))).toEqual(["hello"]);
			// the same inside trailers, each once lexed from a window of its own
			const trailers = bin(`%PDF-1.7\n${"trailer<</A ".repeat(20)}${"1".repeat(30_000)}x>>\n`);
			expect(quick(() => pdfText(trailers, 50_000))).toMatchObject({ pages: 0, read: [] });
		});

		it("pays for a form each time it is drawn, by what it holds, not by its values", () => {
			// one array of 1.9 million numbers counted as a single value, lexed again for each of 100 Do: 15 s here
			const file = pages([`${"/X Do\n".repeat(100)}BT /F1 12 Tf 72 700 Td (after) Tj ET`], {
				resources: "/Font << /F1 3 0 R >> /XObject << /X 6 0 R >>",
				extra: [stream("/Type /XObject /Subtype /Form /BBox [0 0 1 1]", `[${"0 ".repeat(1_900_000)}] pop\n`)],
			});
			const read = quick(() => pdfText(file, 50_000));
			// the page's budget went to the form; the file's has room for the pages after it
			expect(read.read).toHaveLength(1);
			expect(read.spent).toBe(false);
			// a form small enough to keep its instructions is paid for again each time they are drawn: 200 draws of
			// 100,000 `q Q` are 80 million characters' work, past a page's, so "end" is not reached; drawn free once
			// kept, it was
			const kept = pages([`${"/X Do\n".repeat(200)}BT /F1 12 Tf 72 700 Td (end) Tj ET`], {
				resources: "/Font << /F1 3 0 R >> /XObject << /X 6 0 R >>",
				extra: [stream("/Type /XObject /Subtype /Form /BBox [0 0 1 1]", "q Q ".repeat(100_000))],
			});
			expect(quick(() => texts(kept))).toEqual([""]);
		});

		it("draws a small form many times, and every time it says what it says", () => {
			const file = pages(["/X Do 0 -20 Td /X Do 0 -20 Td /X Do"], {
				resources: "/Font << /F1 3 0 R >> /XObject << /X 6 0 R >>",
				extra: [
					stream(
						"/Type /XObject /Subtype /Form /Resources << /Font << /F1 3 0 R >> >>",
						"BT /F1 12 Tf 72 700 Td (stamp) Tj ET",
					),
				],
			});
			expect(texts(file)).toEqual(["stamp\nstamp\nstamp"]);
		});

		it("reads a ToUnicode many fonts share once, and every font reads through it", () => {
			// 400 fonts naming one CMap of 16 ranges over every two-byte code: 5.6 s and 1.6 GB here, each font
			// expanding it again
			const fonts = 400;
			const cmap = `begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 16 beginbfrange ${Array.from(
				{ length: 16 },
				() => "<0000> <FFFF> <0000>",
			).join(" ")} endbfrange endcmap`;
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				`<< /Type /Page /Parent 2 0 R /Resources << /Font << ${Array.from(
					{ length: fonts },
					(_, i) => `/F${i} ${6 + i} 0 R`,
				).join(" ")} >> >> /Contents 4 0 R >>`,
				stream("", `BT ${Array.from({ length: fonts }, (_, i) => `/F${i} 12 Tf <0041> Tj`).join(" ")} ET`),
				stream("", cmap),
				...Array.from(
					{ length: fonts },
					() => "<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 5 0 R /DescendantFonts [] >>",
				),
			]);
			expect(quick(() => texts(file))).toEqual(["A".repeat(fonts)]);
		});

		it("reads only the widths of a font's 256 codes, and no name longer than a PDF writes, however many fonts share them", () => {
			/**
			 * `pages` pages of `fonts` simple fonts each, every font its own object and all sharing object 3, each set in
			 * turn, the last on each page drawing "A".
			 */
			const shared = (pages: number, fonts: number, font: string, sharedObject: string) =>
				pdf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					`<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, p) => `${5 + p} 0 R`).join(" ")}] /Count ${pages} >>`,
					sharedObject,
					stream("", `BT ${Array.from({ length: fonts }, (_, i) => `/F${i} 12 Tf`).join(" ")} (A) Tj ET`),
					...Array.from(
						{ length: pages },
						(_, p) =>
							`<< /Type /Page /Parent 2 0 R /Resources << /Font << ${Array.from(
								{ length: fonts },
								(_, i) => `/F${i} ${5 + pages + p * fonts + i} 0 R`,
							).join(" ")} >> >> /Contents 4 0 R >>`,
					),
					...Array.from({ length: pages * fonts }, () => font),
				]);
			// 3,000 fonts whose /Widths of a million entries starts a billion codes below 0, each walking all of it: 2 s
			// here. The walk was never charged as work, so only a clock sees it, and this one is under the guard
			const widths = shared(
				1,
				3_000,
				"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar -1000000000 /Widths 3 0 R >>",
				`[${"0 ".repeat(1_000_000)}]`,
			);
			expect(quick(() => texts(widths))).toEqual(["A"]);
			// a name past the 127 bytes a PDF may write names nothing: not the Symbol font its first letters spell, whose
			// encoding would leave "A" unread, and no pattern runs over it for each of the fonts that share it
			const symbol = shared(1, 1, "<< /Type /Font /Subtype /Type1 /BaseFont 3 0 R >>", `/Symbol${"A".repeat(200)}`);
			expect(texts(symbol)).toEqual(["A"]);
			expect(texts(shared(1, 1, "<< /Type /Font /Subtype /Type1 /BaseFont 3 0 R >>", "/Symbol"))).toEqual([""]);
			const named = shared(1, 5_000, "<< /Type /Font /Subtype /Type1 /BaseFont 3 0 R >>", `/${"A".repeat(3_900_000)}`);
			expect(quick(() => texts(named))).toEqual(["A"]);
		});

		it("pays for what a stream inflates past its ceiling, so one named many times is inflated a few times", () => {
			// one stream that inflates past 4 MB, named 4,096 times in a page's contents: inflated each time, and paid
			// only for its compressed bytes, it took 1.1 s here
			const bomb = deflateSync(Buffer.alloc(4 * 1024 * 1024 + 4096)).toString("latin1");
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
				`[${"5 0 R ".repeat(4_096)}]`,
				`<< /Filter /FlateDecode /Length ${bomb.length} >>\nstream\n${bomb}\nendstream`,
			]);
			// the bomb spends what the file may inflate before the page opens: the reading stops there and says so
			expect(pdfText(file, 50_000)).toMatchObject({ read: [], spent: true });
			// the same with a stream that inflates almost 4 MB and then breaks on a block that is no block: 1 s here
			const broken = `${deflateSync(Buffer.alloc(4 * 1024 * 1024 - 1024), { finishFlush: constants.Z_SYNC_FLUSH }).toString("latin1")}\x07\xff\xff`;
			const corrupt = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
				`[${"5 0 R ".repeat(4_096)}]`,
				`<< /Filter /FlateDecode /Length ${broken.length} >>\nstream\n${broken}\nendstream`,
			]);
			expect(pdfText(corrupt, 50_000)).toMatchObject({ read: [], spent: true });
			// what holds the charge, not a clock: eight of each before a good stream on one page. Paid for, four spend
			// what the file may inflate and the good one does not open; paid only their compressed bytes, it does
			for (const failing of [bomb, broken]) {
				const before = pdf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					"<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 7 0 R >> >> >>",
					"<< /Type /Page /Parent 2 0 R /Contents [5 0 R 5 0 R 5 0 R 5 0 R 5 0 R 5 0 R 5 0 R 5 0 R 6 0 R] >>",
					"null",
					`<< /Filter /FlateDecode /Length ${failing.length} >>\nstream\n${failing}\nendstream`,
					stream("", "BT /F1 12 Tf 72 700 Td (fine) Tj ET", false),
					HELVETICA,
				]);
				expect(pdfText(before, 50_000)).toMatchObject({ read: [], spent: true });
			}
		});

		it("holds what ToUnicode maps keep in memory to a bound a file, past which a map keeps no more codes", () => {
			// nine fonts, each its own map of every two-byte code: 590,000 entries, and 40 fonts of such maps once held
			// 476 MB through the file preview. The first seven fit what maps may hold; the eighth keeps the codes below
			// half its range; the ninth none
			const fonts = 9;
			const cmap = (i: number) =>
				stream(
					"",
					`begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <4E00> endbfrange endcmap${" ".repeat(i)}`,
				);
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				`<< /Type /Page /Parent 2 0 R /Resources << /Font << ${Array.from(
					{ length: fonts },
					(_, i) => `/F${i} ${5 + i} 0 R`,
				).join(" ")} >> >> /Contents 4 0 R >>`,
				stream("", `BT ${Array.from({ length: fonts }, (_, i) => `/F${i} 12 Tf <F000> Tj`).join(" ")} ET`),
				...Array.from(
					{ length: fonts },
					(_, i) =>
						`<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode ${5 + fonts + i} 0 R /DescendantFonts [] >>`,
				),
				...Array.from({ length: fonts }, (_, i) => cmap(i)),
			]);
			const read = pdfText(file, 50_000);
			expect(read.read[0]?.text).toBe("\u3e00".repeat(7));
			expect(read.lost).toBe(2);
		});

		it("reads a stream whose only fault is its checksum as the good one it is", () => {
			// ten pages, each content stream deflated whole and right but for a wrong Adler-32 at its end. Before the
			// checksum was left unread, each was charged as a stream that broke part way: four of them spent what the
			// file may inflate, and the rest came out closed
			const content = (n: number) =>
				`BT /F1 12 Tf 72 700 Td (page ${n}) Tj ET\n% ${Array.from({ length: 3_000 }, (_, i) => ((i * 7919 + n * 104_729) % 1_000_003).toString(36)).join(" ")}`;
			const deflated = (data: string, wrong: boolean) => {
				const bytes = deflateSync(Buffer.from(data, "latin1"));
				if (wrong) bytes[bytes.length - 1] ^= 0xff;
				return bytes.toString("latin1");
			};
			const file = (wrong: boolean) =>
				pdf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					`<< /Type /Pages /Kids [${Array.from({ length: 10 }, (_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count 10 /Resources << /Font << /F1 3 0 R >> >> >>`,
					HELVETICA,
					...Array.from({ length: 10 }, (_, i) => {
						const data = deflated(content(i + 1), wrong);
						return [
							`<< /Type /Page /Parent 2 0 R /Contents ${5 + 2 * i} 0 R >>`,
							`<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data}\nendstream`,
						];
					}).flat(),
				]);
			expect(deflated(content(1), false).length).toBeGreaterThan(4_096);
			const good = pdfText(file(false), 50_000);
			expect(good.read.map((page) => page.text)).toEqual(Array.from({ length: 10 }, (_, i) => `page ${i + 1}`));
			expect(pdfText(file(true), 50_000)).toEqual(good);
		});

		it("reads a stream with no zlib header as before: one with nothing in it is empty, one not zlib's is closed", () => {
			const page = (data: string) =>
				pdf([
					"<< /Type /Catalog /Pages 2 0 R >>",
					"<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << /Font << /F1 5 0 R >> >> >>",
					"<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>",
					`<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data}\nendstream`,
					HELVETICA,
				]);
			// nothing, or one byte: a page that draws nothing, as zlib read it
			expect(pdfText(page(""), 50_000).read).toEqual([{ page: 1, state: "empty", text: "" }]);
			expect(pdfText(page("x"), 50_000).read).toEqual([{ page: 1, state: "empty", text: "" }]);
			// good deflate data behind a header that is not zlib's (another method, a wrong check, a preset dictionary
			// it does not carry) is not read, as zlib would not read it: never inflated raw into text
			const data = deflateSync(Buffer.from("BT /F1 12 Tf 72 700 Td (hidden) Tj ET", "latin1")).toString("latin1");
			const headed = (cmf: number, flg: number) => String.fromCharCode(cmf, flg) + data.slice(2);
			const check = (cmf: number, flg: number) => flg + ((31 - ((cmf * 256 + flg) % 31)) % 31);
			expect(pdfText(page(headed(0x78, check(0x78, 0x80))), 50_000).read[0]?.text).toBe("hidden");
			for (const [cmf, flg] of [
				[0x77, check(0x77, 0x80)],
				[0x78, check(0x78, 0x80) + 1],
				[0x78, check(0x78, 0xa0)],
				[0x88, check(0x88, 0x80)],
			] as const)
				expect(pdfText(page(headed(cmf, flg)), 50_000).read).toEqual([{ page: 1, state: "closed", text: "" }]);
		});

		it("says reading stopped when streams that break part way spent what a file may inflate", () => {
			// six pages: the first reads, the next four each a stream that inflates almost 4 MB and then breaks, each
			// charged the most it could have inflated. The fourth spends the last of the 16 MB: the reading stops there
			// and says so, not giving it and the page after as closed
			const broken = `${deflateSync(Buffer.alloc(4 * 1024 * 1024 - 1024), { finishFlush: constants.Z_SYNC_FLUSH }).toString("latin1")}\x07\xff\xff`;
			const good = stream("", "BT /F1 12 Tf 72 700 Td (fine) Tj ET");
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				`<< /Type /Pages /Kids [${Array.from({ length: 6 }, (_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count 6 /Resources << /Font << /F1 3 0 R >> >> >>`,
				HELVETICA,
				...Array.from({ length: 6 }, (_, i) => [
					`<< /Type /Page /Parent 2 0 R /Contents ${5 + 2 * i} 0 R >>`,
					i === 0 || i === 5
						? good
						: `<< /Filter /FlateDecode /Length ${broken.length} >>\nstream\n${broken}\nendstream`,
				]).flat(),
			]);
			const read = pdfText(file, 50_000);
			expect(read.read).toEqual([
				{ page: 1, state: "text", text: "fine" },
				{ page: 2, state: "closed", text: "" },
				{ page: 3, state: "closed", text: "" },
				{ page: 4, state: "closed", text: "" },
			]);
			expect(read.spent).toBe(true);
			expect(read.pages).toBe(6);
		});

		it("reads widths many composite fonts share once", () => {
			const fonts = 2_000;
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				`<< /Type /Page /Parent 2 0 R /Resources << /Font << ${Array.from(
					{ length: fonts },
					(_, i) => `/F${i} ${7 + i} 0 R`,
				).join(" ")} >> >> /Contents 4 0 R >>`,
				stream("", `BT ${Array.from({ length: fonts }, (_, i) => `/F${i} 12 Tf <0041> Tj`).join(" ")} ET`),
				"[0 65535 500]",
				"<< /W 5 0 R >>",
				...Array.from(
					{ length: fonts },
					() => "<< /Type /Font /Subtype /Type0 /Encoding /Identity-UCS2-H /DescendantFonts [6 0 R] >>",
				),
			]);
			expect(quick(() => texts(file))).toEqual(["A".repeat(fonts)]);
		});

		it("gives a code no more text than a character's few, pays for what a string shows, and stops it at the bound", () => {
			/** A font whose ToUnicode map gives code 01 `units` (UTF-16BE hex) and nothing else, as object 3. */
			const mapped = (units: string, contents: readonly string[]) =>
				pages(contents, {
					font: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode ${4 + 2 * contents.length} 0 R >>`,
					extra: [
						stream(
							"",
							`begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <${units}> endbfchar endcmap`,
						),
					],
				});
			// a code that names a thousand letters gives the first 32
			expect(texts(mapped("0061".repeat(1_000), ["BT /F1 12 Tf (\x01) Tj ET"]))).toEqual(["a".repeat(32)]);
			// one string of 3,100 such codes, a hundred thousand letters, stops at the bound inside it: it gave 3.1
			// million here, and from a code worth 170,000 letters, 527 million
			const long = mapped("0061".repeat(170_000), [`BT /F1 1 Tf 0 0 Td (${"\x01".repeat(3_100)}) Tj ET`]);
			const read = quick(() => pdfText(long, 50_000));
			expect(read.read[0]?.text).toBe("a".repeat(50_000));
			// two thousand pages, each showing two codes worth half a million spaces: 2.8 s here, the spaces made and
			// thrown away on every page without being paid for
			const spaces = mapped(
				"0020".repeat(500_000),
				Array.from({ length: 2_000 }, () => "BT /F1 1 Tf (\x01\x01) Tj ET"),
			);
			expect(quick(() => pdfText(spaces, 50_000)).read.every((page) => page.state === "empty")).toBe(true);
		});

		it("holds the bound on the text as spelled out, a ligature's letters counted, never half a pair", () => {
			// 60,000 codes of U+FB03 once gave 149,755 characters for a bound of 50,000: spelled out after the bound
			const read = pdfText(ligatures(60_000), 50_000);
			expect(read.read[0]?.text.length).toBeLessThanOrEqual(50_000);
			expect(read.read[0]?.text.startsWith("ffiffi")).toBe(true);
			expect(withinBounds(read, 50_000)).toBe(true);
			fc.assert(
				fc.property(fc.integer({ min: 1, max: 3_000 }), fc.integer({ min: 0, max: 2_000 }), (codes, max) => {
					const text = pdfText(ligatures(codes), max);
					expect(text.read.reduce((chars, page) => chars + page.text.length, 0)).toBeLessThanOrEqual(max);
					expect(withinBounds(text, max)).toBe(true);
				}),
				{ numRuns: pbtRuns(30) },
			);
			// a pair a font's map names is kept whole or left out where the bound falls
			const pairs = pages(["BT /F1 1 Tf (\x01\x01\x01) Tj ET"], {
				font: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
				extra: [
					stream(
						"",
						"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <D835DC00> endbfchar endcmap",
					),
				],
			});
			expect(pdfText(pairs, 5).read[0]?.text).toBe("\u{1d400}\u{1d400}");
		});

		it("pays for the spaces a string makes, and for a shared encoding once, as the work it is", () => {
			// 8,000 strings of 50 codes, each code 32 spaces by its font's map: 13 million characters made from 530
			// thousand lexed, more than a page's work. Paid for, the page's work runs out before "end" is drawn; it
			// did not when only what was lexed was paid for
			const spaces = pages(
				[`BT /F1 1 Tf 0 700 Td ${`(${"\x01".repeat(50)}) Tj 0 -1 Td\n`.repeat(8_000)}/F2 1 Tf (end) Tj ET`],
				{
					resources: "/Font << /F1 3 0 R /F2 7 0 R >>",
					font: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
					extra: [
						stream(
							"",
							`begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <${"0020".repeat(32)}> endbfchar endcmap`,
						),
						HELVETICA,
					],
				},
			);
			expect(texts(spaces)).toEqual([""]);
			// 4,000 fonts naming one encoding of 2,048 /Differences: read once, the page has the work left to draw "A"
			// in the last font; read for each font, as each one's own, it would run out first
			const fonts = 4_000;
			const shared = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				`<< /Type /Page /Parent 2 0 R /Resources << /Font << ${Array.from(
					{ length: fonts },
					(_, i) => `/F${i} ${6 + i} 0 R`,
				).join(" ")} >> >> /Contents 4 0 R >>`,
				stream("", `BT ${Array.from({ length: fonts }, (_, i) => `/F${i} 12 Tf`).join(" ")} 72 700 Td (A) Tj ET`),
				`<< /Differences [200 ${"/a ".repeat(2_047)}] >>`,
				...Array.from(
					{ length: fonts },
					() => "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding 5 0 R >>",
				),
			]);
			expect(texts(shared)).toEqual(["A"]);
		});

		it("pays for a line put in reading order as long as it came out", () => {
			// 2,000 lines of 400 codes, each U+FDFA, which reading order spells as 18 letters: 14 million characters out
			// of 830 thousand lexed. Paid for as they come out, the page's work runs out before "end"; it did not when
			// only the line as drawn was paid for
			const file = pages(
				[`BT /F1 1 Tf 0 700 Td ${`(${"\x01".repeat(400)}) Tj 0 -1 Td\n`.repeat(2_000)}/F2 1 Tf (end) Tj ET`],
				{
					resources: "/Font << /F1 3 0 R /F2 7 0 R >>",
					font: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
					extra: [
						stream(
							"",
							"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <FDFA> endbfchar endcmap",
						),
						HELVETICA,
					],
				},
			);
			const text = pdfText(file, 30_000_000).read[0]?.text ?? "";
			expect(text.startsWith("\ufdfa".normalize("NFKC"))).toBe(true);
			expect(text.endsWith("end")).toBe(false);
		});

		it("holds a reading to its bounds exactly, its pages' text and its title each", () => {
			const reading = (chars: number, title = "") => ({
				pages: 1,
				...(title ? { title } : {}),
				encrypted: false,
				read: [{ page: 1, state: "text" as const, text: "a".repeat(chars) }],
				glyphs: chars,
				lost: 0,
				spent: false,
			});
			expect(withinBounds(reading(50_000, "t".repeat(400)), 50_000)).toBe(true);
			// a character past the bound, or a title past a line, is a reading past its bounds: no slack hides one
			expect(withinBounds(reading(50_001), 50_000)).toBe(false);
			expect(withinBounds(reading(50_400), 50_000)).toBe(false);
			expect(withinBounds(reading(10, "t".repeat(401)), 50_000)).toBe(false);
		});

		it("stops a shown array at the bound, and builds a line without reading it back", () => {
			// a TJ of 440 thousand strings, each read back from the line as it grew: 17 s here
			const file = pages([`BT /F1 1 Tf [${"(a) -300 ".repeat(440_000)}] TJ ET`]);
			const read = quick(() => pdfText(file, 50_000));
			expect(read.read[0]?.text.length).toBeLessThanOrEqual(50_001);
		});

		it("stops at the work a file may cost and says the pages after it were not read", () => {
			// forty pages, each spending its share on a form drawn over and over
			const file = pdf([
				"<< /Type /Catalog /Pages 2 0 R >>",
				`<< /Type /Pages /Kids [${Array.from({ length: 40 }, (_, i) => `${4 + i} 0 R`).join(" ")}] /Count 40 /Resources << /XObject << /X 3 0 R >> >> >>`,
				stream("/Type /XObject /Subtype /Form", "q Q ".repeat(1_000_000)),
				...Array.from({ length: 40 }, () => "<< /Type /Page /Parent 2 0 R /Contents 44 0 R >>"),
				stream("", "/X Do /X Do /X Do /X Do"),
			]);
			const read = quick(() => pdfText(file, 50_000));
			expect(read.spent).toBe(true);
			expect(read.read.length).toBeGreaterThan(0);
			expect(read.read.length).toBeLessThan(40);
			expect(read.pages).toBe(40);
		});
	});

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
					// the page that reaches the bound included, cut inside the string that reaches it
					let chars = 0;
					for (const page of read.read) chars += page.text.length;
					expect(chars).toBeLessThanOrEqual(max);
					expect(withinBounds(read, max)).toBe(true);
				},
			),
			{ numRuns: pbtRuns(200) },
		);
	});
});
