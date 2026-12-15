/**
 * Refusals in Settings, in a real page (the specimen's "Settings, refused", whose daemon takes a moment, then refuses):
 * what was pressed keeps the focus and is described by the one line under its own row; a switch stays as the daemon
 * has it; two rows pressed at once both go, each refused under itself; and an account whose row goes after all hands the
 * focus to the list of those left.
 */
import { expect, it } from "vitest";
import { webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

/** In the page: the element `selector` picks, within `scope`, whose label or own text is `name`. */
const named = (name: string, selector = "button", scope = "document") =>
	`[...(${scope}).querySelectorAll(${JSON.stringify(selector)})].find((each) => each.getAttribute("aria-label") === ${JSON.stringify(name)} || each.textContent?.trim() === ${JSON.stringify(name)})`;
/** In the page: the block titled `title`. */
const block = (title: string) =>
	`[...document.querySelectorAll("h2, h3")].find((each) => each.textContent?.trim() === ${JSON.stringify(title)})?.closest("section")`;
/** In the page: the confirm's button that does it. */
const confirm = (action: string) => named(action, "[role=alertdialog] button");

/** Focus the element `expression` gives and press Enter on it, as a keyboard would: a menu opens on a pointer's press. */
async function enter(page: Page, expression: string) {
	await page.run(`(${expression}).focus()`);
	for (const type of ["keyDown", "keyUp"])
		await page.input("Input.dispatchKeyEvent", {
			type,
			key: "Enter",
			code: "Enter",
			windowsVirtualKeyCode: 13,
			...(type === "keyDown" ? { text: "\r" } : {}),
		});
}

/** Sign out from the row's menu (`menu`, its button's label), then its confirm. */
async function signOutFrom(page: Page, menu: string) {
	await enter(page, named(menu));
	await page.until(`Boolean(${named("Sign out", "[role=menuitem]")})`);
	await enter(page, named("Sign out", "[role=menuitem]"));
	await page.until(`Boolean(${confirm("Sign out")})`);
	await page.click(`(${confirm("Sign out")})`);
	await page.until(`!document.querySelector("[role=alertdialog]")`);
}

/** How a pressed control and the lines stand, in words a test compares. */
const standing = (page: Page, control: string, within: string) =>
	page.run(`(() => {
		const control = ${control};
		const lines = [...(${within}).querySelectorAll("[role=alert]")];
		return {
			focus: document.activeElement === control,
			busy: control.getAttribute("aria-busy"),
			describedBy: control.getAttribute("aria-describedby") === lines[0]?.id ? "the line" : control.getAttribute("aria-describedby"),
			lines: lines.map((line) => line.textContent),
		};
	})()`);

it.skipIf(!hasChrome())(
	"says each refusal under what was pressed, and only there",
	async () => {
		const web = await webServer({ daemon: null });
		try {
			await withPage(
				`${web.origin}/#/specimen?section=settings-refused&scheme=light&only=1`,
				{ width: 1280, height: 900 },
				async (page) => {
					// Vite optimizes what the first load found and reloads the page: press nothing until the page it settles on
					await page.until(`Boolean(${named("More for Anthropic")})`, 90_000);
					await page.reload();
					await page.until(`Boolean(${named("More for Anthropic")})`, 90_000);
					await page.run("window.settled = true");

					// the switch: refused, it is as the daemon has it, not as it was pressed
					await page.run(`(window.pause = (${block("Routines")}).querySelector("[role=switch]")).focus()`);
					await page.click("window.pause");
					await page.until(`window.pause.getAttribute("aria-busy") === "true"`);
					// while it goes too: the switch never shows what was pressed before the daemon took it
					expect(
						await page.run(
							`({ busy: window.pause.getAttribute("aria-busy"), checked: window.pause.getAttribute("aria-checked") })`,
						),
					).toEqual({ busy: "true", checked: "false" });
					await page.until(`Boolean((${block("Routines")}).querySelector("[role=alert]"))`, 10_000);
					expect(await page.run(`window.pause.getAttribute("aria-checked")`)).toBe("false");
					expect(await standing(page, "window.pause", block("Routines"))).toEqual({
						focus: true,
						busy: null,
						describedBy: "the line",
						lines: ["Couldn't pause all routines. Another change is being saved; try again in a moment."],
					});

					// two providers: signing out of Anthropic, then of OpenAI while it goes: each row signs out on its own,
					// neither waits on the other, and each refusal is said under its own row
					const providers = block("Providers");
					await signOutFrom(page, "More for Anthropic");
					await page.until(`(${named("More for Anthropic")}).getAttribute("aria-busy") === "true"`);
					await signOutFrom(page, "More for OpenAI");
					expect(
						await page.run(`({
							anthropic: (${named("More for Anthropic")}).getAttribute("aria-busy"),
							openai: (${named("More for OpenAI")}).getAttribute("aria-busy"),
						})`),
					).toEqual({ anthropic: "true", openai: "true" });
					await page.until(`(${providers}).querySelectorAll("[role=alert]").length === 2`, 10_000);
					// a line in each row, describing that row's button and no other
					const words = "Another change is being saved; try again in a moment.";
					expect(
						await page.run(`(() => {
							const lines = [...(${providers}).querySelectorAll("[role=alert]")];
							const of = (menu) => {
								const line = lines.find((each) => each.parentElement?.parentElement?.contains(menu));
								return { line: line?.textContent, describedBy: menu.getAttribute("aria-describedby") === line?.id };
							};
							return {
								anthropic: of(${named("More for Anthropic")}),
								openai: of(${named("More for OpenAI")}),
								remove: (${named("Remove OpenAI · Work")}).getAttribute("aria-describedby"),
							};
						})()`),
					).toEqual({
						anthropic: { line: `Couldn't sign out of Anthropic. ${words}`, describedBy: true },
						openai: { line: `Couldn't sign out of OpenAI. ${words}`, describedBy: true },
						remove: null,
					});

					// a host: the line under its row, the focus on Revoke
					const hosts = block("Hosts");
					await page.click(`(${named("Revoke", "button", hosts)})`);
					await page.until(`Boolean(${confirm("Revoke")})`);
					await page.click(`(${confirm("Revoke")})`);
					await page.until(`Boolean((${hosts}).querySelector("[role=alert]"))`, 10_000);
					expect(await standing(page, `(${hosts}).querySelector("button")`, hosts)).toEqual({
						focus: true,
						busy: null,
						describedBy: "the line",
						lines: [
							"Couldn't take back Mara's permission to send to relay.example.com. Another change is being saved; try again in a moment.",
						],
					});

					// a connection's account: refused, its row keeps the focus; when the row goes all the same, the list has it
					await signOutFrom(page, "More for @bandarra");
					await page.until(`document.body.textContent.includes("Couldn't sign out of @bandarra.")`, 10_000);
					expect(await page.run(`document.activeElement === (${named("More for @bandarra")})`)).toBe(true);
					await page.until(`!(${named("More for @bandarra")})`, 10_000);
					expect(await page.run(`document.activeElement?.tagName`)).toBe("UL");
					expect(await page.run("window.settled")).toBe(true);
					expect(page.errors()).toEqual([]);
				},
			);
		} finally {
			await web.close();
		}
	},
	150_000,
);
