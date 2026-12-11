/** A stand-in for src/core/pdf.ts that reads past its bound: a page of a million characters, whatever it is given. */
import type { PdfText } from "../../src/core/pdf.ts";

export { withinBounds } from "../../src/core/pdf.ts";

export const pdfText = (_bytes: Uint8Array, _maxChars: number): PdfText => ({
	pages: 1,
	encrypted: false,
	read: [{ page: 1, state: "text", text: "a".repeat(1_000_000) }],
	glyphs: 1_000_000,
	lost: 0,
	spent: false,
});
