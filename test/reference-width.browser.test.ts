/**
 * A reference is cut short only when its line runs out of room. In a watch's row (the specimen's "slack" section,
 * Mara's Slack watches) a long channel's name has the row's room, and shows whole: no "…", nothing clipped. In a
 * message's sentence (#269's case, an agent's bubble) a long Slack message's reference stays within its bubble.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const ROW = `document.querySelector("[aria-label='#agentic-commerce-launch: open']")`;

const measure = `(() => {
	const row = ${ROW};
	const chip = row.querySelector("[data-object-inline]");
	const name = chip.querySelector("a[href='https://acme.slack.com/archives/C0AGENTIC']");
	// the row's own cut, around the reference
	const cut = chip.parentElement;
	const bubble = document.querySelector("[data-slack-sentence]").closest("[data-message-bubble]").getBoundingClientRect();
	const sentence = document.querySelector("[data-slack-sentence] [data-object-inline]").getBoundingClientRect();
	return {
		name: name.textContent,
		nameWhole: name.scrollWidth <= name.clientWidth,
		chipWhole: chip.scrollWidth <= chip.clientWidth,
		rowWhole: cut.scrollWidth <= cut.clientWidth,
		rowHasRoom: row.getBoundingClientRect().width > chip.getBoundingClientRect().width,
		sentenceInBubble: sentence.left >= bubble.left && sentence.right <= bubble.right,
	};
})()`;

for (const [width, viewport] of [
	["desktop", { width: 900, height: 900 }],
	["phone", { width: 390, height: 844 }],
] as const)
	it.skipIf(!hasChrome())(
		`shows a long Slack channel's name whole in its watch's row, and a sentence's reference within its bubble, at a ${width}'s width`,
		async () => {
			const web = await webServer({ daemon: null });
			try {
				await withPage(
					`${web.origin}/#/specimen?section=slack&scheme=light&width=${width}&only=1`,
					viewport,
					async (page) => {
						await page.until(`Boolean(${ROW}?.querySelector("[data-object-inline]"))`, 90_000);
						expect(await page.run(measure)).toEqual({
							name: "#agentic-commerce-launch",
							nameWhole: true,
							chipWhole: true,
							rowWhole: true,
							rowHasRoom: true,
							sentenceInBubble: true,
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
