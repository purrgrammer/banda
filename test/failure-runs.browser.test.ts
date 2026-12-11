/**
 * Failures one after another, as the feed draws them (the specimen's "Failures in a row", the real FeedView over
 * transcript items): the newest in full with Try again, the two before it behind a button that says so. The button is
 * a real one, says whether it is open, keeps the focus whether pressed or keyed, and stays where it is when another
 * failure joins the run. A failure alone, or one after an answer, shows as it did.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const RUN = `document.querySelector('[aria-label="Three failures in a row"]')`;
const TOGGLE = `${RUN}?.querySelector("[data-failure-run] > button")`;
/** The failure lines the owner can see in a feed, in order. */
const lines = (feed: string) =>
	`[...(${feed})?.querySelectorAll("p.text-danger") ?? []].filter((p) => p.getClientRects().length > 0 && p.closest('[aria-hidden="true"]') === null).map((p) => p.textContent)`;

const state = (page: Page) =>
	page.run<{ says: string; expanded: string; focus: boolean; same: boolean; lines: string[] }>(`({
		says: (${TOGGLE}).textContent,
		expanded: (${TOGGLE}).getAttribute("aria-expanded"),
		focus: document.activeElement === window.toggle,
		same: (${TOGGLE}) === window.toggle,
		lines: ${lines(RUN)},
	})`);

const key = async (page: Page, name: "Enter" | " ") => {
	const code = name === "Enter" ? "Enter" : "Space";
	for (const type of ["keyDown", "keyUp"])
		await page.input("Input.dispatchKeyEvent", {
			type,
			key: name,
			code,
			windowsVirtualKeyCode: name === "Enter" ? 13 : 32,
			// what the key types: without it Chrome sends no keypress, and no button acts on it
			...(type === "keyDown" ? { text: name === "Enter" ? "\r" : " " } : {}),
		});
};

it.skipIf(!hasChrome())(
	"folds three failures into the newest, opens and closes the earlier ones with the focus kept, and counts one more in place",
	async () => {
		const web = await webServer();
		try {
			await withPage(
				`${web.origin}/#/specimen?section=failure-runs&scheme=light&only=1`,
				{ width: 1440, height: 900 },
				async (page) => {
					await page.until(`Boolean(${TOGGLE})`, 90_000);
					await page.run(`void (window.toggle = ${TOGGLE})`);
					// folded: the newest alone, with its way on; the control says how many came before
					expect(await state(page)).toEqual({
						says: "2 earlier failures",
						expanded: "false",
						focus: false,
						same: true,
						lines: [
							"Couldn't get a reply: the model provider is busy or out of quota. Try again in a moment.·Try again",
						],
					});
					expect(await page.run(`(${TOGGLE}).tagName`)).toBe("BUTTON");
					// a failure alone, and failures with an answer between, fold nothing
					for (const label of ["One failure", "Failure, answer, failure"]) {
						const feed = `document.querySelector('[aria-label="${label}"]')`;
						expect(await page.run(`(${feed}).querySelectorAll("[data-failure-run]").length`)).toBe(0);
					}
					expect(
						await page.run(`${lines(`document.querySelector('[aria-label="Failure, answer, failure"]')`)}.length`),
					).toBe(2);

					// pressed: open, oldest first, the focus still on the button
					await page.run("void window.toggle.focus()");
					await page.click("window.toggle");
					await page.until(`(${TOGGLE}).getAttribute("aria-expanded") === "true"`);
					await page.until(`${lines(RUN)}.length === 3`);
					expect(await state(page)).toEqual({
						says: "2 earlier failures",
						expanded: "true",
						focus: true,
						same: true,
						lines: [
							"Couldn't get a reply: the connection to the model dropped.",
							"Couldn't get a reply: the model provider refused its key. Sign in again or change the key in Settings.",
							"Couldn't get a reply: the model provider is busy or out of quota. Try again in a moment.·Try again",
						],
					});
					// keyed: closed again, the focus still there
					await key(page, "Enter");
					await page.until(`(${TOGGLE}).getAttribute("aria-expanded") === "false"`);
					await page.until(`${lines(RUN)}.length === 1`);
					expect(await state(page)).toMatchObject({ expanded: "false", focus: true, same: true });
					await key(page, " ");
					await page.until(`(${TOGGLE}).getAttribute("aria-expanded") === "true"`);
					expect(await state(page)).toMatchObject({ expanded: "true", focus: true, same: true });

					// one more failure joins: the same run, still open, counted, the button where it was
					const top = await page.run<number>(`(${TOGGLE}).getBoundingClientRect().top`);
					await page.click(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Fail once more")`);
					await page.until(`(${TOGGLE})?.textContent === "3 earlier failures"`);
					await page.until(`${lines(RUN)}.length === 4`);
					expect(
						await page.run(`({
							same: (${TOGGLE}) === window.toggle,
							expanded: (${TOGGLE}).getAttribute("aria-expanded"),
							top: (${TOGGLE}).getBoundingClientRect().top,
							newest: ${lines(RUN)}.at(-1),
						})`),
					).toEqual({
						same: true,
						expanded: "true",
						top,
						newest: "Couldn't get a reply: the connection to the model dropped.·Try again",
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

it.skipIf(!hasChrome())(
	"on a phone, the button is a full-size target and opens the run the same way",
	async () => {
		const web = await webServer();
		try {
			await withPage(
				`${web.origin}/#/specimen?section=failure-runs&scheme=dark&width=phone&only=1`,
				{ width: 390, height: 844 },
				async (page) => {
					await page.until(`Boolean(${TOGGLE})`, 90_000);
					await page.run(`void (window.toggle = ${TOGGLE})`);
					expect(await page.run<number>(`(${TOGGLE}).getBoundingClientRect().height`)).toBeGreaterThanOrEqual(44);
					await page.click("window.toggle");
					await page.until(`${lines(RUN)}.length === 3`);
					expect(await state(page)).toMatchObject({ expanded: "true", same: true });
					// nothing overflows the phone's width
					expect(await page.run<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
					expect(page.errors()).toEqual([]);
				},
			);
		} finally {
			await web.close();
		}
	},
	150_000,
);
