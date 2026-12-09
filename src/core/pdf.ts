/**
 * A PDF read from its bytes, with no library: its objects, its page tree, and the text its pages show. Pure.
 *
 * Every byte here may be the box's or a stranger's, so nothing is executed and every reading is bounded: a capped share
 * of the file is read, every inflate has a ceiling and the whole a budget, and all other work (each character lexed,
 * each character a string shows, each code a CMap's range expands, each font set up, each form drawn again) is paid
 * from one budget a file and a share of it a page, and what a code or a string can make is capped, so a file cannot
 * make more than it pays for. Parsers nest to a fixed depth, what
 * many fonts share is read once, and patterns run on bounded input with no backtracking that grows with it. What
 * cannot be read is left out and said, never thrown.
 */
import { constants, inflateRawSync } from "node:zlib";
import { ENCODINGS, type Encoding, glyphText } from "./pdf-glyphs.ts";

const MB = 1024 * 1024;
const PDF_BYTES = 64 * MB;
const STREAM_BYTES = 4 * MB;
const INFLATE_BUDGET = 16 * MB;
/** The most deflate can inflate a byte to (258 bytes from each 2-bit code at best, about 1,032 to 1). */
const MAX_FLATE_RATIO = 1_032;
const MAX_OBJECTS = 500_000;
const LINE_CHARS = 400;
/** The work one file may cost, in characters lexed (other work priced as what it costs beside lexing one), and a page's share. */
const WORK = 32_000_000;
const PAGE_WORK = 12_000_000;
/**
 * The price of a dictionary or array made, of an entry a CMap's range or a font's widths add (a code they name again
 * costs one), of a font set up.
 */
const CONTAINER_COST = 16;
const EXPANSION_COST = 16;
const FACE_COST = 2_048;
/** The longest word read as a number: past it, no number a PDF writes, and a pattern never runs on a long one. */
const NUMBER_CHARS = 64;
/**
 * The most UTF-16 units a ToUnicode map gives one code: a real one names a character or a ligature's few, and a code
 * that names more is cut, so what a string of codes shows is at most this many times as long as the string.
 */
const CODE_UNITS = 32;
/**
 * The memory ToUnicode maps may hold, a file: each entry priced at what it takes (a map's slot and a string's header,
 * about ENTRY_BYTES, and two bytes a unit of its text). Past it, a map keeps no more codes, so what maps hold stays
 * bounded however many there are: the work budget prices the time an entry costs, not the memory it keeps.
 */
const CMAP_BYTES = 64 * MB;
const ENTRY_BYTES = 128;
/** A trailer's dictionary is read from this much text at most. */
const TRAILER_CHARS = 4_096;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what it removes
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g;
const clean = (s: string) => s.replace(CONTROL, "");

// ---------------------------------------------------------------------------------------------------------------------
// PDF: objects found by scanning (classic and in object streams), never by trusting the xref's offsets

type Name = { readonly k: "name"; readonly v: string };
/** A string's bytes, one char each. */
type Str = { readonly k: "str"; readonly v: string };
type Ref = { readonly k: "ref"; readonly n: number };
type Dict = { readonly k: "dict"; readonly v: Map<string, Value> };
/** An operator, or a keyword the grammar has no value for. */
type Op = { readonly k: "op"; readonly v: string };
type Value = null | boolean | number | Name | Str | Ref | Dict | Value[];
type PdfObject = { readonly value: Value; readonly stream?: readonly [start: number, end: number] };
/** Work left to spend; a page's counts against its file's too, so neither runs past what it was given. */
class Work {
	left: number;
	readonly parent: Work | undefined;
	constructor(left: number, parent?: Work) {
		this.left = left;
		this.parent = parent;
	}
	/** What may still be spent: the least left here or above. */
	room(): number {
		return this.parent === undefined ? this.left : Math.min(this.left, this.parent.room());
	}
	spend(n: number): void {
		this.left -= n;
		this.parent?.spend(n);
	}
}

type Cmap = {
	/** Each code's text, keyed by its width in bytes and its value (`width * 0x10000 + code`). */
	readonly map: Map<number, string>;
	/** The codespace ranges, which say how many bytes a code takes. */
	readonly spaces: readonly { width: number; lo: number; hi: number }[];
};

type Pdf = {
	readonly s: string;
	readonly objects: Map<number, PdfObject>;
	readonly budget: { left: number };
	/** The work being paid for: the file's, or while a page is read, that page's. */
	work: Work;
	/** What many fonts may share, read once: ToUnicode CMaps by their stream, built-in encodings by their font program, widths by their array, encodings by their dictionary. */
	readonly cmaps: Map<PdfObject, Cmap | undefined>;
	readonly programs: Map<PdfObject, Encoding | undefined>;
	readonly widths: Map<Value[], Map<number, number>>;
	/** What ToUnicode maps may still hold, in bytes (CMAP_BYTES a file). */
	cmapRoom: number;
	/** Each encoding dictionary's table, by the base it was laid over. */
	readonly encodings: Map<Dict, Map<Encoding, Encoding>>;
};

const MAX_DEPTH = 64;
const isWhite = (c: string | undefined) =>
	c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
const isDelimiter = (c: string | undefined) => c !== undefined && c !== "" && "()<>[]{}/%".includes(c);
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const tagged = <K extends string>(v: unknown, k: K): v is { k: K } =>
	typeof v === "object" && v !== null && !Array.isArray(v) && (v as { k: string }).k === k;
const isOp = (v: Value | Op | undefined, op?: string): v is Op => tagged(v, "op") && (op === undefined || v.v === op);
const isName = (v: Value | undefined, name: string) => tagged(v, "name") && (v as Name).v === name;
const asDict = (v: Value | Op | undefined) => (tagged(v, "dict") ? (v as Dict) : undefined);
const asStr = (v: Value | Op | undefined) => (tagged(v, "str") ? (v as Str).v : undefined);

/**
 * One pass over PDF syntax: every token consumes at least one character and pays for each one it reads (whitespace and
 * comments too) from `work`, never reading past what is left of it, and nesting stops at MAX_DEPTH.
 */
class Lexer {
	s: string;
	i: number;
	readonly work: Work;
	constructor(s: string, i: number, work: Work) {
		this.s = s;
		this.i = i;
		this.work = work;
	}

	/** Where reading must stop: the end of the text, or as far as the work left pays for. */
	private end(): number {
		return Math.min(this.s.length, this.i + Math.max(0, this.work.room()));
	}

	skip(): void {
		const from = this.i;
		this.skipTo(this.end());
		this.work.spend(this.i - from);
	}

	private skipTo(end: number): void {
		const s = this.s;
		while (this.i < end) {
			if (isWhite(s[this.i])) this.i++;
			else if (s[this.i] === "%") while (this.i < end && s[this.i] !== "\n" && s[this.i] !== "\r") this.i++;
			else return;
		}
	}

	/** Move to `to`, past what a caller read on its own (an inline image's bytes), paying for it. */
	jump(to: number): void {
		this.work.spend(Math.max(0, to - this.i));
		this.i = to;
	}

	token(): Value | Op | undefined {
		if (this.work.room() <= 0) return undefined;
		const from = this.i;
		const end = this.end();
		const t = this.read(end);
		this.work.spend(this.i - from + 1);
		return t;
	}

	private read(end: number): Value | Op | undefined {
		this.skipTo(end);
		const s = this.s;
		if (this.i >= end) return undefined;
		const c = s[this.i] as string;
		if (c === "(") return this.literal(end);
		if ((c === "<" || c === ">") && s[this.i + 1] === c) {
			this.i += 2;
			return { k: "op", v: c + c };
		}
		if (c === "<") {
			const close = s.indexOf(">", this.i);
			const stop = close < 0 || close >= end ? end : close;
			const hex = s.slice(this.i + 1, stop).replace(/[^0-9a-fA-F]/g, "");
			this.i = stop === close ? stop + 1 : stop;
			let v = "";
			for (let j = 0; j < hex.length; j += 2)
				v += String.fromCharCode(Number.parseInt(hex.slice(j, j + 2).padEnd(2, "0"), 16));
			return { k: "str", v };
		}
		let j = this.i + 1;
		if (c !== "/" && isDelimiter(c)) {
			this.i = j;
			return { k: "op", v: c };
		}
		while (j < end && !isWhite(s[j]) && !isDelimiter(s[j])) j++;
		const word = s.slice(this.i, j);
		this.i = j;
		if (c === "/")
			return {
				k: "name",
				v: word.slice(1).replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))),
			};
		if (word.length <= NUMBER_CHARS && NUMBER.test(word)) return Number(word);
		return word === "true" ? true : word === "false" ? false : word === "null" ? null : { k: "op", v: word };
	}

	private literal(end: number): Str {
		const s = this.s;
		let depth = 0;
		let v = "";
		for (this.i++; this.i < end; this.i++) {
			const c = s[this.i] as string;
			if (c === "(") depth++;
			else if (c === ")" && depth-- === 0) break;
			if (c !== "\\") {
				v += c;
				continue;
			}
			const e = s[++this.i];
			if (e === undefined || this.i >= end) break;
			const escaped = ESCAPES[e];
			if (escaped !== undefined) v += escaped;
			else if (e >= "0" && e <= "7") {
				const oct = /^[0-7]{1,3}/.exec(s.slice(this.i, this.i + 3))?.[0] ?? e;
				v += String.fromCharCode(Number.parseInt(oct, 8) & 255);
				this.i += oct.length - 1;
			} else if (e === "\r") {
				if (s[this.i + 1] === "\n") this.i++;
			} else if (e !== "\n") v += e;
		}
		this.i++;
		return { k: "str", v };
	}

	value(depth = 0): Value | Op | undefined {
		const t = this.token();
		if (isOp(t, "[") && depth < MAX_DEPTH) {
			this.work.spend(CONTAINER_COST);
			const items: Value[] = [];
			for (;;) {
				const v = this.value(depth + 1);
				if (v === undefined || isOp(v, "]")) return items;
				if (!isOp(v)) items.push(v);
			}
		}
		if (isOp(t, "<<") && depth < MAX_DEPTH) {
			this.work.spend(CONTAINER_COST);
			const map = new Map<string, Value>();
			for (;;) {
				const key = this.token();
				if (key === undefined || isOp(key, ">>")) return { k: "dict", v: map };
				if (!tagged(key, "name")) continue;
				const v = this.value(depth + 1);
				if (v === undefined || isOp(v, ">>")) return { k: "dict", v: map };
				if (!isOp(v)) map.set((key as Name).v, v);
			}
		}
		if (typeof t === "number" && Number.isInteger(t) && t >= 0) {
			const at = this.i;
			const gen = this.token();
			if (typeof gen === "number" && Number.isInteger(gen) && isOp(this.token(), "R")) return { k: "ref", n: t };
			this.i = at;
		}
		return t;
	}
}
const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

function resolve(pdf: Pdf, v: Value | undefined): Value | undefined {
	for (let hops = 0; hops < 32 && tagged(v, "ref"); hops++) v = pdf.objects.get((v as Ref).n)?.value;
	return tagged(v, "ref") ? undefined : v;
}
const get = (pdf: Pdf, d: Dict | undefined, key: string) => resolve(pdf, d?.v.get(key));
const objectOf = (pdf: Pdf, v: Value | undefined) => (tagged(v, "ref") ? pdf.objects.get((v as Ref).n) : undefined);

/** A stream's bytes, unfiltered or through /FlateDecode alone (no predictor); undefined for anything else. */
function streamData(pdf: Pdf, obj: PdfObject | undefined): string | undefined {
	const dict = asDict(obj?.value);
	if (!obj?.stream || !dict) return undefined;
	const raw = pdf.s.slice(obj.stream[0], obj.stream[1]);
	const filter = get(pdf, dict, "Filter");
	const filters = Array.isArray(filter) ? filter : filter === undefined || filter === null ? [] : [filter];
	const cap = Math.min(STREAM_BYTES, pdf.budget.left);
	if (cap <= 0) return undefined;
	// what is read spends the budget whether or not it inflates, so no file of streams buys unbounded work
	pdf.budget.left -= Math.min(raw.length, cap);
	if (filters.length === 0) return raw.slice(0, cap);
	if (filters.length > 1 || !isName(resolve(pdf, filters[0]), "FlateDecode")) return undefined;
	const parms = get(pdf, dict, "DecodeParms");
	const predictor = get(pdf, asDict(Array.isArray(parms) ? resolve(pdf, parms[0]) : parms), "Predictor");
	if (typeof predictor === "number" && predictor > 1) return undefined;
	// a zlib header read here, and the deflate data after it inflated raw: its checksum is not looked at, so a stream
	// whose only fault is a wrong Adler-32 (inflated whole and right) reads as the good one it is. A stream too short to
	// hold a header has nothing in it, and reads as empty, as zlib reads it
	if (raw.length < 2) return "";
	const cmf = raw.charCodeAt(0);
	const flg = raw.charCodeAt(1);
	if ((cmf & 0x0f) !== 8 || cmf >> 4 > 7 || (cmf * 256 + flg) % 31 !== 0 || (flg & 0x20) !== 0) return undefined;
	try {
		const out = inflateRawSync(Buffer.from(raw.slice(2), "latin1"), {
			maxOutputLength: cap,
			finishFlush: constants.Z_SYNC_FLUSH,
		});
		pdf.budget.left -= out.length;
		return out.toString("latin1");
	} catch {
		// a stream that fails part way (past its ceiling, or on a broken block after megabytes) was inflated as far as
		// it got before it was dropped, which is not said: it pays the most its bytes could have inflated to, at most
		// its ceiling
		pdf.budget.left -= Math.min(cap, raw.length * MAX_FLATE_RATIO);
		return undefined;
	}
}

/** Every `N G obj` in file order (a later definition replaces an earlier one), object streams expanded where they sit. */
function scanObjects(pdf: Pdf, trailers: { at: number; dict: Dict }[]): void {
	const s = pdf.s;
	let from = 0;
	let nextEnd = 0;
	while (pdf.objects.size < MAX_OBJECTS) {
		const at = s.indexOf("obj", from);
		if (at < 0) return;
		from = at + 3;
		if (!(at + 3 === s.length || isWhite(s[at + 3]) || isDelimiter(s[at + 3]))) continue;
		// back over "N G ", each run bounded
		let j = at - 1;
		const back = (test: (c: string | undefined) => boolean) => {
			const end = j;
			while (j >= 0 && end - j < 16 && test(s[j])) j--;
			return end - j;
		};
		if (!back(isWhite) || !back(isDigit) || !back(isWhite)) continue;
		const end = j;
		if (!back(isDigit) || (j >= 0 && !isWhite(s[j]) && !isDelimiter(s[j]))) continue;
		const num = Number(s.slice(j + 1, end + 1));
		// an object reads no further than the next endobj, so one that never closes cannot swallow the rest, and the
		// search for it runs again only once passed, so the scan stays linear
		if (nextEnd >= 0 && nextEnd < at) nextEnd = s.indexOf("endobj", at);
		const lexer = new Lexer(nextEnd < 0 ? s : s.slice(0, nextEnd), at + 3, pdf.work);
		const value = lexer.value();
		if (value === undefined || isOp(value)) continue;
		lexer.skip();
		let stream: [number, number] | undefined;
		if (s.startsWith("stream", lexer.i)) {
			let start = lexer.i + 6;
			if (s[start] === "\r") start++;
			if (s[start] === "\n") start++;
			const length = asDict(value)?.v.get("Length");
			let stop = -1;
			if (typeof length === "number" && length >= 0 && start + length <= s.length) {
				const probe = new Lexer(s, start + length, pdf.work);
				probe.skip();
				if (s.startsWith("endstream", probe.i)) stop = start + length;
			}
			if (stop < 0) {
				const found = s.indexOf("endstream", start);
				stop = found < 0 ? s.length : found;
				if (s[stop - 1] === "\n") stop--;
				if (s[stop - 1] === "\r") stop--;
			}
			stream = [start, Math.max(start, stop)];
		}
		from = Math.max(from, stream ? stream[1] : lexer.i);
		const obj: PdfObject = stream ? { value, stream } : { value };
		pdf.objects.set(num, obj);
		const type = asDict(value)?.v.get("Type");
		if (isName(type, "XRef")) trailers.push({ at, dict: value as Dict });
		if (isName(type, "ObjStm")) expandObjectStream(pdf, obj);
	}
}

function expandObjectStream(pdf: Pdf, obj: PdfObject): void {
	const dict = asDict(obj.value);
	const n = get(pdf, dict, "N");
	const first = get(pdf, dict, "First");
	if (typeof n !== "number" || typeof first !== "number" || first < 0) return;
	const data = streamData(pdf, obj);
	if (data === undefined) return;
	const header = new Lexer(data, 0, pdf.work);
	const pairs: [number, number][] = [];
	for (let k = 0; k < Math.min(n, MAX_OBJECTS); k++) {
		const num = header.token();
		const offset = header.token();
		if (typeof num !== "number" || typeof offset !== "number") break;
		pairs.push([num, offset]);
	}
	// each object reads no further than the next one's offset, and each offset is read once
	const offsets = [...new Set(pairs.map(([, offset]) => offset))].sort((a, b) => a - b);
	const values = new Map<number, Value | Op | undefined>();
	offsets.forEach((offset, k) => {
		const end = first + (offsets[k + 1] ?? data.length);
		values.set(offset, new Lexer(data.slice(0, end), first + offset, pdf.work).value());
	});
	for (const [num, offset] of pairs) {
		const value = values.get(offset);
		if (pdf.objects.size >= MAX_OBJECTS) return;
		if (value !== undefined && !isOp(value)) pdf.objects.set(num, { value });
	}
}

/** A PDF text string: UTF-16BE or UTF-8 behind their BOM, else PDFDocEncoding (read as Latin-1). */
function textString(raw: string): string {
	if (raw.startsWith("\xfe\xff")) return utf16(raw.slice(2));
	if (raw.startsWith("\xef\xbb\xbf")) return utf8(Buffer.from(raw.slice(3), "latin1"));
	return raw;
}
function utf16(raw: string): string {
	let out = "";
	for (let i = 0; i + 1 < raw.length; i += 2)
		out += String.fromCharCode((raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1));
	return out;
}

/** A PDF as it opens: its objects, its page tree, its page count (0 when unknown) and its title. */
type Opened = {
	readonly pdf: Pdf;
	readonly tree: Dict | undefined;
	readonly pages: number;
	readonly title: string;
	readonly encrypted: boolean;
};

function open(bytes: Uint8Array): Opened {
	const pdf: Pdf = {
		s: latin1(bytes.subarray(0, PDF_BYTES)),
		objects: new Map(),
		budget: { left: INFLATE_BUDGET },
		work: new Work(WORK),
		cmaps: new Map(),
		programs: new Map(),
		widths: new Map(),
		encodings: new Map(),
		cmapRoom: CMAP_BYTES,
	};
	const trailers: { at: number; dict: Dict }[] = [];
	for (let at = pdf.s.indexOf("trailer"), n = 0; at >= 0 && n < 1000; at = pdf.s.indexOf("trailer", at + 7), n++) {
		// a trailer is small: read from a window, so a thousand broken ones cost no more than a thousand small windows
		const dict = asDict(new Lexer(pdf.s.slice(at, at + TRAILER_CHARS), 7, pdf.work).value());
		if (dict) trailers.push({ at, dict });
	}
	scanObjects(pdf, trailers);
	// the latest trailer naming each entry wins, as incremental updates mean
	const trailer = new Map<string, Value>();
	for (const { dict } of trailers.sort((a, b) => a.at - b.at))
		for (const [key, v] of dict.v) if (key === "Root" || key === "Info" || key === "Encrypt") trailer.set(key, v);
	let root = asDict(resolve(pdf, trailer.get("Root")));
	for (const o of root ? [] : pdf.objects.values())
		if (isName(asDict(o.value)?.v.get("Type"), "Catalog")) root = asDict(o.value);
	const tree = asDict(get(pdf, root, "Pages"));
	const count = get(pdf, tree, "Count");
	let pages = typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= 1_000_000 ? count : -1;
	if (pages < 0) {
		pages = 0;
		for (const o of pdf.objects.values()) if (isName(asDict(o.value)?.v.get("Type"), "Page")) pages++;
	}
	// strings and streams are ciphertext under /Encrypt: the page tree is all that reads
	if (trailer.has("Encrypt")) return { pdf, tree, pages, title: "", encrypted: true };
	const raw = asStr(get(pdf, asDict(resolve(pdf, trailer.get("Info"))), "Title"));
	const title = raw === undefined ? "" : clean(textString(raw)).trim().slice(0, LINE_CHARS);
	return { pdf, tree, pages, title, encrypted: false };
}

/** What a PDF shows before it is opened: its page count (0 when unknown), its title, and its first page's lines. */
export type PdfGlimpse = { readonly pages: number; readonly title?: string; readonly lines: readonly string[] };

export function pdfGlimpse(bytes: Uint8Array, maxLines: number): PdfGlimpse {
	const { pdf, tree, pages, title, encrypted } = open(bytes);
	if (encrypted) return { pages, lines: [] };
	const lines = tree && maxLines > 0 ? firstPageText(pdf, tree, maxLines) : [];
	return title ? { pages, title, lines } : { pages, lines };
}

// ---------------------------------------------------------------------------------------------------------------------
// PDF text: the first page's content streams, shown through each font's ToUnicode CMap

/** A shown string's codes as text, `room` characters of it at most, or undefined when the font's codes mean nothing readable. */
type Decode = (codes: string, room: number) => string | undefined;

/** The first page down the tree (Kids in order, Resources inherited), its content as lines. */
function firstPageText(pdf: Pdf, tree: Dict, limit: number): string[] {
	const stack: [Dict, Dict | undefined][] = [[tree, undefined]];
	const seen = new Set<Dict>();
	for (let steps = 0; stack.length > 0 && steps < 1000; steps++) {
		const [node, inherited] = stack.pop() as [Dict, Dict | undefined];
		if (seen.has(node)) continue;
		seen.add(node);
		const resources = asDict(get(pdf, node, "Resources")) ?? inherited;
		const kids = get(pdf, node, "Kids");
		if (isName(get(pdf, node, "Type"), "Page") || !Array.isArray(kids)) {
			const contents = node.v.get("Contents");
			if (contents === undefined) continue;
			const resolved = resolve(pdf, contents);
			const parts: string[] = [];
			for (const ref of Array.isArray(resolved) ? resolved.slice(0, 256) : [contents]) {
				const data = streamData(pdf, objectOf(pdf, ref));
				if (data === undefined) return [];
				parts.push(data);
			}
			return showText(pdf, parts.join("\n"), fonts(pdf, asDict(get(pdf, resources, "Font"))), limit);
		}
		for (let k = Math.min(kids.length, 32) - 1; k >= 0; k--) {
			const kid = asDict(resolve(pdf, kids[k]));
			if (kid) stack.push([kid, resources]);
		}
	}
	return [];
}

function fonts(pdf: Pdf, dict: Dict | undefined): (name: string) => Decode {
	const cache = new Map<string, Decode>();
	return (name) => {
		let decode = cache.get(name);
		if (!decode) {
			pdf.work.spend(FACE_COST);
			decode = fontDecoder(pdf, asDict(get(pdf, dict, name)));
			cache.set(name, decode);
		}
		return decode;
	};
}

const plain: Decode = (codes, room) => codes.slice(0, room);

/** The font's ToUnicode when it has one; a simple font's bytes as Latin-1; a composite font's codes unreadable. */
function fontDecoder(pdf: Pdf, font: Dict | undefined): Decode {
	const composite = isName(get(pdf, font, "Subtype"), "Type0");
	const cmap = cmapOf(pdf, font?.v.get("ToUnicode"));
	if (cmap === undefined) return composite ? () => undefined : plain;
	return cmapDecoder(cmap, composite ? 2 : 1);
}

/** Code bytes as a number, read from `at` for `width` bytes (1 or 2). */
const codeAt = (s: string, at: number, width: number) =>
	width === 1 ? s.charCodeAt(at) : s.charCodeAt(at) * 256 + s.charCodeAt(at + 1);

/** How many bytes the code at `i` takes, by the CMap's codespace ranges, else its first range's, else `width`. */
function widthAt(cmap: Cmap, codes: string, i: number, width: number): number {
	for (const r of cmap.spaces) {
		if (i + r.width > codes.length) continue;
		const code = codeAt(codes, i, r.width);
		if (code >= r.lo && code <= r.hi) return r.width;
	}
	return cmap.spaces[0]?.width ?? width;
}

/** The ToUnicode CMap the stream `ref` holds, read once however many fonts name it. */
function cmapOf(pdf: Pdf, ref: Value | undefined): Cmap | undefined {
	const object = objectOf(pdf, ref);
	if (object === undefined) return undefined;
	if (!pdf.cmaps.has(object)) {
		const data = streamData(pdf, object);
		pdf.cmaps.set(object, data === undefined ? undefined : parseCmap(pdf, data));
	}
	return pdf.cmaps.get(object);
}

/**
 * A ToUnicode CMap's bfchar and bfrange mappings, codes 1 or 2 bytes wide as its codespace says. Ranges are expanded
 * into one map (codes of at most two bytes keep it small, and each code expanded is paid for), so each code costs a
 * lookup.
 */
function parseCmap(pdf: Pdf, cmap: string): Cmap {
	const spaces: { width: number; lo: number; hi: number }[] = [];
	const map = new Map<number, string>();
	let expanded = 0;
	const lexer = new Lexer(cmap, 0, pdf.work);
	let section = "";
	const operands: (Value | Op)[] = [];
	for (;;) {
		const t = lexer.value();
		if (t === undefined) break;
		if (isOp(t) && t.v.length <= 20 && SECTION.test(t.v)) {
			section = t.v.startsWith("begin") ? t.v.slice(5) : "";
			operands.length = 0;
			continue;
		}
		if (section === "") continue;
		operands.push(t);
		const [a, b] = [asStr(operands[0]), asStr(operands[1])];
		if (section === "codespacerange" && operands.length === 2) {
			if (
				a !== undefined &&
				b !== undefined &&
				a.length === b.length &&
				(a.length === 1 || a.length === 2) &&
				spaces.length < 8
			)
				spaces.push({ width: a.length, lo: codeAt(a, 0, a.length), hi: codeAt(b, 0, a.length) });
		} else if (section === "bfchar" && operands.length === 2) {
			if (a !== undefined && b !== undefined && (a.length === 1 || a.length === 2)) {
				const text = destination(b);
				if (kept(pdf, text)) map.set(a.length * 0x10000 + codeAt(a, 0, a.length), text);
			}
		} else if (section === "bfrange" && operands.length === 3) {
			const to = operands[2];
			operands.length = 0;
			if (a === undefined || b === undefined || !(a.length === 1 || a.length === 2) || a.length !== b.length) continue;
			const lo = codeAt(a, 0, a.length);
			const hi = codeAt(b, 0, a.length);
			const units = destination(asStr(to) ?? "");
			// while the work left pays, and no more than a million codes a map
			const before = map.size;
			const count = Math.min(hi - lo + 1, 1_000_000 - expanded);
			let code = lo;
			const owed = () => code - lo + (map.size - before) * (EXPANSION_COST - 1);
			for (; code < lo + count; code++) {
				// the work left is looked at every 4,096 codes, against what the codes so far will be charged
				if ((code - lo) % 4096 === 0 && pdf.work.room() <= owed()) break;
				const key = a.length * 0x10000 + code;
				if (map.has(key)) continue;
				// an array names each code's text; a string's last UTF-16 unit counts up across the range
				const text = Array.isArray(to)
					? destination(asStr(to[code - lo]) ?? "")
					: units === ""
						? undefined
						: units.slice(0, -1) + String.fromCharCode((units.charCodeAt(units.length - 1) + code - lo) & 0xffff);
				if (text === undefined) continue;
				if (!kept(pdf, text)) break;
				map.set(key, text);
			}
			expanded += code - lo;
			pdf.work.spend(owed());
			continue;
		} else continue;
		operands.length = 0;
	}
	return { map, spaces };
}
const SECTION = /^(?:begin|end)(?:codespacerange|bfchar|bfrange)$/;
/** Whether the maps have room left to hold `text` for one more code, taking it if so. */
function kept(pdf: Pdf, text: string): boolean {
	const bytes = ENTRY_BYTES + 2 * text.length;
	if (pdf.cmapRoom < bytes) return false;
	pdf.cmapRoom -= bytes;
	return true;
}
/** A map's text for a code, UTF-16BE, no longer than CODE_UNITS. */
const destination = (raw: string) => utf16(raw.slice(0, 2 * CODE_UNITS));

function cmapDecoder(cmap: Cmap, width: number): Decode {
	return (codes, room) => {
		let out = "";
		for (let i = 0; i < codes.length && out.length < room; ) {
			const w = Math.min(widthAt(cmap, codes, i, width), codes.length - i);
			out += cmap.map.get(w * 0x10000 + codeAt(codes, i, w)) ?? "";
			i += w;
		}
		return out.length > room ? out.slice(0, room) : out;
	};
}

/** At least three quarters of a line is printable, or it is noise from a font that could not be decoded. */
function printable(line: string): boolean {
	let good = 0;
	let all = 0;
	for (const c of line) {
		all++;
		if (c >= " " && !(c >= "\x7f" && c <= "\x9f") && c !== "�") good++;
	}
	return good >= all * 0.75;
}

/** The text operators of a content stream, a new line wherever the baseline moves. */
function showText(pdf: Pdf, content: string, font: (name: string) => Decode, limit: number): string[] {
	const lines: string[] = [];
	let line = "";
	let y = 0;
	let leading = 0;
	let decode: Decode = plain;
	const flush = () => {
		const text = line.trim();
		if (text !== "" && printable(text)) lines.push(clean(text).slice(0, LINE_CHARS));
		line = "";
	};
	// what a string shows is paid for as it is made, and made only up to what a line keeps and the work left pays for
	const show = (v: Value | undefined) => {
		const codes = asStr(v);
		const room = Math.min(4 * LINE_CHARS - line.length, pdf.work.room());
		if (codes === undefined || room <= 0) return;
		const text = decode(codes.slice(0, 8 * LINE_CHARS), room) ?? "";
		pdf.work.spend(text.length);
		line += text;
	};
	const moveTo = (ny: number) => {
		if (Math.abs(ny - y) > 0.01) flush();
		y = ny;
	};
	const num = (v: Value | undefined) => (typeof v === "number" ? v : 0);
	const lexer = new Lexer(content, 0, pdf.work);
	const operands: Value[] = [];
	while (lines.length < limit) {
		const t = lexer.value();
		if (t === undefined) break;
		if (!isOp(t)) {
			if (operands.length < 32) operands.push(t);
			continue;
		}
		const [a, b] = operands;
		switch (t.v) {
			case "BT":
				y = 0;
				break;
			case "Tf":
				decode = tagged(a, "name") ? font((a as Name).v) : plain;
				break;
			case "TL":
				leading = num(a);
				break;
			case "TD":
				leading = -num(b);
				moveTo(y + num(b));
				break;
			case "Td":
				moveTo(y + num(b));
				break;
			case "Tm":
				moveTo(num(operands[5]));
				break;
			case "T*":
			case "'":
			case '"':
				flush();
				y -= leading;
				show(t.v === "'" ? a : t.v === '"' ? operands[2] : undefined);
				break;
			case "Tj":
				show(a);
				break;
			case "TJ":
				for (const part of Array.isArray(a) ? a : []) {
					if (typeof part !== "number") show(part);
					else if (part < -200 && !line.endsWith(" ")) line += " ";
				}
				break;
			case "ID": {
				// an inline image's bytes run to the first EI that stands alone
				let at = lexer.i;
				for (;;) {
					at = content.indexOf("EI", at);
					if (at < 0 || (isWhite(content[at - 1]) && (at + 2 >= content.length || isWhite(content[at + 2])))) break;
					at += 2;
				}
				lexer.jump(at < 0 ? content.length : at + 2);
				break;
			}
		}
		operands.length = 0;
	}
	flush();
	return lines.slice(0, limit);
}

// ---------------------------------------------------------------------------------------------------------------------
// PDF text, every page: each font's codes through its ToUnicode map or its encoding, and words and lines told apart by
// where each string is drawn

export type PdfPage = {
	/** Its number, from 1. */
	readonly page: number;
	/**
	 * `text`: it has text, here. `empty`: it draws no text (an image, a scan). `unreadable`: it draws text in fonts
	 * whose codes say nothing readable, so the text is left out. `closed`: its content could not be opened (a filter
	 * this reader does not read, or the budget spent).
	 */
	readonly state: "text" | "empty" | "unreadable" | "closed";
	readonly text: string;
};

export type PdfText = {
	/** The page count (0 when unknown). */
	readonly pages: number;
	readonly title?: string;
	/** Strings and streams are ciphertext: nothing was read. */
	readonly encrypted: boolean;
	/** The pages read, in order from the first: all of them, or as many as it took to pass `maxChars`. */
	readonly read: readonly PdfPage[];
	/** Of the characters drawn on the pages that gave text, how many, and how many of them no font could be read for. */
	readonly glyphs: number;
	readonly lost: number;
	/**
	 * Reading stopped at the work a file may cost, or at what it may inflate: the pages after the last one read were
	 * not read.
	 */
	readonly spent: boolean;
};

const MAX_TREE_NODES = 200_000;
/** What reading a page costs beside its content, so a file of a great many pages pays for each. */
const PAGE_COST = 256;
/** The most characters of forms whose instructions are kept, a file. */
const KEPT_FORM_CHARS = 1_000_000;
const MAX_FORM_DEPTH = 8;
const MAX_STRING = 65_536;

/** A PDF's text, page by page, until it passes `maxChars`. */
export function pdfText(bytes: Uint8Array, maxChars: number): PdfText {
	const { pdf, tree, pages, title, encrypted } = open(bytes);
	const named = title ? { title } : {};
	if (encrypted) return { pages, ...named, encrypted, read: [], glyphs: 0, lost: 0, spent: false };
	const reader = new TextReader(pdf);
	const read: PdfPage[] = [];
	let chars = 0;
	let glyphs = 0;
	let lost = 0;
	let spent = false;
	for (const [node, resources] of pagesOf(pdf, tree)) {
		if (chars >= maxChars) break;
		// the work or the inflating a file may cost is spent: what is left is not read, and is said to be so
		if (pdf.work.room() <= 0 || pdf.budget.left <= 0) {
			spent = true;
			break;
		}
		const page = read.length + 1;
		const content = contentOf(pdf, node);
		if (content === undefined) {
			// a page that did not open because the inflating ran out is not read, not closed
			if (pdf.budget.left <= 0) {
				spent = true;
				break;
			}
			read.push({ page, state: "closed", text: "" });
			continue;
		}
		const shown = reader.page(content, resources, maxChars - chars);
		if (shown.state === "text") {
			glyphs += shown.glyphs;
			lost += shown.lost;
		}
		// a page's text and the line that parts it from the next, so a page stopped at the bound ends the reading
		if (shown.text !== "") chars += shown.text.length + 1;
		read.push({ page, state: shown.state, text: shown.text });
	}
	return { pages: Math.max(pages, read.length), ...named, encrypted, read, glyphs, lost, spent };
}

/**
 * A reading no larger than `pdfText(_, maxChars)` gives: its pages' text within `maxChars` and its title within a
 * line. What a thread hands back is checked against it before it crosses, so no reading larger than its bounds
 * reaches the thread that asked, whatever the parser did.
 */
export function withinBounds(text: PdfText, maxChars: number): boolean {
	let chars = 0;
	for (const page of text.read) chars += page.text.length;
	return chars <= Math.max(0, maxChars) && (text.title?.length ?? 0) <= LINE_CHARS;
}

/**
 * Every page down the tree, in order, with the resources it inherits; when the file has no tree to walk (cut short,
 * or broken), every page object in file order.
 */
function* pagesOf(pdf: Pdf, tree: Dict | undefined): Generator<[Dict, Dict | undefined]> {
	let found = false;
	const stack: [Dict, Dict | undefined][] = tree ? [[tree, undefined]] : [];
	const seen = new Set<Dict>();
	for (let steps = 0; stack.length > 0 && steps < MAX_TREE_NODES; steps++) {
		const [node, inherited] = stack.pop() as [Dict, Dict | undefined];
		if (seen.has(node)) continue;
		seen.add(node);
		const resources = asDict(get(pdf, node, "Resources")) ?? inherited;
		const kids = get(pdf, node, "Kids");
		if (!Array.isArray(kids)) {
			if (node === tree) continue;
			found = true;
			yield [node, resources];
			continue;
		}
		for (let k = kids.length - 1; k >= 0 && stack.length < MAX_TREE_NODES; k--) {
			const kid = asDict(resolve(pdf, kids[k]));
			if (kid) stack.push([kid, resources]);
		}
	}
	if (found) return;
	for (const o of pdf.objects.values()) {
		const node = asDict(o.value);
		if (!node || !isName(node.v.get("Type"), "Page")) continue;
		let resources: Dict | undefined;
		for (let up: Dict | undefined = node, hops = 0; up && !resources && hops < 32; hops++) {
			resources = asDict(get(pdf, up, "Resources"));
			up = asDict(get(pdf, up, "Parent"));
		}
		yield [node, resources];
	}
}

/** A page's content streams as one; empty for a page with none, undefined when none of them opens. */
function contentOf(pdf: Pdf, node: Dict): string | undefined {
	const contents = node.v.get("Contents");
	if (contents === undefined) return "";
	const resolved = resolve(pdf, contents);
	const refs = Array.isArray(resolved) ? resolved.slice(0, 4096) : [contents];
	const parts: string[] = [];
	for (const ref of refs) {
		const data = streamData(pdf, objectOf(pdf, ref));
		if (data !== undefined) parts.push(data);
	}
	return parts.length === 0 && refs.length > 0 ? undefined : parts.join("\n");
}

type Face = {
	/**
	 * Each glyph of a shown string: its text (undefined when its code says nothing readable), its advance as a share
	 * of the font size, and whether it is the one-byte space that word spacing widens. It stops once `glyph` says
	 * false.
	 */
	readonly each: (codes: string, glyph: (text: string | undefined, advance: number, space: boolean) => boolean) => void;
	/** The font gives no widths, so where its strings end is a guess. */
	readonly loose: boolean;
};

const asNumber = (v: Value | undefined, otherwise: number) =>
	typeof v === "number" && Number.isFinite(v) ? v : otherwise;
/**
 * A name, when it is one a PDF may write: no longer than the 127 bytes the format allows. A longer one names nothing
 * this reader knows, and patterns never run over it, however many fonts share it.
 */
const nameOf = (v: Value | undefined) =>
	tagged(v, "name") && (v as Name).v.length <= NAME_CHARS ? (v as Name).v : undefined;
const NAME_CHARS = 127;

/** A simple font: one byte a code, read through its ToUnicode map, else its encoding. */
function simpleFace(pdf: Pdf, font: Dict): Face {
	const texts = encodingOf(pdf, font);
	const unicode = cmapOf(pdf, font.v.get("ToUnicode"))?.map;
	const matrix = get(pdf, font, "FontMatrix");
	const type3 = isName(get(pdf, font, "Subtype"), "Type3");
	const scale = type3 ? Math.abs(asNumber(Array.isArray(matrix) ? matrix[0] : undefined, 0.001)) : 0.001;
	const given = get(pdf, font, "Widths");
	const loose = !Array.isArray(given);
	const fixed = /Courier|Mono/i.test(nameOf(get(pdf, font, "BaseFont")) ?? "");
	const missing = asNumber(get(pdf, asDict(get(pdf, font, "FontDescriptor")), "MissingWidth"), 0);
	const widths = new Float64Array(256).fill((loose ? (fixed ? 600 : 500) : missing) * scale);
	const first = Math.trunc(asNumber(get(pdf, font, "FirstChar"), 0));
	// only the widths of the 256 codes there are, however long the array many fonts may share
	if (Array.isArray(given))
		for (let code = Math.max(0, first); code < 256 && code - first < given.length; code++) {
			const width = resolve(pdf, given[code - first]);
			if (typeof width === "number") widths[code] = width * scale;
		}
	return {
		loose,
		each: (codes, glyph) => {
			for (let i = 0; i < codes.length; i++) {
				const code = codes.charCodeAt(i) & 255;
				// a ToUnicode map written for two-byte codes still names this font's one-byte ones
				const mapped = unicode?.get(0x10000 + code) ?? unicode?.get(0x20000 + code);
				if (!glyph(mapped || texts[code], widths[code] as number, code === 32)) return;
			}
		},
	};
}

/**
 * What each of a simple font's 256 codes draws: its base encoding, then the glyphs /Differences names. An encoding
 * dictionary many fonts share is read once for each base it is laid over, each item it walks paid for.
 */
function encodingOf(pdf: Pdf, font: Dict): Encoding {
	const encoding = get(pdf, font, "Encoding");
	const dict = asDict(encoding);
	const named = nameOf(encoding) ?? nameOf(get(pdf, dict, "BaseEncoding")) ?? "";
	const base = (ENCODINGS as Record<string, Encoding | undefined>)[named] ?? builtIn(pdf, font);
	if (dict === undefined) return base;
	const laid = pdf.encodings.get(dict) ?? new Map<Encoding, Encoding>();
	pdf.encodings.set(dict, laid);
	const known = laid.get(base);
	if (known !== undefined) return known;
	const table = differencesOver(pdf, base, get(pdf, dict, "Differences"));
	laid.set(base, table);
	return table;
}

function differencesOver(pdf: Pdf, base: Encoding, differences: Value | undefined): Encoding {
	if (!Array.isArray(differences)) return base;
	const table = [...base];
	let code = 0;
	const items = differences.slice(0, 2048);
	pdf.work.spend(items.length);
	for (const item of items) {
		const v = resolve(pdf, item);
		if (typeof v === "number") code = v;
		else if (tagged(v, "name")) {
			const name = nameOf(v);
			if (code >= 0 && code < 256) table[code] = name === undefined ? undefined : glyphText(name);
			code++;
		}
	}
	return table;
}

const NOTHING: Encoding = Array.from({ length: 256 }, () => undefined);

/** The encoding a font has of its own, when its dictionary names none. */
function builtIn(pdf: Pdf, font: Dict): Encoding {
	if (isName(get(pdf, font, "Subtype"), "Type3")) return NOTHING;
	const descriptor = asDict(get(pdf, font, "FontDescriptor"));
	// a Type 1 font program says it in clear text, before its encrypted part
	const file = objectOf(pdf, descriptor?.v.get("FontFile"));
	if (file !== undefined && !pdf.programs.has(file))
		pdf.programs.set(file, programEncoding(pdf, streamData(pdf, file)));
	return (file && pdf.programs.get(file)) ?? byName(pdf, font);
}

/** The encoding a Type 1 font program writes in clear text, before its encrypted part; undefined without a program. */
function programEncoding(pdf: Pdf, program: string | undefined): Encoding | undefined {
	if (program === undefined) return undefined;
	const at = program.indexOf("/Encoding");
	const head = at < 0 ? "" : program.slice(at, at + 32_768);
	if (at < 0 || /^\/Encoding\s{1,8}StandardEncoding/.test(head)) return ENCODINGS.StandardEncoding;
	pdf.work.spend(head.length);
	const table: (string | undefined)[] = [...NOTHING];
	const end = head.indexOf("eexec");
	for (const put of (end < 0 ? head : head.slice(0, end)).matchAll(
		/dup\s{1,8}(\d{1,3})\s{0,8}\/([^\s/()<>[\]{}%]{1,64})\s{1,8}put/g,
	)) {
		const code = Number(put[1]);
		if (code < 256) table[code] = glyphText(put[2] as string);
	}
	return table;
}

/** The encoding a font without a program it can be read from has, by its name and type. */
function byName(pdf: Pdf, font: Dict): Encoding {
	const name = (nameOf(get(pdf, font, "BaseFont")) ?? "").replace(/^[A-Z]{6}\+/, "");
	// the two standard fonts that are all symbols, each in an encoding of its own
	if (/^(Symbol|ZapfDingbats)/.test(name)) return NOTHING;
	return isName(get(pdf, font, "Subtype"), "TrueType") ? ENCODINGS.WinAnsiEncoding : ENCODINGS.StandardEncoding;
}

/**
 * A composite font: codes of two bytes (or as its ToUnicode map's codespace says), read through that map, or as
 * UTF-16 when its encoding says they are. Any other without a map says nothing readable.
 */
function compositeFace(pdf: Pdf, font: Dict): Face {
	const descendants = get(pdf, font, "DescendantFonts");
	const descendant = asDict(resolve(pdf, Array.isArray(descendants) ? descendants[0] : descendants));
	const dw = asNumber(get(pdf, descendant, "DW"), 1000);
	const w = get(pdf, descendant, "W");
	const widths = Array.isArray(w) ? widthsOf(pdf, w) : new Map<number, number>();
	const encoding = nameOf(get(pdf, font, "Encoding")) ?? "";
	const identity = /^Identity-[HV]$/.test(encoding);
	// codes that are UTF-16 already: a predefined Unicode encoding, or a ToUnicode that is the identity by name
	const utf16 =
		/-(UCS2|UTF16)-[HV]$/.test(encoding) || /^Identity-[HV]$/.test(nameOf(get(pdf, font, "ToUnicode")) ?? "");
	const unicode = cmapOf(pdf, font.v.get("ToUnicode"));
	return {
		loose: false,
		each: (codes, glyph) => {
			for (let i = 0; i < codes.length; ) {
				const wide = Math.min(identity || utf16 || !unicode ? 2 : widthAt(unicode, codes, i, 2), codes.length - i);
				const code = codeAt(codes, i, wide);
				const text = unicode?.map.get(wide * 0x10000 + code) || (utf16 ? String.fromCharCode(code) : undefined);
				if (!glyph(text, (identity ? (widths.get(code) ?? dw) : dw) / 1000, wide === 1 && code === 32)) return;
				i += wide;
			}
		},
	};
}

/** A composite font's /W array as each code's width, read once however many fonts share it, each width paid for. */
function widthsOf(pdf: Pdf, w: Value[]): Map<number, number> {
	const known = pdf.widths.get(w);
	if (known) return known;
	const widths = new Map<number, number>();
	const set = (code: number, width: number) => {
		pdf.work.spend(widths.has(code) ? 1 : EXPANSION_COST);
		widths.set(code, width);
	};
	const more = () => widths.size < 70_000 && pdf.work.room() > 0;
	for (let i = 0; i + 1 < w.length && more(); ) {
		const first = resolve(pdf, w[i]);
		const next = resolve(pdf, w[i + 1]);
		if (typeof first !== "number") break;
		if (Array.isArray(next)) {
			for (let k = 0; k < next.length && more(); k++) {
				const width = next[k];
				if (typeof width === "number") set(first + k, width);
			}
			i += 2;
			continue;
		}
		const width = resolve(pdf, w[i + 2]);
		if (typeof next !== "number" || typeof width !== "number") break;
		for (let code = first; code <= next && more(); code++) set(code, width);
		i += 3;
	}
	pdf.widths.set(w, widths);
	return widths;
}

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** `m` then `n`, as PDF composes them: a point goes through `m` first. */
const mul = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[1] * n[2],
	m[0] * n[1] + m[1] * n[3],
	m[2] * n[0] + m[3] * n[2],
	m[2] * n[1] + m[3] * n[3],
	m[4] * n[0] + m[5] * n[2] + n[4],
	m[4] * n[1] + m[5] * n[3] + n[5],
];
const asMatrix = (v: readonly (Value | undefined)[]): Matrix => [
	asNumber(v[0], 1),
	asNumber(v[1], 0),
	asNumber(v[2], 0),
	asNumber(v[3], 1),
	asNumber(v[4], 0),
	asNumber(v[5], 0),
];

/** A page's text as it gathers, and where the last string drawn ended, on the page. */
type Sink = {
	readonly lines: string[];
	line: string;
	/** The line ends in a space: kept beside it, since asking a line built piece by piece flattens it each time. */
	spaced: boolean;
	chars: number;
	readonly room: number;
	glyphs: number;
	lost: number;
	/** The last string's end, its direction (a unit vector), its font's size across and along the line, and whether that end is a guess. */
	last?: { x: number; y: number; ux: number; uy: number; em: number; tall: number; loose: boolean };
};

type Shown = {
	readonly state: PdfPage["state"];
	readonly text: string;
	readonly glyphs: number;
	readonly lost: number;
};

const LIGATURES: Record<string, string> = { ﬀ: "ff", ﬁ: "fi", ﬂ: "fl", ﬃ: "ffi", ﬄ: "ffl", ﬅ: "st", ﬆ: "st" };
const SPELLED = /[ﬀ-ﬆ\u2e80-\u2ef3\u2f00-\u2fd5]/;
/** Ligatures as their letters, and the radicals some producers write for the ideographs they look like. */
const spelled = (text: string) =>
	SPELLED.test(text)
		? text
				.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)
				.replace(/[\u2e80-\u2ef3\u2f00-\u2fd5]/g, (c) => c.normalize("NFKC"))
		: text;
/** The first `n` UTF-16 units of `text` at most, never half a surrogate pair. */
function upTo(text: string, n: number): string {
	if (text.length <= n) return text;
	let end = Math.max(0, n);
	const last = text.charCodeAt(end - 1);
	if (end > 0 && last >= 0xd800 && last <= 0xdbff) end--;
	return text.slice(0, end);
}

/** More than three in ten of its characters are private-use or replacement ones: a map that names no real text. */
function noise(text: string): boolean {
	let bad = 0;
	let all = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		if (c <= 0x20) continue;
		all++;
		if ((c >= 0xe000 && c <= 0xf8ff) || c === 0xfffd) bad++;
	}
	return all >= 8 && bad > all * 0.3;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const RTL_ALL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/g;
const LETTERS = /\p{L}/gu;
/** Left-to-right text inside a right-to-left line: Latin words and numbers, with what joins them. */
const LTR_RUN = /[\p{Script=Latin}\p{N}](?:[\p{Script=Latin}\p{N} .,:;/%@+-]*[\p{Script=Latin}\p{N}])?/gu;
const MIRRORED: Record<string, string> = {
	"(": ")",
	")": "(",
	"[": "]",
	"]": "[",
	"{": "}",
	"}": "{",
	"«": "»",
	"»": "«",
};
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const reversed = (text: string) =>
	Array.from(graphemes.segment(text), (part) => part.segment)
		.reverse()
		.join("");

/**
 * A line as it is read. A PDF draws Hebrew and Arabic left to right, last letter first, Arabic in the shapes each
 * letter takes in its place; a line that is mostly such letters is turned round, the Latin words and numbers in it
 * kept as they were, and its letters given back their plain form.
 */
function readingOrder(line: string): string {
	if (!RTL.test(line)) return line;
	const rtl = line.match(RTL_ALL)?.length ?? 0;
	if (rtl * 2 <= (line.match(LETTERS)?.length ?? 0)) return line;
	return reversed(line)
		.replace(/[()[\]{}«»]/g, (c) => MIRRORED[c] ?? c)
		.replace(LTR_RUN, reversed)
		.replace(/[\ufb1d-\ufdff\ufe70-\ufefc]/g, (c) => c.normalize("NFKC"));
}

/** An operator of a content stream, the operands before it (32 at most), and what lexing them cost. */
type Instruction = { readonly op: string; readonly operands: Value[]; readonly cost: number };

const NO_OPERANDS: Value[] = [];

/** A content stream's instructions as they are lexed, paid from `work`, an inline image's bytes passed over. */
function* instructions(content: string, work: Work): Generator<Instruction> {
	const lexer = new Lexer(content, 0, work);
	let operands: Value[] = [];
	let from = 0;
	for (;;) {
		const t = lexer.value();
		if (t === undefined) return;
		if (!isOp(t)) {
			if (operands.length < 32) operands.push(t);
			continue;
		}
		if (t.v === "ID") {
			// an inline image's bytes run to the first EI that stands alone
			let at = lexer.i;
			for (;;) {
				at = content.indexOf("EI", at);
				if (at < 0 || (isWhite(content[at - 1]) && (at + 2 >= content.length || isWhite(content[at + 2])))) break;
				at += 2;
			}
			lexer.jump(at < 0 ? content.length : at + 2);
		}
		yield { op: t.v, operands: operands.length === 0 ? NO_OPERANDS : operands, cost: lexer.i - from };
		from = lexer.i;
		if (operands.length > 0) operands = [];
	}
}

/** Reads pages' content streams, one PDF's: its fonts and forms are opened once, and its work is counted. */
class TextReader {
	readonly pdf: Pdf;
	readonly faces = new Map<Dict, Face>();
	/** Each form's content, and its instructions once lexed while there was room to keep them. */
	readonly forms = new Map<PdfObject, { data: string; kept?: Instruction[] } | undefined>();
	/** Characters of forms whose instructions are kept, so what is kept stays bounded. */
	kept = 0;

	constructor(pdf: Pdf) {
		this.pdf = pdf;
	}

	/** A page's text, its work paid from a page's share of the file's (the file's own left as it found it). */
	page(content: string, resources: Dict | undefined, room: number): Shown {
		const sink: Sink = { lines: [], line: "", spaced: false, chars: 0, room, glyphs: 0, lost: 0 };
		const file = this.pdf.work;
		file.spend(PAGE_COST);
		this.pdf.work = new Work(PAGE_WORK, file);
		try {
			this.run(instructions(content, this.pdf.work), false, resources, IDENTITY, 0, sink);
		} finally {
			this.pdf.work = file;
		}
		this.newLine(sink);
		const text = sink.lines.join("\n");
		const { glyphs, lost } = sink;
		const state =
			glyphs === 0 || (lost === 0 && text === "")
				? "empty"
				: lost > glyphs / 2 || text === "" || noise(text)
					? "unreadable"
					: "text";
		return { state, text: state === "text" ? text : "", glyphs, lost };
	}

	private face(fonts: Dict | undefined, name: string): Face | undefined {
		const font = asDict(get(this.pdf, fonts, name));
		if (!font) return undefined;
		let face = this.faces.get(font);
		if (!face) {
			this.pdf.work.spend(FACE_COST);
			face = isName(get(this.pdf, font, "Subtype"), "Type0")
				? compositeFace(this.pdf, font)
				: simpleFace(this.pdf, font);
			this.faces.set(font, face);
		}
		return face;
	}

	/**
	 * The line ends: put in reading order, which may lengthen it (an Arabic ligature in its letters), so it is held to
	 * what the page has left after, and paid for.
	 */
	private newLine(sink: Sink): void {
		const ordered = readingOrder(clean(sink.line).trimEnd());
		this.pdf.work.spend(ordered.length);
		const text = upTo(ordered, sink.room - sink.chars);
		sink.line = "";
		sink.spaced = false;
		if (text.trim() === "") return;
		sink.lines.push(text);
		sink.chars += text.length + 1;
	}

	/** `piece` drawn from (x, y): a new line when it left the last string's baseline, a space when it left a gap. */
	private place(sink: Sink, piece: string, x: number, y: number, at: NonNullable<Sink["last"]>, moved: boolean): void {
		const last = sink.last;
		if (last) {
			const dx = x - last.x;
			const dy = y - last.y;
			const along = dx * last.ux + dy * last.uy;
			const across = Math.abs(dy * last.ux - dx * last.uy);
			const tall = Math.max(at.tall, last.tall);
			const turned = at.ux * last.ux + at.uy * last.uy < 0.9;
			if (turned || across > 0.45 * tall || along < -2 * tall) this.newLine(sink);
			else {
				const gap = last.loose ? moved : along > 0.18 * Math.max(at.em, last.em);
				if ((gap || along < -0.5 * tall) && sink.line !== "" && !sink.spaced && !piece.startsWith(" "))
					sink.line += " ";
			}
		}
		sink.line += piece;
		sink.spaced = piece.endsWith(" ");
	}

	/**
	 * Draw `source`'s instructions. Instructions lexed as they are read are paid for by the lexer; ones kept from an
	 * earlier lexing (`replay`) are paid for again, each as it costs to lex, so a form drawn many times costs each time.
	 */
	private run(
		source: Iterable<Instruction>,
		replay: boolean,
		resources: Dict | undefined,
		base: Matrix,
		depth: number,
		sink: Sink,
	): void {
		const pdf = this.pdf;
		const fonts = asDict(get(pdf, resources, "Font"));
		const xobjects = asDict(get(pdf, resources, "XObject"));
		let state = { ctm: base, face: undefined as Face | undefined, size: 0, tc: 0, tw: 0, th: 1, leading: 0 };
		const saved: (typeof state)[] = [];
		let tm = IDENTITY;
		let tlm = IDENTITY;
		// the pen was set down somewhere since the last string, not left where that string ended
		let moved = true;
		const num = (v: Value | undefined) => asNumber(v, 0);
		const advance = (tx: number) => {
			tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + tx * tm[0], tm[5] + tx * tm[1]];
		};
		const lineTo = (tx: number, ty: number) => {
			tlm = mul([1, 0, 0, 1, tx, ty], tlm);
			tm = tlm;
			moved = true;
		};
		const show = (v: Value | undefined) => {
			const codes = asStr(v);
			const { face, size, tc, tw, th, ctm } = state;
			if (codes === undefined || face === undefined) return;
			const m = mul(tm, ctm);
			const across = Math.hypot(m[0], m[1]);
			let piece = "";
			let width = 0;
			// a string is made no longer than the page's characters left and the work left pay for
			const room = Math.min(sink.room - sink.chars - sink.line.length, pdf.work.room());
			face.each(codes.length > MAX_STRING ? codes.slice(0, MAX_STRING) : codes, (text, w, space) => {
				sink.glyphs++;
				// spelled out as it is made, so what is measured and paid for is what the page will hold
				if (text === undefined) sink.lost++;
				else piece += spelled(text);
				width += (w * size + tc + (space ? tw : 0)) * th;
				return piece.length < room;
			});
			// what the string made is paid for, as what it is drawn from was, and no more of it is kept than room
			pdf.work.spend(piece.length);
			piece = upTo(piece, room);
			const at = {
				x: 0,
				y: 0,
				ux: across > 0 ? m[0] / across : 1,
				uy: across > 0 ? m[1] / across : 0,
				em: Math.abs(size) * across,
				tall: Math.abs(size) * Math.hypot(m[2], m[3]),
				loose: face.loose,
			};
			if (piece !== "") this.place(sink, piece, m[4], m[5], at, moved);
			advance(width);
			if (piece === "") return;
			const end = mul(tm, ctm);
			sink.last = { ...at, x: end[4], y: end[5] };
			moved = false;
		};
		for (const { op, operands, cost } of source) {
			if (replay) pdf.work.spend(cost);
			if (pdf.work.room() <= 0 || sink.chars + sink.line.length >= sink.room) break;
			const [a, b] = operands;
			switch (op) {
				case "q":
					if (saved.length < 256) saved.push({ ...state });
					break;
				case "Q":
					state = saved.pop() ?? state;
					break;
				case "cm":
					state.ctm = mul(asMatrix(operands), state.ctm);
					break;
				case "BT":
					tm = tlm = IDENTITY;
					moved = true;
					break;
				case "Tf":
					state.face = tagged(a, "name") ? this.face(fonts, (a as Name).v) : undefined;
					state.size = num(b);
					break;
				case "Tc":
					state.tc = num(a);
					break;
				case "Tw":
					state.tw = num(a);
					break;
				case "Tz":
					state.th = num(a) / 100;
					break;
				case "TL":
					state.leading = num(a);
					break;
				case "TD":
					state.leading = -num(b);
					lineTo(num(a), num(b));
					break;
				case "Td":
					lineTo(num(a), num(b));
					break;
				case "Tm":
					tm = tlm = asMatrix(operands);
					moved = true;
					break;
				case "T*":
					lineTo(0, -state.leading);
					break;
				case "'":
					lineTo(0, -state.leading);
					show(a);
					break;
				case '"':
					state.tw = num(a);
					state.tc = num(b);
					lineTo(0, -state.leading);
					show(operands[2]);
					break;
				case "Tj":
					show(a);
					break;
				case "TJ":
					for (const part of Array.isArray(a) ? a : []) {
						if (sink.chars + sink.line.length >= sink.room) break;
						if (typeof part !== "number") show(part);
						else {
							advance((-part / 1000) * state.size * state.th);
							if (part < -200) moved = true;
						}
					}
					break;
				case "Do": {
					const object = objectOf(pdf, xobjects?.v.get(tagged(a, "name") ? (a as Name).v : ""));
					const form = asDict(object?.value);
					if (!object || !form || depth >= MAX_FORM_DEPTH || !isName(get(pdf, form, "Subtype"), "Form")) break;
					if (!this.forms.has(object)) {
						const data = streamData(pdf, object);
						this.forms.set(object, data === undefined ? undefined : { data });
					}
					const entry = this.forms.get(object);
					if (entry === undefined) break;
					const matrix = get(pdf, form, "Matrix");
					const within = mul(Array.isArray(matrix) ? asMatrix(matrix) : IDENTITY, state.ctm);
					const inner = asDict(get(pdf, form, "Resources")) ?? resources;
					if (entry.kept) {
						this.run(entry.kept, true, inner, within, depth + 1, sink);
						break;
					}
					// lexed once and kept, while what is kept stays small; a larger form is lexed again each time
					const live = instructions(entry.data, pdf.work);
					if (this.kept + entry.data.length > KEPT_FORM_CHARS) {
						this.run(live, false, inner, within, depth + 1, sink);
						break;
					}
					this.kept += entry.data.length;
					entry.kept = [...live];
					this.run(entry.kept, false, inner, within, depth + 1, sink);
					break;
				}
			}
		}
	}
}
