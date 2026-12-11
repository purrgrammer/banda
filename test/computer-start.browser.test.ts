/**
 * Pressing Start it in Settings (the specimen's "off: docker-stopped", whose press tries for a moment and comes back
 * still off): the button stays where it is, says "Starting…" and keeps the focus while the press runs, the row says
 * it is starting, and then that the computer is still off, with its fix, the focus still on the button.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const LABEL = "The band's computer off: docker-stopped";

it.skipIf(!hasChrome())(
	"keeps the button and its focus while the press runs, and says what it came to",
	async () => {
		const web = await webServer();
		try {
			await withPage(
				`${web.origin}/#/specimen?section=states&scheme=light&only=1`,
				{ width: 1440, height: 900 },
				async (page) => {
					const group = `[...document.querySelectorAll("p")].find((p) => p.textContent === ${JSON.stringify(LABEL)})?.parentElement`;
					const button = `[...(${group})?.querySelectorAll("button") ?? []].find((b) => b.textContent?.trim() === "Start it")`;
					const status = `(${group})?.querySelector("[role=status]")?.textContent`;
					await page.until(`Boolean(${button})`, 90_000);
					expect(await page.run(status)).toBe("OffStart Docker.");
					await page.run(`(window.pressed = ${button}).focus()`);
					await page.click("window.pressed");
					await page.until(`(${status}) === "Starting…"`);
					expect(
						await page.run(`({
					same: (${group}).contains(window.pressed),
					says: window.pressed.textContent.trim(),
					busy: window.pressed.getAttribute("aria-disabled"),
					focus: document.activeElement === window.pressed,
				})`),
					).toEqual({ same: true, says: "Starting…", busy: "true", focus: true });
					await page.until(`(${status}) === "Still offStart Docker."`, 10_000);
					expect(
						await page.run(`({
					same: (${group}).contains(window.pressed),
					says: window.pressed.textContent.trim(),
					busy: window.pressed.getAttribute("aria-disabled"),
					focus: document.activeElement === window.pressed,
				})`),
					).toEqual({ same: true, says: "Start it", busy: "false", focus: true });
					expect(page.errors()).toEqual([]);
				},
			);
		} finally {
			await web.close();
		}
	},
	150_000,
);
