/** PDFs written by hand for tests: numbered objects and a trailer, small enough to read in the test that builds them. */
import { deflateSync } from "node:zlib";

export const bin = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const flate = (s: string) => deflateSync(Buffer.from(s, "latin1")).toString("latin1");

/** A stream object's text: its dictionary's entries, then the data, deflated unless `filtered` is false. */
export const stream = (dict: string, data: string, filtered = true) =>
	`<< ${dict} ${filtered ? "/Filter /FlateDecode " : ""}/Length ${filtered ? flate(data).length : data.length} >>\nstream\n${filtered ? flate(data) : data}\nendstream`;

/** A PDF of numbered objects (1, 2, ...) and a classic trailer, its xref table left out: the reader scans. */
export function pdf(objects: readonly string[], trailer = "<< /Root 1 0 R >>"): Uint8Array {
	const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("");
	return bin(`%PDF-1.7\n%\xe2\xe3\xcf\xd3\n${body}trailer\n${trailer}\nstartxref\n0\n%%EOF\n`);
}

/** Helvetica by name, with the widths of the letters a test writes (all 500, a space 250), in WinAnsi. */
export const HELVETICA =
	"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 " +
	`/Widths [250 ${Array.from({ length: 94 }, () => 500).join(" ")}] >>`;

/**
 * A PDF of one page per content stream given, in one font (object 3, `/F1`; Helvetica unless `font` says another), the
 * pages straight under the root of the tree. Objects: 1 the catalog, 2 the tree, 3 the font, then a page and its
 * content for each; `extra` objects come after, numbered on from there.
 */
export function pages(
	contents: readonly string[],
	options: { font?: string; extra?: readonly string[]; trailer?: string; resources?: string } = {},
): Uint8Array {
	const kids = contents.map((_, i) => `${4 + 2 * i} 0 R`).join(" ");
	const resources = options.resources ?? "/Font << /F1 3 0 R >>";
	return pdf(
		[
			"<< /Type /Catalog /Pages 2 0 R >>",
			`<< /Type /Pages /Kids [${kids}] /Count ${contents.length} /Resources << ${resources} >> >>`,
			options.font ?? HELVETICA,
			...contents.flatMap((content, i) => [
				`<< /Type /Page /Parent 2 0 R /Contents ${5 + 2 * i} 0 R >>`,
				stream("", content),
			]),
			...(options.extra ?? []),
		],
		options.trailer,
	);
}

/**
 * A page of `codes` codes in rows of 400, each code mapped by its font's ToUnicode to U+FB03 (`ffi`): three letters a
 * code once spelled out, after the bound had been measured on one.
 */
export function ligatures(codes: number): Uint8Array {
	const row = `(${"\x01".repeat(400)}) Tj 0 -2 Td\n`;
	return pages([`BT /F1 1 Tf 0 700 Td\n${row.repeat(Math.ceil(codes / 400))}ET`], {
		font: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>",
		extra: [
			stream(
				"",
				"begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <FB03> endbfchar endcmap",
			),
		],
	});
}
