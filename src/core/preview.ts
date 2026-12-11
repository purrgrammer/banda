/**
 * What a file shows before it is opened, drawn by the daemon from its bytes (DESIGN.md "Files are rich wherever they
 * appear"): a PDF's page count, title and first page's text, a sheet's first rows, a document's first paragraphs, a
 * text or code file's first lines. Pure.
 *
 * Every byte here may be the box's, so nothing is executed and every reading is bounded: a capped share of the file
 * is read, every inflate has a ceiling and the whole a budget, parsers nest to a fixed depth and count what they visit,
 * and scans look for the next marker with indexOf, never a backtracking pattern. What cannot be read falls back to the
 * plainest answer (the kind without its content, or `file`), never an exception.
 */
import { constants, inflateRawSync } from "node:zlib";
import { pdfGlimpse } from "./pdf.ts";

export type Preview =
	| { readonly kind: "image" }
	| { readonly kind: "audio" }
	| { readonly kind: "video" }
	/** pages: the page count (0 when unknown); title: /Info /Title; lines: the first page's text (may be empty: fonts that cannot be decoded, encrypted, scanned). */
	| { readonly kind: "pdf"; readonly pages: number; readonly title?: string; readonly lines: readonly string[] }
	/** rows: the first rows (the first is the header as written), each at most 12 cells of at most 200 chars; total: the sheet's rows, header included. */
	| { readonly kind: "sheet"; readonly rows: readonly (readonly string[])[]; readonly total: number }
	/** A word-processor document (.docx): its first non-empty paragraphs. */
	| { readonly kind: "document"; readonly lines: readonly string[] }
	/** Text or code: its first lines verbatim (tabs kept, other control characters removed, 400 chars each), the Shiki language id when it is code, and its line count. */
	| { readonly kind: "text"; readonly lines: readonly string[]; readonly total: number; readonly language?: string }
	| { readonly kind: "file" };

export type PreviewLimits = { readonly lines: number; readonly rows: number };
/** The card's glimpse; the viewer asks for more (FULL). */
export const GLIMPSE: PreviewLimits = { lines: 12, rows: 6 };
export const FULL: PreviewLimits = { lines: 2000, rows: 500 };

const MB = 1024 * 1024;
/** Text and CSV are read from this much of a file at most; a longer one is counted as far as that. */
const TEXT_BYTES = 32 * MB;
const ZIP_ENTRY_BYTES = 16 * MB;
const MAX_RECORDS = 1_000_000;
const LINE_CHARS = 400;
const CELL_CHARS = 200;
const CELLS = 12;

export function preview(name: string, mimeType: string, bytes: Uint8Array, limits: PreviewLimits = GLIMPSE): Preview {
	const bounded = { lines: clamp(limits.lines), rows: clamp(limits.rows) };
	try {
		return sniff(name, mimeType.toLowerCase(), bytes, bounded);
	} catch {
		// every reader below is written not to throw; this is the floor beneath them
		return { kind: "file" };
	}
}

const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100_000, Math.floor(n))) : 0);

// ---------------------------------------------------------------------------------------------------------------------
// The kind: the bytes first, then the name and the type

function sniff(name: string, mime: string, bytes: Uint8Array, limits: PreviewLimits): Preview {
	const head = latin1(bytes.subarray(0, 1024));
	if (head.includes("%PDF-")) return { kind: "pdf", ...pdfGlimpse(bytes, limits.lines) };
	if (head.startsWith("PK\x03\x04")) return officePreview(bytes, limits);
	if (
		head.startsWith("\x89PNG\r\n\x1a\n") ||
		head.startsWith("\xff\xd8\xff") ||
		head.startsWith("GIF8") ||
		(head.startsWith("RIFF") && head.slice(8, 12) === "WEBP")
	)
		return { kind: "image" };
	const base = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
	const dot = base.lastIndexOf(".");
	const ext = dot > 0 ? base.slice(dot + 1) : "";
	if (ext === "csv" || ext === "tsv" || mime === "text/csv" || mime === "text/tab-separated-values") {
		if (!textual(bytes)) return { kind: "file" };
		const tab = ext === "tsv" || mime === "text/tab-separated-values";
		return csvPreview(readText(bytes), tab ? "\t" : undefined, limits);
	}
	if (mime.startsWith("audio/") || AUDIO.has(ext)) return { kind: "audio" };
	if (mime.startsWith("video/") || VIDEO.has(ext)) return { kind: "video" };
	// SVG can carry script, so it is shown as the markup it is, never drawn
	const language =
		ext === "svg" || mime === "image/svg+xml"
			? "xml"
			: (NAMES.get(base) ?? LANGUAGES.get(ext) ?? MIME_LANGUAGES.get(mime));
	const isText =
		language !== undefined ||
		PLAIN.has(ext) ||
		PLAIN.has(base) ||
		mime.startsWith("text/") ||
		mime.endsWith("+json") ||
		mime.endsWith("+xml");
	if (!isText || !textual(bytes)) return { kind: "file" };
	return textPreview(readText(bytes), limits, language);
}

const AUDIO = new Set(["mp3", "m4a", "wav", "ogg", "opus", "flac", "aac", "oga"]);
const VIDEO = new Set(["mp4", "mov", "webm", "m4v", "mkv"]);
const PLAIN = new Set(["txt", "text", "log", "rst", "adoc", "readme", "license", "changelog", "authors", "notice"]);
const NAMES = new Map([
	["dockerfile", "dockerfile"],
	["containerfile", "dockerfile"],
	["makefile", "makefile"],
	["gnumakefile", "makefile"],
	["cmakelists.txt", "cmake"],
	[".gitignore", "ignore"],
	[".dockerignore", "ignore"],
	[".env", "dotenv"],
	[".bashrc", "shellscript"],
	[".zshrc", "shellscript"],
]);
const LANGUAGES = new Map(
	Object.entries({
		ts: "ts mts cts",
		tsx: "tsx",
		js: "js mjs cjs",
		jsx: "jsx",
		json: "json",
		jsonc: "jsonc json5",
		python: "py pyi",
		go: "go",
		rust: "rs",
		java: "java",
		c: "c h",
		cpp: "cpp cc cxx hpp hh hxx",
		csharp: "cs",
		ruby: "rb",
		php: "php",
		swift: "swift",
		kotlin: "kt kts",
		scala: "scala",
		dart: "dart",
		shellscript: "sh bash zsh",
		powershell: "ps1",
		sql: "sql",
		yaml: "yaml yml",
		toml: "toml",
		ini: "ini cfg conf",
		html: "html htm",
		css: "css",
		scss: "scss",
		less: "less",
		vue: "vue",
		svelte: "svelte",
		markdown: "md markdown",
		xml: "xml xsd xsl plist",
		diff: "diff patch",
		lua: "lua",
		r: "r",
		perl: "pl pm",
		haskell: "hs",
		elixir: "ex exs",
		erlang: "erl",
		clojure: "clj cljs",
		ocaml: "ml mli",
		zig: "zig",
		graphql: "graphql gql",
		proto: "proto",
		terraform: "tf",
		properties: "properties",
		latex: "tex",
	}).flatMap(([id, exts]) => exts.split(" ").map((e) => [e, id] as const)),
);
const MIME_LANGUAGES = new Map([
	["application/json", "json"],
	["text/html", "html"],
	["text/css", "css"],
	["text/javascript", "js"],
	["application/javascript", "js"],
	["application/xml", "xml"],
	["text/xml", "xml"],
	["text/markdown", "markdown"],
	["application/x-sh", "shellscript"],
	["application/sql", "sql"],
	["application/yaml", "yaml"],
	["text/x-python", "python"],
]);

// ---------------------------------------------------------------------------------------------------------------------
// Text

const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** Text when its first 8 KB hold no NUL and decode as UTF-8 with hardly a replacement character. */
function textual(bytes: Uint8Array): boolean {
	const sample = bytes.subarray(0, 8192);
	if (sample.includes(0)) return false;
	// streaming, so a character the sample cuts in two is not counted against it
	const text = new TextDecoder().decode(sample, { stream: true });
	let bad = 0;
	for (const c of text) if (c === "�") bad++;
	return bad <= text.length / 50;
}

/** The text, BOM dropped (TextDecoder's default) and line ends as \n. */
const readText = (bytes: Uint8Array) => utf8(bytes.subarray(0, TEXT_BYTES)).replace(/\r\n?/g, "\n");

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what it removes
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g;
const clean = (s: string) => s.replace(CONTROL, "");

function textPreview(text: string, limits: PreviewLimits, language: string | undefined): Preview {
	const lines: string[] = [];
	let total = 0;
	let at = 0;
	for (;;) {
		const nl = text.indexOf("\n", at);
		const end = nl < 0 ? text.length : nl;
		if (nl < 0 && end === at) break;
		total++;
		if (lines.length < limits.lines)
			lines.push(clean(text.slice(at, Math.min(end, at + 4 * LINE_CHARS))).slice(0, LINE_CHARS));
		if (nl < 0) break;
		at = nl + 1;
	}
	return language === undefined ? { kind: "text", lines, total } : { kind: "text", lines, total, language };
}

// ---------------------------------------------------------------------------------------------------------------------
// CSV and TSV (RFC 4180)

function csvPreview(text: string, separator: string | undefined, limits: PreviewLimits): Preview {
	const sep = separator ?? sniffSeparator(text);
	const rows: string[][] = [];
	let total = 0;
	let row: string[] = [];
	let field = "";
	let touched = false;
	let quoted = false;
	let fieldStart = true;
	const keep = () => rows.length < limits.rows && row.length < CELLS;
	const endField = () => {
		if (keep()) row.push(field);
		field = "";
		fieldStart = true;
	};
	const endRecord = () => {
		endField();
		if (touched) {
			total++;
			if (rows.length < limits.rows) rows.push(row);
		}
		row = [];
		touched = false;
	};
	const add = (c: string) => {
		if (field.length < CELL_CHARS && keep()) field += c === "\n" || c === "\t" ? c : clean(c);
	};
	for (let i = 0; i < text.length && total < MAX_RECORDS; i++) {
		const c = text[i] as string;
		if (quoted) {
			if (c !== '"') add(c);
			else if (text[i + 1] === '"') {
				add(c);
				i++;
			} else quoted = false;
			continue;
		}
		touched = true;
		if (c === '"' && fieldStart) {
			quoted = true;
			fieldStart = false;
		} else if (c === sep) endField();
		else if (c === "\n") {
			touched = row.length > 0 || field !== "" || !fieldStart;
			endRecord();
		} else {
			add(c);
			fieldStart = false;
		}
	}
	if (touched || field !== "") endRecord();
	return { kind: "sheet", rows, total };
}

/** The separator the first line uses most, outside quotes: comma, semicolon or tab. */
function sniffSeparator(text: string): string {
	const counts = new Map([
		[",", 0],
		[";", 0],
		["\t", 0],
	]);
	let quoted = false;
	for (let i = 0; i < Math.min(text.length, 65_536) && (quoted || text[i] !== "\n"); i++) {
		const c = text[i] as string;
		if (c === '"') quoted = !quoted;
		else if (!quoted && counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
	}
	let best = ",";
	for (const [c, n] of counts) if (n > (counts.get(best) ?? 0)) best = c;
	return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Zip (central directory; stored and deflated entries; no zip64)

type ZipEntry = {
	readonly method: number;
	readonly flags: number;
	readonly size: number;
	readonly length: number;
	readonly offset: number;
};

function openZip(b: Uint8Array): Map<string, ZipEntry> | undefined {
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let eocd = -1;
	for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--)
		if (view.getUint32(i, true) === 0x06054b50) {
			eocd = i;
			break;
		}
	if (eocd < 0) return undefined;
	const count = view.getUint16(eocd + 10, true);
	let at = view.getUint32(eocd + 16, true);
	if (count === 0xffff || at === 0xffffffff) return undefined;
	const entries = new Map<string, ZipEntry>();
	for (let n = 0; n < Math.min(count, 10_000) && at + 46 <= b.length; n++) {
		if (view.getUint32(at, true) !== 0x02014b50) break;
		const nameLength = view.getUint16(at + 28, true);
		const name = utf8(b.subarray(at + 46, at + 46 + nameLength));
		entries.set(name, {
			flags: view.getUint16(at + 8, true),
			method: view.getUint16(at + 10, true),
			length: view.getUint32(at + 20, true),
			size: view.getUint32(at + 24, true),
			offset: view.getUint32(at + 42, true),
		});
		at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return entries;
}

/**
 * An entry's bytes. `partial` reads the start of an entry too big to read whole (a sheet's first rows); the result
 * then says it is cut.
 */
function readEntry(b: Uint8Array, zip: Map<string, ZipEntry>, name: string, partial = false) {
	const e = zip.get(name);
	if (!e || e.flags & 1 || e.offset + 30 > b.length) return undefined;
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (view.getUint32(e.offset, true) !== 0x04034b50) return undefined;
	const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
	const data = b.subarray(start, Math.min(b.length, start + e.length));
	const cut = e.size > ZIP_ENTRY_BYTES;
	if (cut && !partial) return undefined;
	if (e.method === 0) return { text: utf8(data.subarray(0, ZIP_ENTRY_BYTES)), cut };
	if (e.method !== 8) return undefined;
	try {
		const input = cut ? data.subarray(0, 2 * MB) : data;
		const out = inflateRawSync(input, { maxOutputLength: ZIP_ENTRY_BYTES, finishFlush: constants.Z_SYNC_FLUSH });
		return { text: out.toString("utf8"), cut };
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// XML, as office files write it: tags found by indexOf, names without their prefix, entities decoded

type Tag = {
	readonly name: string;
	readonly close: boolean;
	readonly self: boolean;
	readonly attrs: string;
	readonly start: number;
	readonly end: number;
};

function* tags(xml: string): Generator<Tag> {
	let i = 0;
	for (;;) {
		const lt = xml.indexOf("<", i);
		if (lt < 0) return;
		const skip = xml.startsWith("<!--", lt) ? "-->" : xml.startsWith("<![CDATA[", lt) ? "]]>" : undefined;
		const gt = xml.indexOf(skip ?? ">", lt + 1);
		if (gt < 0) return;
		i = gt + (skip?.length ?? 1);
		if (skip || xml[lt + 1] === "?" || xml[lt + 1] === "!") continue;
		let body = xml.slice(lt + 1, gt);
		const close = body.startsWith("/");
		if (close) body = body.slice(1);
		const self = body.endsWith("/");
		if (self) body = body.slice(0, -1);
		const qname = /^[^\s/]*/.exec(body)?.[0] ?? "";
		yield {
			name: qname.slice(qname.indexOf(":") + 1),
			close,
			self,
			attrs: body.slice(qname.length),
			start: lt,
			end: i,
		};
	}
}

const attrPatterns = new Map<string, RegExp>();
function attr(attrs: string, name: string): string | undefined {
	let re = attrPatterns.get(name);
	if (!re) {
		re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
		attrPatterns.set(name, re);
	}
	const m = re.exec(attrs);
	return m ? decodeEntities(m[1] ?? m[2] ?? "") : undefined;
}

function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/g, (_, e: string) => {
		if (!e.startsWith("#"))
			return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e] ?? "";
		const code = e[1] === "x" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
		return code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
	});
}

// ---------------------------------------------------------------------------------------------------------------------
// XLSX and DOCX

function officePreview(bytes: Uint8Array, limits: PreviewLimits): Preview {
	const zip = openZip(bytes);
	if (zip?.has("xl/workbook.xml")) return xlsxPreview(bytes, zip, limits);
	if (zip?.has("word/document.xml")) return docxPreview(readEntry(bytes, zip, "word/document.xml")?.text ?? "", limits);
	return { kind: "file" };
}

function xlsxPreview(bytes: Uint8Array, zip: Map<string, ZipEntry>, limits: PreviewLimits): Preview {
	const shared: string[] = [];
	let text: string | undefined;
	let phonetic = false;
	let start = 0;
	const xml = readEntry(bytes, zip, "xl/sharedStrings.xml")?.text ?? "";
	for (const t of tags(xml)) {
		if (shared.length >= 2_000_000) break;
		if (t.name === "si" && !t.close) text = "";
		else if (t.name === "si" && t.close && text !== undefined) shared.push(text.slice(0, CELL_CHARS));
		else if (t.name === "rPh") phonetic = !t.close && !t.self;
		else if (t.name === "t" && !t.close) start = t.end;
		else if (t.name === "t" && t.close && text !== undefined && !phonetic && text.length < CELL_CHARS)
			text += decodeEntities(xml.slice(start, Math.min(t.start, start + 4 * CELL_CHARS)));
	}
	return sheetRows(bytes, zip, shared, limits);
}

/** The first worksheet, as the workbook orders them. */
function firstSheet(bytes: Uint8Array, zip: Map<string, ZipEntry>): string {
	const fallback = "xl/worksheets/sheet1.xml";
	let id: string | undefined;
	for (const t of tags(readEntry(bytes, zip, "xl/workbook.xml")?.text ?? ""))
		if (t.name === "sheet" && !t.close) {
			id = /(?:^|\s)[\w.-]*:id\s*=\s*"([^"]*)"/.exec(t.attrs)?.[1];
			break;
		}
	if (id === undefined) return fallback;
	for (const t of tags(readEntry(bytes, zip, "xl/_rels/workbook.xml.rels")?.text ?? ""))
		if (t.name === "Relationship" && attr(t.attrs, "Id") === id) {
			const target = attr(t.attrs, "Target") ?? "";
			const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
			return zip.has(path) ? path : fallback;
		}
	return fallback;
}

function sheetRows(
	bytes: Uint8Array,
	zip: Map<string, ZipEntry>,
	shared: readonly string[],
	limits: PreviewLimits,
): Preview {
	const sheet = readEntry(bytes, zip, firstSheet(bytes, zip), true);
	if (!sheet) return { kind: "sheet", rows: [], total: 0 };
	const xml = sheet.text;
	const rows: string[][] = [];
	let total = 0;
	let last = 0;
	let row: string[] | undefined;
	let col = 0;
	let type = "";
	let value = "";
	let start = -1;
	for (const t of tags(xml)) {
		if (t.name === "dimension") last = rowOf(attr(t.attrs, "ref")?.split(":").pop() ?? "");
		else if (t.name === "row") {
			if (!t.close) {
				total++;
				col = 0;
				row = rows.length < limits.rows ? [] : undefined;
			}
			if ((t.close || t.self) && row) {
				while (row.length > 0 && row[row.length - 1] === "") row.pop();
				rows.push(row);
				row = undefined;
			}
		} else if (!row) continue;
		else if (t.name === "c" && !t.close) {
			const r = attr(t.attrs, "r");
			col = r ? columnOf(r) : col;
			type = attr(t.attrs, "t") ?? "";
			value = "";
			if (t.self) col++;
		} else if (t.name === "c") {
			const cell =
				type === "s"
					? (shared[Number(value)] ?? "")
					: type === "b"
						? value === "1"
							? "TRUE"
							: "FALSE"
						: decodeEntities(value);
			if (col < CELLS) {
				while (row.length < col) row.push("");
				row[col] = clean(cell).slice(0, CELL_CHARS);
			}
			col++;
		} else if ((t.name === "v" || t.name === "t") && !t.close && !t.self) start = t.end;
		else if ((t.name === "v" || t.name === "t") && t.close && start >= 0) {
			if (value.length < CELL_CHARS) value += xml.slice(start, Math.min(t.start, start + 4 * CELL_CHARS));
			start = -1;
		}
	}
	return { kind: "sheet", rows, total: sheet.cut ? Math.max(total, last) : total };
}

const columnOf = (ref: string) => {
	const letters = /^[A-Za-z]{1,3}/.exec(ref)?.[0] ?? "";
	let n = 0;
	for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
	return Math.max(0, n - 1);
};
const rowOf = (ref: string) => Number(/\d{1,7}$/.exec(ref)?.[0] ?? 0);

function docxPreview(xml: string, limits: PreviewLimits): Preview {
	const lines: string[] = [];
	let text = "";
	let start = -1;
	for (const t of tags(xml)) {
		if (lines.length >= limits.lines) break;
		if (t.name === "t" && !t.close && !t.self) start = t.end;
		else if (t.name === "t" && t.close && start >= 0) {
			if (text.length < LINE_CHARS) text += decodeEntities(xml.slice(start, Math.min(t.start, start + 4 * LINE_CHARS)));
			start = -1;
		} else if (t.name === "tab" && !t.close) text += "\t";
		else if ((t.name === "br" || t.name === "cr") && !t.close) text += " ";
		else if (t.name === "p" && (t.close || t.self)) {
			const line = clean(text).slice(0, LINE_CHARS);
			if (line.trim() !== "") lines.push(line);
			text = "";
		}
	}
	return { kind: "document", lines };
}
