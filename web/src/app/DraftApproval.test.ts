import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmailDraftPreview } from "./EmailDraftPreview.tsx";

describe("a Gmail send draft", () => {
	it("previews recipient, subject, body and attachment details together", () => {
		const html = renderToStaticMarkup(
			createElement(EmailDraftPreview, {
				args: {
					to: "mira@example.test",
					subject: "Planning notes",
					body: "Friday works for me.",
					attachments: [{ name: "notes.pdf", mimeType: "application/pdf", size: 1_258_291 }],
				},
				edits: {},
				readOnly: true,
				onEdit: () => {},
			}),
		);
		expect(html).toContain('aria-label="Email draft preview"');
		expect(html).toContain('aria-label="Email recipient"');
		expect(html).toContain('value="mira@example.test"');
		expect(html).toContain('value="Planning notes"');
		expect(html).toContain("Friday works for me.");
		expect(html).toContain("notes.pdf");
		expect(html).toContain("1.2 MB");
	});

	it("keeps owner edits visible in the preview", () => {
		const html = renderToStaticMarkup(
			createElement(EmailDraftPreview, {
				args: { to: "before@example.test", subject: "Before", body: "Before" },
				edits: { to: "after@example.test", subject: "After", body: "Edited message" },
				readOnly: false,
				onEdit: () => {},
			}),
		);
		expect(html).toContain('value="after@example.test"');
		expect(html).toContain('value="After"');
		expect(html).toContain("Edited message");
		expect(html).not.toContain('readonly=""');
	});
});

describe("a file a change sends", () => {
	it("is drawn as a file only when the draft names one the daemon resolved: sha, name, type and size, nothing else", async () => {
		const { isHeldFile } = await import("../lib/chat.ts");
		const file = { sha: "a".repeat(64), name: "cat.png", mimeType: "image/png", size: 9401 };
		expect(isHeldFile(file)).toBe(true);
		expect(isHeldFile({ ...file, sha: "not a sha" })).toBe(false);
		expect(isHeldFile({ ...file, extra: 1 })).toBe(false);
		expect(isHeldFile({ sha: file.sha })).toBe(false);
		expect(isHeldFile("a".repeat(64))).toBe(false);
	});
});

describe("the files a draft sends, wherever they sit", () => {
	it("come out of the facts, nested in a list or an object, and the rest stays as it was", async () => {
		const { splitHeld } = await import("../lib/chat.ts");
		const file = { sha: "b".repeat(64), name: "cat.png", mimeType: "image/png", size: 10 };
		const { held, rest } = splitHeld({
			text: "banda has a face.",
			media: { media_ids: [file] },
			reply_settings: "following",
		});
		expect(held).toEqual([file]);
		expect(rest).toEqual({ text: "banda has a face.", reply_settings: "following" });
		expect(splitHeld({ media: file }).rest).toEqual({});
	});
});
