import { describe, expect, it } from "vitest";
import { callUrl, fileType, safeObjectUrl } from "./Object.tsx";

describe("connection object links", () => {
	it("accepts the declared Gmail message URL and GitHub object URLs", () => {
		expect(safeObjectUrl("https://mail.google.com/mail/u/0/#all/abc_123-xy")).toBeUndefined();
		expect(safeObjectUrl("https://github.com/banda/repo/pull/42")).toBe("https://github.com/banda/repo/pull/42");
	});

	it("rejects Gmail lookalikes, non-message paths and credentialed URLs", () => {
		for (const value of [
			"https://mail.google.com.evil.example/mail/u/0/#all/id",
			"https://mail.google.com/mail/u/0/#settings/general",
			"https://mail.google.com/mail/u/0/#all/id?next=https://evil.example",
			"https://user:pass@mail.google.com/mail/u/0/#all/id",
			"http://mail.google.com/mail/u/0/#all/id",
		])
			expect(safeObjectUrl(value)).toBeUndefined();
	});
});

describe("a Drive file's type in words", () => {
	it("names Google's own kinds, never their raw type, and keeps an ordinary file's type", () => {
		expect(fileType({ kind: "file", mimeType: "application/vnd.google-apps.drawing" })).toBe("Google Drawing");
		expect(fileType({ kind: "file", mimeType: "application/vnd.google-apps.shortcut" })).toBe("Shortcut");
		expect(fileType({ kind: "file", mimeType: "application/vnd.google-apps.unheardof" })).toBe("Google file");
		expect(fileType({ kind: "file", mimeType: "text/csv" })).toBe("text/csv");
		expect(fileType({ kind: "sheet", mimeType: "application/vnd.google-apps.spreadsheet" })).toBe("Google Sheet");
	});
});

describe("an event's Join button", () => {
	it("opens only a known video call service, never a link an invitation sets to any other host", () => {
		expect(callUrl("https://meet.google.com/abc-defg-hij")?.hostname).toBe("meet.google.com");
		expect(callUrl("https://acme.zoom.us/j/123")?.hostname).toBe("acme.zoom.us");
		expect(callUrl("https://meet.google.com.evil.example/x")).toBeUndefined();
		expect(callUrl("https://evil.example/zoom.us")).toBeUndefined();
		expect(callUrl("http://meet.google.com/abc")).toBeUndefined();
	});
});

describe("a post's words on X", () => {
	const html = async (text: string, links?: { shown: string; url: string }[]) => {
		const { createElement } = await import("react");
		const { renderToStaticMarkup } = await import("react-dom/server");
		const { PostText } = await import("./Object.tsx");
		return renderToStaticMarkup(createElement(PostText, { text, links }));
	};

	it("links each link to where it goes, each @handle to its profile and each #tag to its search", async () => {
		const out = await html("Details: devcommunity.x.com/t/a… cc @XDevelopers #BuildInPublic & thanks", [
			{ shown: "devcommunity.x.com/t/a…", url: "https://devcommunity.x.com/t/announcement/123" },
		]);
		expect(out).toContain('href="https://devcommunity.x.com/t/announcement/123"');
		expect(out).toContain(">devcommunity.x.com/t/a…</a>");
		expect(out).toContain('href="https://x.com/XDevelopers"');
		expect(out).toContain('href="https://x.com/hashtag/BuildInPublic"');
		expect(out).toContain("&amp; thanks");
	});

	it("links nothing it was not given as a page: an address in the words, an email, a link that is not https", async () => {
		const out = await html("mail ana@example.com or see example.com", [
			{ shown: "example.com", url: "javascript:alert(1)" },
		]);
		expect(out).not.toContain("<a");
	});
});
