import { mkdir } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

/**
 * Long text folds behind "Read more", measured at the width it is read at: an email, a Slack message, a file's
 * description and a harness's words. A short one has no button; a long one opens in place and folds back, by pointer
 * and by keyboard, and under reduced motion with no animation at all.
 */
let server: WebServer;
let url: string;

beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer({
		plugins: [
			{
				name: "long-text-specimen:no-daemon",
				configResolved(config) {
					delete config.server.proxy;
				},
				configureServer(server) {
					server.middlewares.use("/icon.svg", (_req, res) => {
						res.writeHead(204);
						res.end();
					});
				},
			},
		],
	});
	url = `${server.origin}/#/specimen?section=long-text&only=1&scheme=light`;
	// the specimen's frame at the width it is read at: the phone's under 390px, the desktop's at 1440px
});

afterAll(async () => {
	await server?.close();
});

/** The fold of the `n`th specimen of `kind`, or of the one whose words include `n`. */
const fold = (kind: string, n: number | string) =>
	typeof n === "number"
		? `document.querySelectorAll('[data-specimen="${kind}"] [data-read-more]')[${n}]`
		: `[...document.querySelectorAll('[data-specimen="${kind}"] [data-read-more]')].find((each) => each.textContent.includes(${JSON.stringify(n)}))`;
const button = (kind: string, n: number | string) => `${fold(kind, n)}?.querySelector(':scope > button')`;
const clip = (kind: string, n: number | string) => `${fold(kind, n)}.firstElementChild`;
const rem = `parseFloat(getComputedStyle(document.documentElement).fontSize)`;

async function folded(page: Page, kind: string, n: number | string, height: number) {
	expect(await page.run(`${fold(kind, n)}.dataset.readMore`)).toBe("folded");
	expect(await page.run(`${button(kind, n)}.textContent.trim()`)).toBe("Read more");
	expect(await page.run(`${button(kind, n)}.getAttribute('aria-expanded')`)).toBe("false");
	expect(await page.run(`${button(kind, n)}.getAttribute('aria-controls') === ${clip(kind, n)}.id`)).toBe(true);
	expect(await page.run(`Math.abs(${clip(kind, n)}.getBoundingClientRect().height - ${height} * ${rem}) <= 1`)).toBe(
		true,
	);
	expect(await page.run(`getComputedStyle(${clip(kind, n)}).maskImage.includes('gradient')`)).toBe(true);
}

/** Opened: the whole text, its frame as tall as what it holds, no fade, and "Show less". */
async function opened(page: Page, kind: string, n: number | string) {
	await page.until(`${button(kind, n)}.getAttribute('aria-expanded') === 'true'`);
	expect(await page.run(`${button(kind, n)}.textContent.trim()`)).toBe("Show less");
	await page.until(
		`Math.abs(${clip(kind, n)}.getBoundingClientRect().height - ${clip(kind, n)}.firstElementChild.getBoundingClientRect().height) <= 1`,
	);
	expect(await page.run(`getComputedStyle(${clip(kind, n)}).maskImage`)).toBe("none");
}

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`long previews fold behind Read more at ${width}px`,
		async () => {
			await withPage(`${url}&width=${width < 640 ? "phone" : "desktop"}`, { width, height: 900 }, async (page) => {
				await page.until(`document.querySelector('[data-specimen="email"] [data-read-more]')`);
				// a short email has no button and no fade; the long one stands at its fold
				expect(await page.run(`${fold("email", 0)}.dataset.readMore`)).toBe("");
				expect(await page.run(`${button("email", 0)}`)).toBe(null);
				await folded(page, "email", 1, 8 * 1.4);
				// by pointer: opens in place, then folds back
				await page.click(button("email", 1));
				await opened(page, "email", 1);
				expect(await page.run(`${fold("email", 1)}.innerText.includes('Thanks,\\nMira')`)).toBe(true);
				await page.click(button("email", 1));
				await page.until(`${fold("email", 1)}.dataset.readMore === 'folded'`);
				await page.until(`Math.abs(${clip("email", 1)}.getBoundingClientRect().height - 8 * 1.4 * ${rem}) <= 1`);
				// by keyboard: Enter on the focused button
				await page.run(`${button("email", 1)}.focus()`);
				await page.input("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: "Enter",
					code: "Enter",
					windowsVirtualKeyCode: 13,
					text: "\r",
				});
				await page.input("Input.dispatchKeyEvent", {
					type: "keyUp",
					key: "Enter",
					code: "Enter",
					windowsVirtualKeyCode: 13,
				});
				await opened(page, "email", 1);
				expect(await page.run(`document.activeElement === ${button("email", 1)}`)).toBe(true);

				// Slack: the long bubble and the long quote fold; the short bubble does not
				await folded(page, "slack", "backwards compatible", 3 * 1.4);
				expect(await page.run(`${button("slack", "Sounds good")}`)).toBe(null);
				expect(await page.run(`${button("slack", "Agreed with the above")}`)).toBe(null);
				// the keyboard never lands out of sight: Tab to the mention at the end of the folded bubble opens it
				await folded(page, "slack", "Quick summary", 6 * 1.4);
				const mention = `${fold("slack", "Quick summary")}.querySelector('a')`;
				await page.run(`(() => {
					const all = [...document.querySelectorAll('a[href], button:not([disabled])')];
					all[all.indexOf(${mention}) - 1].focus();
				})()`);
				await page.input("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: "Tab",
					code: "Tab",
					windowsVirtualKeyCode: 9,
				});
				await page.input("Input.dispatchKeyEvent", {
					type: "keyUp",
					key: "Tab",
					code: "Tab",
					windowsVirtualKeyCode: 9,
				});
				await page.until(`document.activeElement === ${mention}`);
				await page.until(`${fold("slack", "Quick summary")}.dataset.readMore === ''`);
				expect(await page.run(`${clip("slack", "Quick summary")}.scrollTop`)).toBe(0);
				expect(await page.run(`${button("slack", "Quick summary")}.getAttribute('aria-expanded')`)).toBe("true");
				await page.until(
					`(() => { const r = ${mention}.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`,
				);
				// an event's description: a short one whole, a long one folded
				expect(await page.run(`${button("event", 0)}`)).toBe(null);
				await folded(page, "event", 1, 4 * 1.4);
				// Drive: a short description whole, a long one folded
				expect(await page.run(`${button("drive", 0)}`)).toBe(null);
				await folded(page, "drive", 1, 6);
				// a harness's words at three lines
				await folded(page, "harness", "Quick summary", 3 * 1.125);

				// nothing reaches past the screen's edge, nor past its frame
				expect(
					await page.run(
						`[...document.querySelectorAll('[data-specimen]')].every((el) => el.getBoundingClientRect().right <= el.parentElement.closest('.overflow-hidden').getBoundingClientRect().right + 1)`,
					),
				).toBe(true);
				expect(await page.run(`document.documentElement.scrollWidth <= innerWidth`)).toBe(true);
				const directory = process.env.BANDA_READ_MORE_SHOTS;
				if (directory !== undefined) {
					await mkdir(directory, { recursive: true });
					await page.shoot(`${directory}/${width}.png`);
				}

				// reduced motion: it opens at once, with no animation on the frame
				await page.input("Emulation.setEmulatedMedia", {
					features: [{ name: "prefers-reduced-motion", value: "reduce" }],
				});
				await page.click(button("drive", 1));
				expect(await page.run(`${clip("drive", 1)}.getAnimations().length`)).toBe(0);
				await opened(page, "drive", 1);
				expect(page.errors()).toEqual([]);
			});
		},
		60_000,
	);
