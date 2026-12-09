/**
 * A message's links as the owner sees them, rendered through the real `Markdown` (Streamdown and banda's sanitizer,
 * hardener and `Link`): a web page opens, banda's own links are drawn as theirs, and any other link is its words alone,
 * never "[blocked]" nor a target that goes anywhere.
 */
import { createElement } from "react";
import { prerender } from "react-dom/static";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let Markdown: typeof import("./Markdown.tsx").Markdown;

beforeAll(async () => {
	// the API client reads the page's address when it loads; `Markdown` reaches it through a blob's link
	vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
	vi.stubGlobal("history", { replaceState: () => {} });
	vi.stubGlobal("addEventListener", () => {});
	({ Markdown } = await import("./Markdown.tsx"));
});

afterAll(() => {
	vi.unstubAllGlobals();
});

async function render(markdown: string): Promise<string> {
	const { prelude } = await prerender(createElement(Markdown, null, markdown));
	return new Response(prelude).text();
}

/** The links a rendered message holds: each `<a>`'s href, `null` for one with none. */
const hrefs = (html: string) =>
	[...html.matchAll(/<a\b[^>]*?>/g)].map((a) => /\shref="([^"]*)"/.exec(a[0])?.[1] ?? null);

const hex64 = "0123456789abcdef".repeat(4);

const OPENS: readonly [string, string, string][] = [
	["https", "[x](https://example.com/a)", "https://example.com/a"],
	["http", "[x](http://example.com/a)", "http://example.com/a"],
	["parentheses in the target", "[x](https://e.com/a_(b))", "https://e.com/a_(b)"],
	["mailto", "[x](mailto:a@b.c)", "mailto:a@b.c"],
	["tel", "[x](tel:+34600000000)", "tel:+34600000000"],
	["a fragment", "[x](#anchor)", "#anchor"],
	["a bare URL", "see https://a.b/c now", "https://a.b/c"],
	["a bare address", "write a@b.c now", "mailto:a@b.c"],
];

const WORDS: readonly [string, string][] = [
	["www. without a scheme", "[x](www.example.com)"],
	["a host and a path", "[x](example.com/path)"],
	["a network path", "[x](//example.com)"],
	["an absolute path", "[x](/path)"],
	["./", "[x](./a.md)"],
	["../", "[x](../a.md)"],
	["a repo's file", "[x](docs/web.md)"],
	["a repo's file at a line", "[x](src/core/x.ts#L10)"],
	["nostr npub", "[x](nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq)"],
	["nostr nevent", "[x](nostr:nevent1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq)"],
	["file", "[x](file:///tmp/x)"],
	["obsidian", "[x](obsidian://open?vault=a&file=b)"],
	["vscode", "[x](vscode://file/tmp/x.ts)"],
	["a scheme that does not exist", "[x](harness://session/1)"],
	["javascript", "[x](javascript:alert(1))"],
	["data", "[x](data:text/html,x)"],
	["an empty target", "[x]()"],
	["a target with spaces", "[x](<a b.md>)"],
	["a blob of the wrong length", "[x](sha256:abcdef12)"],
	["in a list", "- [x](harness://session/1)"],
	["in a table", "| a |\n|---|\n| [x](harness://session/1) |"],
	["in bold", "**[x](harness://session/1)**"],
];

describe("a message's links", () => {
	it.each(OPENS)("%s opens its page", async (_name, markdown, href) => {
		const html = await render(markdown);
		expect(hrefs(html)).toEqual([href]);
		expect(html).not.toMatch(/blocked/i);
	});

	it.each(WORDS)("%s is its words alone", async (_name, markdown) => {
		const html = await render(markdown);
		expect(hrefs(html)).toEqual([]);
		expect(html).toContain(">x<");
		expect(html).not.toMatch(/blocked/i);
	});

	it("a blob of 64 hex digits is the file itself", async () => {
		const html = await render(`[report.pdf](sha256:${hex64})`);
		// the file's chip, its name in it, until its bytes are read
		expect(html).toMatch(/lucide-file[\s\S]*<span class="truncate">report\.pdf<\/span>/);
		expect(hrefs(html)).toEqual([]);
		expect(html).not.toMatch(/blocked/i);
	});

	it.each([
		["an artifact", "[x](artifact:0123456789abcdef)"],
		["an artifact of the wrong length", "[x](artifact:0123)"],
	])("%s outside a message's text is its words", async (_name, markdown) => {
		const html = await render(markdown);
		expect(html).toContain('<span data-artifact-link="words">x</span>');
		expect(html).not.toMatch(/blocked/i);
	});

	it.each([
		["an object's id", "[x](object:calendar/evt_1)", "object:calendar/evt_1"],
		["a room's entry", "[x](group:1/2)", "#/g/1?at=2"],
	])("%s keeps banda's own target", async (_name, markdown, href) => {
		const html = await render(markdown);
		expect(hrefs(html)).toEqual([href]);
		expect(html).not.toMatch(/blocked/i);
	});

	it("a chat's entry is a source link, never blocked", async () => {
		const html = await render("[x](chat:1/2)");
		expect(html).toContain('data-source-kind="message"');
		expect(html).not.toMatch(/blocked/i);
	});
});
