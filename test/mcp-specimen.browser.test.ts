/**
 * The MCP specimen (`#/specimen/mcp`): the app's own setup over a fixture connection, with no daemon behind it. Every
 * phase and sign-in is reached as the owner would, nothing is sent to an API, and the page keeps its width.
 */
import { mkdir } from "node:fs/promises";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type WebServer, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

let server: WebServer;
let url: string;
beforeAll(async () => {
	if (!hasChrome()) return;
	server = await webServer({
		plugins: [
			{
				name: "mcp-specimen:no-daemon",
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
	url = `${server.origin}/#/specimen/mcp`;
});
afterAll(async () => {
	await server?.close();
});

const button = (text: string) =>
	`[...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(text)})`;
const tab = (text: string) =>
	`[...document.querySelectorAll('[role="tab"]')].find(el => el.textContent.trim() === ${JSON.stringify(text)})`;
const summary = (text: string) =>
	`[...document.querySelectorAll('summary')].find(el => el.textContent.trim() === ${JSON.stringify(text)})`;
const labelled = (text: string) =>
	`document.getElementById([...document.querySelectorAll('label')].find(el => el.textContent.trim() === ${JSON.stringify(text)})?.htmlFor)`;
const heading = () => `document.querySelector('[data-mcp-phase] h1')?.textContent`;
const alert = () => `document.querySelector('[data-mcp-phase] [role="alert"]')?.textContent`;
async function click(page: Page, selector: string) {
	await page.until(selector);
	await page.run(
		`(() => {const el=${selector}; el.scrollIntoView({block:'nearest'}); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); el.click();})()`,
	);
}
async function fill(page: Page, label: string, value: string) {
	await page.until(labelled(label));
	await page.run(
		`(() => {const el=${labelled(label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true}));})()`,
	);
}
async function phase(page: Page, value: string) {
	await page.until(`document.querySelector('[data-mcp-phase="${value}"]')`);
	expect(await page.run(`document.documentElement.scrollWidth <= innerWidth`)).toBe(true);
}
async function scenario(page: Page, text: string) {
	await page.run(
		`(() => {const el=document.querySelector('[aria-label="Specimen scenario"]'); el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse',ctrlKey:false}));})()`,
	);
	const option = `[...document.querySelectorAll('[role="option"]')].find(el => el.textContent.trim() === ${JSON.stringify(text)})`;
	await page.until(option);
	expect(await page.run(`getComputedStyle(document.querySelector('[role="listbox"]')).colorScheme`)).toBe(
		await page.run(`getComputedStyle(document.querySelector('[aria-label="Specimen scenario"]')).colorScheme`),
	);
	await page.run(
		`(() => {const el=${option}; el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerType:'mouse'})); el.click();})()`,
	);
}
/**
 * Whatever is still open over the page, named: a dialog, an alert dialog or a menu (open, or still closing), anything
 * Radix marks open over the page (a disclosure open in place, a collapsible or an accordion, is part of the page and
 * not counted), and the pointer lock a modal leaves on the body until it has gone. A press on a menu's trigger
 * while one of these is still there can be taken by what is closing, and opens nothing.
 */
const STILL_OPEN = `[
	...[...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [data-state="open"]:not([data-slot^="collapsible"]):not([data-slot^="accordion"])')].map(
		(el) => (el.getAttribute('role') ?? el.getAttribute('data-slot') ?? el.tagName.toLowerCase()) + '[' + (el.getAttribute('data-state') ?? '') + ']' + (el.getAttribute('aria-label') ? ' ' + el.getAttribute('aria-label') : ''),
	),
	...(document.body.style.pointerEvents === 'none' ? ['body pointer-events: none'] : []),
]`;

/** Wait until nothing is open over the page, or fail naming what still is. */
async function settled(page: Page, before: string) {
	try {
		await page.until(`${STILL_OPEN}.length === 0`, 5_000);
	} catch {
		throw new Error(`still open before ${before}: ${await page.run<string>(`${STILL_OPEN}.join(', ')`)}`);
	}
}

/**
 * Sign out from the account's menu, which opens on the pointer going down, as a tap or a click does. It presses only
 * once nothing else is open, and presses again while "Sign out" has not appeared: a press the closing dialog or menu
 * took opens nothing. After the last press it fails naming what is missing.
 */
async function signOutFromMenu(page: Page) {
	const more = `document.querySelector('button[aria-label="More for ernesto.example"]')`;
	const item = `[...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === 'Sign out')`;
	await page.until(more);
	const presses = 5;
	for (let press = 1; ; press++) {
		await settled(page, "the account's menu");
		await page.run(
			`${more}.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, pointerType: 'mouse'}))`,
		);
		try {
			await page.until(item, 2_000);
			break;
		} catch {
			if (press === presses)
				throw new Error(
					`"Sign out" never appeared in the account's menu after ${presses} presses: the trigger says aria-expanded=${await page.run(`${more}?.getAttribute('aria-expanded')`)}, menus open: ${await page.run(`document.querySelectorAll('[role="menu"]').length`)}, still open: ${await page.run<string>(`${STILL_OPEN}.join(', ') || 'nothing'`)}`,
				);
		}
	}
	await click(page, item);
}
async function shot(page: Page, name: string) {
	const directory = process.env.BANDA_MCP_SPECIMEN_SHOTS;
	if (!directory) return;
	await mkdir(directory, { recursive: true });
	await page.shoot(`${directory}/${name}.png`);
}

for (const width of [390, 1440])
	for (const theme of ["Light", "Dark"]) {
		it.skipIf(!hasChrome())(
			`MCP specimen: OAuth, conservative access, cancellation and sign-out at ${width} ${theme}`,
			async () => {
				await withPage(url, { width, height: 900 }, async (page) => {
					await phase(page, "setup");
					await click(page, tab(theme));
					expect(await page.run(`getComputedStyle(document.querySelector('[data-mcp-phase]')).colorScheme`)).toBe(
						theme.toLowerCase(),
					);
					await shot(page, `${width}-${theme}-server`);
					// an address with credentials is refused above the form, and the owner's details stay
					await fill(page, "Server address", "https://user:password@example.com/mcp");
					await click(page, button("Check server"));
					await page.until(alert());
					await phase(page, "setup");
					expect(await page.run(`${labelled("Server address")}.value`)).toBe("https://user:password@example.com/mcp");
					await fill(page, "Server address", "https://ernesto.example/mcp");
					await click(page, button("Check server"));
					await phase(page, "auth");
					expect(await page.run(alert())).toBeUndefined();
					await click(page, button("Continue to sign in"));
					await phase(page, "waiting");
					expect(await page.run(`document.body.textContent.includes('HJKL-4821')`)).toBe(true);
					await shot(page, `${width}-${theme}-waiting`);
					await click(page, button("Cancel sign-in"));
					await phase(page, "auth");
					expect(await page.run(heading())).toBe("Connect Ernesto");
					await click(page, button("Continue to sign in"));
					await phase(page, "waiting");
					// the service confirms: the daemon's view would move the setup on
					await click(page, tab("Review"));
					await phase(page, "review");
					expect(await page.run(`document.querySelectorAll('[role="switch"][aria-checked="true"]').length`)).toBe(0);
					expect(await page.run(`document.querySelector('[data-tool="fs_read"] [role="combobox"]').textContent`)).toBe(
						"Ask",
					);
					await click(page, summary("Introduction from the server"));
					await shot(page, `${width}-${theme}-review`);
					await click(page, labelled("Sancho"));
					await click(page, button("Save access"));
					await phase(page, "done");
					expect(await page.run(`${labelled("Sancho")}.getAttribute('aria-checked')`)).toBe("true");
					expect(await page.run(`${labelled("Mara")}.getAttribute('aria-checked')`)).toBe("false");
					await shot(page, `${width}-${theme}-done`);
					// signing out is in the account's row menu, never a button beside the one that adds; adding is under the list
					expect(await page.run(`Boolean(${button("Sign out")})`)).toBe(false);
					expect(
						await page.run(
							`Boolean(document.querySelector('[data-account="account-1"]').closest('ul').compareDocumentPosition(${button("Add account")}) & Node.DOCUMENT_POSITION_FOLLOWING)`,
						),
					).toBe(true);
					await signOutFromMenu(page);
					await page.until(`document.querySelector('[role="alertdialog"]')`);
					expect(await page.run(`getComputedStyle(document.querySelector('[role="alertdialog"]')).colorScheme`)).toBe(
						theme.toLowerCase(),
					);
					// it says who loses the account, and only the verb is red
					expect(await page.run(`document.querySelector('[role="alertdialog"]').textContent`)).toContain(
						"Sancho loses access to ernesto.example. You can sign in again.",
					);
					await click(page, button("Stay connected"));
					await page.until(`!document.querySelector('[role="alertdialog"]')`);
					await phase(page, "done");
					await signOutFromMenu(page);
					await click(
						page,
						`[...document.querySelectorAll('[role="alertdialog"] button')].find(el => el.textContent === 'Sign out')`,
					);
					await phase(page, "auth");
					expect(
						await page.run(
							`performance.getEntriesByType('resource').filter(e => new URL(e.name).pathname.startsWith('/api/')).length`,
						),
					).toBe(0);
					await scenario(page, "No sign-in");
					await phase(page, "setup");
					expect(page.errors()).toEqual([]);
				});
			},
			60000,
		);
	}

it.skipIf(!hasChrome())(
	"MCP specimen: anonymous, bearer, the way back, and an expired sign-in",
	async () => {
		await withPage(url, { width: 390, height: 844 }, async (page) => {
			await phase(page, "setup");
			await scenario(page, "No sign-in");
			await fill(page, "Server address", "https://ernesto.example/mcp");
			await click(page, button("Check server"));
			await phase(page, "review");
			expect(await page.run(`document.body.textContent.includes('No sign-in needed.')`)).toBe(true);
			expect(await page.run(`Boolean(${button("Back to sign-in")})`)).toBe(false);
			await click(page, button("Save access"));
			await phase(page, "done");
			expect(await page.run(`document.querySelectorAll('[role="switch"][aria-checked="true"]').length`)).toBe(0);
			await scenario(page, "Bearer credential");
			await fill(page, "Server address", "https://ernesto.example/mcp");
			await click(page, button("Check server"));
			await phase(page, "auth");
			expect(await page.run(`${button("Connect")}.disabled`)).toBe(true);
			await fill(page, "Bearer credential", "pretend-value");
			await click(page, button("Connect"));
			await phase(page, "review");
			await click(page, button("Back to sign-in"));
			await phase(page, "auth");
			expect(await page.run(`${labelled("Bearer credential")}.value`)).toBe("");
			// from a connected server, signing in another account can come back to the review it left
			await scenario(page, "Ernesto · OAuth");
			await click(page, tab("Review"));
			await phase(page, "review");
			await click(page, button("Add account"));
			await phase(page, "auth");
			expect(await page.run(`Boolean(${button("Use a connected account")})`)).toBe(false);
			await click(page, button("Back to review"));
			await phase(page, "review");
			// the review lists no accounts: the one under review carries its menu, and signing out asks there too
			expect(await page.run(`Boolean(${button("Sign out")})`)).toBe(false);
			await signOutFromMenu(page);
			await page.until(`document.querySelector('[role="alertdialog"]')`);
			expect(await page.run(`document.querySelector('[role="alertdialog"]').textContent`)).toContain(
				"No agent uses ernesto.example. You can sign in again.",
			);
			await click(page, button("Stay connected"));
			await page.until(`!document.querySelector('[role="alertdialog"]')`);
			await phase(page, "review");
			await scenario(page, "Expired sign-in");
			await phase(page, "auth");
			expect(await page.run(heading())).toBe("Sign in to Ernesto again");
			expect(await page.run(alert())).toBe(
				"Your sign-in expired or wasn’t completed. No new access has been given. Sign in again to continue.",
			);
			await shot(page, "390-expired");
			expect(page.errors()).toEqual([]);
		});
	},
	60000,
);
