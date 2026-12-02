/**
 * Real owner controls against a throwaway daemon: an agent's Memory tab holds only its facts, Settings holds every
 * scope, drafts survive unavailability, and stale edits recover. On the phone a row's actions sit behind its menu
 * and Edit is a drawer whose unsaved draft survives closing.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { MAX_MEMORY_BYTES } from "../src/core/memory.ts";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { MemoryView } from "../src/server/api.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const button = (text: string) =>
	`[...document.querySelectorAll('button')].find(el => el.getClientRects().length > 0 && el.textContent.trim() === ${JSON.stringify(text)})`;
const labeled = (label: string) =>
	`[...document.querySelectorAll('[aria-label]')].find(el => el.getClientRects().length > 0 && el.getAttribute('aria-label') === ${JSON.stringify(label)})`;
const input = (label: string) => `document.querySelector('input[aria-label="${label}"]')`;
const visible = (text: string) =>
	`[...document.querySelectorAll('span,p')].some(el => el.getClientRects().length > 0 && el.textContent.trim() === ${JSON.stringify(text)})`;
async function click(page: Page, selector: string) {
	// found and acted on at once, once enabled, as a person would: a re-render in between would leave nothing to act on
	await page.until(
		`(() => {const el=${selector}; if (!el || el.disabled) return false; el.scrollIntoView({block:'nearest'}); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0})); el.click(); return true;})()`,
	);
}
/** Radix menu triggers open on pointerdown, not click. */
async function tap(page: Page, selector: string) {
	// The closing drawer's overlay still intercepts a real press on the menu.
	await page.until(
		`(() => {
			if (document.querySelector('[role="dialog"]')) return false;
			const el=${selector};
			if (!el || el.disabled) return false;
			el.scrollIntoView({block:'nearest'});
			const rect=el.getBoundingClientRect();
			if (!el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))) return false;
			el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1}));
			el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerId:1}));
			el.click();
			return true;
		})()`,
	);
}
async function fill(page: Page, label: string, value: string) {
	await page.until(
		`(() => {const el=${input(label)}; if (!el || el.disabled) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`,
	);
}

for (const width of [390, 1440])
	it.skipIf(!hasChrome())(
		`memory scopes and errors work through the app at ${width}px`,
		async () => {
			const phone = width < 768;
			const home = await tempHome();
			await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
			const models = createModels();
			models.setProvider(fauxProvider().provider);
			const daemon = await startDaemon({ home, port: 0, models, box: hostBox(home), log: () => {} });
			const base = `http://127.0.0.1:${daemon.port}`;
			const token = (await readDaemonFile(home))!.token!;
			const api = async <T>(path: string, method = "GET", body?: object): Promise<T> => {
				const response = await fetch(`${base}/api${path}`, {
					method,
					headers: { authorization: `Bearer ${token}` },
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				});
				if (!response.ok) throw new Error(await response.text());
				return response.json() as Promise<T>;
			};
			const server = await webServer({
				server: {
					proxy: {
						"/api": { target: base, changeOrigin: true, headers: { origin: base } },
						"^/(?:icon(?:-maskable)?\\.svg|icon-(?:192|512|maskable-512)\\.png|apple-touch-icon\\.png|manifest\\.webmanifest)$":
							{ target: base, changeOrigin: true },
					},
				},
			});
			try {
				for (const id of ["mara", "atlas"])
					await api(`/agents/${id}`, "PUT", {
						base: null,
						text: `---\nname: ${id === "mara" ? "Mara" : "Atlas"}\ndescription: Memory test\n---\nBe brief.\n`,
					});
				await withPage(`${server.origin}/#token=${token}`, { width, height: 900 }, async (page) => {
					/** Open a fact's editor: in place on the desktop, behind the row's menu and a drawer on the phone. */
					const edit = async (text: string) => {
						if (phone) {
							await tap(page, labeled(`More: ${text}`));
							await click(page, labeled(`Edit: ${text}`));
						} else await click(page, labeled(`Edit: ${text}`));
					};
					const forget = async (text: string) => {
						if (phone) {
							await tap(page, labeled(`More: ${text}`));
							await click(page, labeled(`Forget: ${text}`));
						} else await click(page, labeled(`Forget: ${text}`));
					};
					await page.until(`document.body.textContent.includes('Mara')`, 30000);
					await page.run(`location.hash='#/a/mara'`);
					// the panel starts closed at every width: the name opens it
					await click(page, `document.querySelector('[aria-label="Mara: open its panel"]')`);
					await click(page, button("Memory"));
					// the agent's tab holds only its facts: one scope, no shared tab
					await page.until(input("New agent fact"));
					expect(await page.run(`!!(${button("Shared with the band")})`)).toBe(false);
					await fill(page, "New agent fact", "Compare direct trains first");
					await click(page, button("Remember"));
					await page.until(`document.body.textContent.includes('Compare direct trains first')`);
					await page.run(`location.hash='#/a/atlas'`);
					if (phone) await page.until(`!!(${button("Memory")})`);
					await click(page, button("Memory"));
					await page.until(input("New agent fact"));
					expect(await page.run(`document.body.textContent.includes('Compare direct trains first')`)).toBe(false);
					// Settings → Memory: the shared facts, then each agent as a section over the same set
					await page.run(`location.hash='#/settings'`);
					await click(page, button("Memory"));
					await page.until(input("New shared fact"));
					await fill(page, "New shared fact", "Use metric units");
					await click(page, button("Remember"));
					await page.until(visible("Use metric units"));
					// an agent's facts sit under its row, collapsed until opened
					expect(await page.run(visible("Compare direct trains first"))).toBe(false);
					await click(page, labeled("Mara's memory"));
					await page.until(visible("Compare direct trains first"));
					// a fact about someone else is declared, and shared memory refuses it toward an agent's own
					await click(page, `document.querySelectorAll('[aria-label="About someone else"]')[0]`);
					await page.until(
						`document.body.textContent.includes(${JSON.stringify("never in the band's shared memory")})`,
					);
					await click(page, `document.querySelectorAll('[aria-label="About someone else"]')[0]`);
					// drafts survive memory being unreachable
					await edit("Use metric units");
					await fill(page, "The fact", "Use kilometres");
					if (phone) {
						// the drawer's unsaved draft survives closing it
						await click(page, button("Close"));
						await edit("Use metric units");
						expect(await page.run(`${input("The fact")}.value`)).toBe("Use kilometres");
					}
					await fill(page, "New shared fact", "Keep this unsaved draft");
					const file = join(home, "workspace", "memory", "global.md");
					const saved = await readFile(file, "utf8");
					await writeFile(file, "x".repeat(MAX_MEMORY_BYTES + 1));
					// An explicit owner action discovers the fault; there is no filesystem polling.
					await click(page, button("Save"));
					await page.until(`document.body.textContent.includes("Can't read memory")`);
					if (phone) await click(page, button("Close"));
					await writeFile(file, saved);
					await click(page, button("Try again"));
					await page.until(`!document.body.textContent.includes("Can't read memory")`);
					if (phone) await edit("Use metric units");
					expect(await page.run(`${input("The fact")}?.value`)).toBe("Use kilometres");
					expect(await page.run(`${input("New shared fact")}?.value`)).toBe("Keep this unsaved draft");
					// a stale edit reports the conflict and keeps the draft, never overwriting newer words
					const shared = (await api<MemoryView>("/memory")).facts.find((fact) => fact.scope === "global")!;
					await api(`/memory/${shared.id}`, "PUT", { text: "Use metres" });
					// the fact keeps its id, so on the desktop its row stays the form being edited; the phone's list shows it
					if (phone) await page.until(`document.body.textContent.includes('Use metres')`);
					await click(page, button("Save"));
					await page.until(`document.querySelector('[role="alert"]')?.textContent.includes('changed or was removed')`);
					expect(await page.run(`${input("The fact")}.value`)).toBe("Use kilometres");
					await click(page, button(phone ? "Close" : "Cancel"));
					await edit("Use metres");
					await fill(page, "The fact", "Use kilometres");
					await click(page, button("Save"));
					await page.until(visible("Use kilometres"));
					await forget("Use kilometres");
					await page.until(`document.querySelector('[role="alertdialog"]')`);
					expect(
						await page.run(
							`document.querySelector('[role="alertdialog"]').textContent.includes('What was said in chats stays')`,
						),
					).toBe(true);
					await click(page, button("Forget"));
					await page.until(`!document.body.textContent.includes('Use kilometres')`);
					expect((await api<MemoryView>("/memory")).facts).toEqual([
						expect.objectContaining({ text: "Compare direct trains first", scope: "agent", agent: "mara" }),
					]);
					expect(await page.run(`document.documentElement.scrollWidth <= innerWidth`)).toBe(true);
					expect(page.errors()).toEqual([]);
				});
			} finally {
				await server.close();
				await daemon.close();
			}
		},
		120000,
	);
