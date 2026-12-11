/**
 * What a simple PDF font's codes mean when it carries no ToUnicode map: the three base encodings (ISO 32000-1, Annex
 * D) and the PostScript glyph names an /Encoding's /Differences or a Type 1 font program gives its codes. Latin, Greek,
 * the punctuation and the mathematics TeX and office software write; a name outside it reads as nothing, and the
 * reader counts it as a character it could not read.
 */

const ASCII =
	"space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma " +
	"hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question " +
	"at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore " +
	"grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde";

/** U+00A1 to U+00FF, the accented letters left to `accented`. */
const LATIN1 =
	"exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot " +
	"sfthyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla " +
	"onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown";

const GREEK_UPPER =
	"Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho . Sigma Tau Upsilon Phi " +
	"Chi Psi Omega";
const GREEK_LOWER =
	"alpha beta gamma delta epsilon zeta eta theta iota kappa lambda . nu xi omicron pi rho sigma1 sigma tau upsilon " +
	"phi chi psi omega";

/** Every other name, as `name:hex` (several code points joined by `_`). */
const OTHER =
	"nbspace:20 nonbreakingspace:20 visiblespace:20 softhyphen:2d hyphenminus:2d minus:2212 AE:c6 ae:e6 Eth:d0 eth:f0 " +
	"Thorn:de thorn:fe Oslash:d8 oslash:f8 germandbls:df multiply:d7 divide:f7 dotlessi:131 dotlessj:237 Lslash:141 " +
	"lslash:142 OE:152 oe:153 florin:192 circumflex:2c6 caron:2c7 breve:2d8 dotaccent:2d9 ring:2da ogonek:2db " +
	"tilde:2dc hungarumlaut:2dd quoteleft:2018 quoteright:2019 quotesinglbase:201a quotedblleft:201c " +
	"quotedblright:201d quotedblbase:201e dagger:2020 daggerdbl:2021 bullet:2022 ellipsis:2026 perthousand:2030 " +
	"guilsinglleft:2039 guilsinglright:203a fraction:2044 Euro:20ac trademark:2122 endash:2013 emdash:2014 " +
	"ff:66_66 fi:66_69 fl:66_6c ffi:66_66_69 ffl:66_66_6c " +
	"theta1:3d1 phi1:3d5 omega1:3d6 pi1:3d6 rho1:3f1 epsilon1:3b5 Upsilon1:3d2 " +
	"lessequal:2264 greaterequal:2265 notequal:2260 approxequal:2248 equivalence:2261 infinity:221e partialdiff:2202 " +
	"summation:2211 product:220f integral:222b radical:221a proportional:221d element:2208 notelement:2209 owner:220b " +
	"intersection:2229 union:222a unionmulti:228e propersubset:2282 propersuperset:2283 reflexsubset:2286 " +
	"reflexsuperset:2287 notsubset:2284 emptyset:2205 gradient:2207 nabla:2207 logicaland:2227 logicalor:2228 " +
	"universal:2200 existential:2203 therefore:2234 similar:223c similarequal:2243 congruent:2245 " +
	"equivasymptotic:224d perpendicular:22a5 latticetop:22a4 turnstileleft:22a2 turnstileright:22a3 angle:2220 " +
	"dotmath:22c5 asteriskmath:2217 star:22c6 diamondmath:22c4 circleplus:2295 circleminus:2296 circlemultiply:2297 " +
	"circledivide:2298 circledot:2299 openbullet:25e6 minusplus:2213 lessmuch:226a greatermuch:226b precedes:227a " +
	"follows:227b precedesequal:2aaf followsequal:2ab0 arrowleft:2190 arrowup:2191 arrowright:2192 arrowdown:2193 " +
	"arrowboth:2194 arrowupdn:2195 arrownortheast:2197 arrowsoutheast:2198 arrowdblleft:21d0 arrowdblup:21d1 " +
	"arrowdblright:21d2 arrowdbldown:21d3 arrowdblboth:21d4 mapsto:21a6 angleleft:27e8 angleright:27e9 " +
	"angbracketleft:27e8 angbracketright:27e9 floorleft:230a floorright:230b ceilingleft:2308 ceilingright:2309 " +
	"bardbl:2016 lozenge:25ca triangle:25b3 triangleright:25b7 triangleleft:25c1 prime:2032 minute:2032 second:2033 " +
	"aleph:2135 Ifraktur:2111 Rfraktur:211c Ifractur:2111 Rfractur:211c weierstrass:2118 lscript:2113 ell:2113 " +
	"flat:266d natural:266e sharp:266f spade:2660 club:2663 heart:2665 diamond:2666 checkmark:2713 " +
	"Scedilla:15e scedilla:15f Dcroat:110 dcroat:111 Hbar:126 hbar:127 kgreenlandic:138 Eng:14a eng:14b Tbar:166 " +
	"tbar:167 longs:17f Idotaccent:130 Idot:130 mu1:b5 Omega1:2126 Delta1:2206";

const ACCENTS: Record<string, number> = {
	grave: 0x300,
	acute: 0x301,
	circumflex: 0x302,
	tilde: 0x303,
	macron: 0x304,
	breve: 0x306,
	dotaccent: 0x307,
	dieresis: 0x308,
	ring: 0x30a,
	hungarumlaut: 0x30b,
	caron: 0x30c,
	commaaccent: 0x326,
	cedilla: 0x327,
	ogonek: 0x328,
};

const NAMES = new Map<string, string>();
const ranges: [names: string, from: number][] = [
	[ASCII, 0x20],
	[LATIN1, 0xa1],
	[GREEK_UPPER, 0x391],
	[GREEK_LOWER, 0x3b1],
];
for (const [names, from] of ranges)
	for (const [i, name] of names.split(" ").entries()) NAMES.set(name, String.fromCharCode(from + i));
NAMES.set("mu", "μ");
NAMES.set("sfthyphen", "-");
NAMES.delete(".");
for (const pair of OTHER.split(" ")) {
	const [name, hex] = pair.split(":") as [string, string];
	NAMES.set(name, String.fromCodePoint(...hex.split("_").map((h) => Number.parseInt(h, 16))));
}

const point = (hex: string) => {
	const code = Number.parseInt(hex, 16);
	return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : undefined;
};

/** The text a glyph name stands for, or undefined when the name says nothing (`g12`, `cid7`, `.notdef`). */
export function glyphText(name: string): string | undefined {
	const known = NAMES.get(name);
	if (known !== undefined) return known;
	// a variant of a glyph (`a.sc`, `one.oldstyle`) reads as the glyph; a ligature's parts are joined by `_`
	const dot = name.indexOf(".");
	if (dot > 0) return glyphText(name.slice(0, dot));
	if (name.includes("_") && name.length <= 64) {
		const parts = name.split("_").map((part) => (part === "" ? undefined : glyphText(part)));
		return parts.every((part) => part !== undefined) ? parts.join("") : undefined;
	}
	const uni = /^uni((?:[0-9A-F]{4}){1,4})$/.exec(name);
	if (uni) {
		const points = (uni[1] as string).match(/.{4}/g)?.map(point) ?? [];
		return points.every((p) => p !== undefined) ? points.join("") : undefined;
	}
	const u = /^u([0-9A-F]{4,6})$/.exec(name);
	if (u) return point(u[1] as string);
	const accented = /^([A-Za-z])([a-z]{4,12})$/.exec(name);
	const mark = accented ? ACCENTS[accented[2] as string] : undefined;
	if (accented && mark !== undefined) return ((accented[1] as string) + String.fromCharCode(mark)).normalize("NFC");
	// TeX's extensible symbols, each in several sizes: `parenleftbig`, `summationdisplay`
	const sized = /^([A-Za-z]{3,24}?)(big|Big|bigg|Bigg|text|display)$/.exec(name);
	return sized ? NAMES.get(sized[1] as string) : undefined;
}

const STANDARD_HIGH =
	"a1:a1 a2:a2 a3:a3 a4:2044 a5:a5 a6:192 a7:a7 a8:a4 a9:27 aa:201c ab:ab ac:2039 ad:203a ae:fb01 af:fb02 b1:2013 " +
	"b2:2020 b3:2021 b4:b7 b6:b6 b7:2022 b8:201a b9:201e ba:201d bb:bb bc:2026 bd:2030 bf:bf c1:60 c2:b4 c3:2c6 " +
	"c4:2dc c5:af c6:2d8 c7:2d9 c8:a8 ca:2da cb:b8 cd:2dd ce:2db cf:2c7 d0:2014 e1:c6 e3:aa e8:141 e9:d8 ea:152 " +
	"eb:ba f1:e6 f5:131 f8:142 f9:f8 fa:153 fb:df";

export type Encoding = readonly (string | undefined)[];

function decoded(label: string): Encoding {
	const decoder = new TextDecoder(label);
	return Array.from({ length: 256 }, (_, code) => (code < 0x20 ? undefined : decoder.decode(Uint8Array.of(code))));
}

function standard(): Encoding {
	const table: (string | undefined)[] = Array.from({ length: 256 }, (_, code) =>
		code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : undefined,
	);
	table[0x27] = "’";
	table[0x60] = "‘";
	for (const pair of STANDARD_HIGH.split(" ")) {
		const [code, hex] = pair.split(":") as [string, string];
		table[Number.parseInt(code, 16)] = String.fromCharCode(Number.parseInt(hex, 16));
	}
	return table;
}

/** The base encodings a font names: WinAnsi is Windows-1252 and MacRoman is the WHATWG `macintosh`. */
export const ENCODINGS: Record<"WinAnsiEncoding" | "MacRomanEncoding" | "StandardEncoding", Encoding> = {
	WinAnsiEncoding: decoded("windows-1252"),
	MacRomanEncoding: decoded("macintosh"),
	StandardEncoding: standard(),
};
