/**
 * A link to a Slack message named mid-sentence (the specimen's "slack" section, an agent's bubble: "Posted in #dev-mcp:
 * <link>, with the text cleaned up."), whose message is long, as a summary an agent posted is: the reference shows its
 * author and its words on one line, the words cut short, never the author alone over a blank the width of the line;
 * where the line has room, what follows it stays on its line.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const SENTENCE = `document.querySelector("[data-slack-sentence]")`;

const measure = `(() => {
	const sentence = ${SENTENCE};
	const chip = sentence.querySelector("[data-object-inline]");
	const box = chip.getBoundingClientRect();
	const who = chip.querySelector("[data-slack-who]").getBoundingClientRect();
	const words = chip.querySelector("a[title^='Summary of the MCP tool review']");
	const clip = words.parentElement.closest(".overflow-clip").getBoundingClientRect();
	const shown = words.getBoundingClientRect();
	const where = chip.querySelector("[data-slack-where]").getBoundingClientRect();
	// what the reference shows: its pieces on the one line it keeps, not those wrapped out of sight beneath it
	const visible = [who, shown, where].filter((piece) => piece.width > 0 && piece.bottom <= clip.bottom + 1);
	const after = [...sentence.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).at(-1);
	const range = document.createRange();
	range.setStart(after, 0);
	range.setEnd(after, 1);
	const next = range.getBoundingClientRect();
	return {
		wordsBesideAuthor: Math.abs(shown.top - who.top) < 4,
		wordsShown: shown.width > 40 && shown.bottom <= clip.bottom + 1,
		noBlank: box.right - Math.max(...visible.map((piece) => piece.right)) < 2,
		afterOnItsLine: Math.abs(next.top - box.top) < 6 && next.left >= box.right - 1,
	};
})()`;

for (const [width, viewport, roomAfter] of [
	["desktop", { width: 1440, height: 900 }, true],
	// a phone's bubble has no room beside a long reference: what follows begins the next line
	["phone", { width: 390, height: 844 }, false],
] as const)
	it.skipIf(!hasChrome())(
		`shows a long Slack message's words beside its author, with no blank, at a ${width}'s width`,
		async () => {
			const web = await webServer();
			try {
				await withPage(
					`${web.origin}/#/specimen?section=slack&scheme=light&width=${width}&only=1`,
					viewport,
					async (page) => {
						await page.until(`Boolean(${SENTENCE}?.querySelector("[data-slack-who]"))`, 90_000);
						expect(await page.run(measure)).toEqual({
							wordsBesideAuthor: true,
							wordsShown: true,
							noBlank: true,
							afterOnItsLine: roomAfter,
						});
						expect(page.errors()).toEqual([]);
					},
				);
			} finally {
				await web.close();
			}
		},
		150_000,
	);
