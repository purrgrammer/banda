/**
 * A refused or unread answer on a watch is said where the owner gave it, in the app against a daemon (DESIGN.md
 * "Copy"): Follow from an object's card when GitHub fails its first look, Check now on the panel's row with GitHub
 * down, Stop confirmed on the row and in the watch's detail while the watch's folder cannot be read, and the detail's
 * Pause and Resume, which keep the focus on the button pressed. A line read out (`role="alert"`) beneath what was
 * pressed, the pressed button described by it and still focused, no toast, and the next try clears it. The line is said
 * of how the watch stood: a later look that reads, or a pause from somewhere else, and it is gone for good.
 */
import { chmod, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const PR = "https://github.com/acme/banda/pull/34";
const KEY = "fake-key-0123456789";

/** Focus what `expression` finds and press Enter on it, as a keyboard does. */
async function enter(page: Page, expression: string) {
	await page.run(`(window.pressed = ${expression}).focus()`);
	await page.input("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: "Enter",
		code: "Enter",
		windowsVirtualKeyCode: 13,
		text: "\r",
	});
	await page.input("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
}

const byText = (selector: string, text: string) =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;

/** The id of the one watch there is, as the daemon's stream of events says it to any app. */
async function watchId(port: number, token: string): Promise<string> {
	const stream = await fetch(`http://127.0.0.1:${port}/api/events`, {
		headers: { authorization: `Bearer ${token}`, "x-banda-api": "1" },
	});
	const reader = (stream.body as ReadableStream<Uint8Array>).getReader();
	const decoder = new TextDecoder();
	let text = "";
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) throw new Error("the stream ended before it said the watches");
			text += decoder.decode(value, { stream: true });
			for (const line of text.split("\n").slice(0, -1)) {
				if (!line.startsWith("data:")) continue;
				const event = JSON.parse(line.slice(5)) as { type?: string; watches?: { id: string }[] };
				const id = event.type === "watches" ? event.watches?.[0]?.id : undefined;
				if (id !== undefined) return id;
			}
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}
}

/** The problem line, the focus and the toasts, as the owner's screen reader and eyes have them. */
const said = (page: Page, within = "document") =>
	page.run<{
		line: string | null;
		lineId: string | null;
		focused: boolean;
		describedBy: string | null;
		toasts: number;
	}>(`(() => {
		const line = ${within}.querySelector("[role=alert][data-act-problem]");
		return {
			line: line?.textContent ?? null,
			lineId: line?.id ?? null,
			focused: document.activeElement === window.pressed,
			describedBy: window.pressed?.getAttribute("aria-describedby") ?? null,
			toasts: document.querySelectorAll("[data-sonner-toast]").length,
		};
	})()`);

it.skipIf(!hasChrome())(
	"says a refused Follow, an unread Check now and a refused Stop where each was pressed, and drops the line once the watch moves on",
	async () => {
		// GitHub, faked: its reads fail while `failing` counts down, or all of them while it is down
		const fake = await startGithubObjects({ auth: "key" });
		const original = fake.onCall;
		let failing = 0;
		let down = false;
		fake.onCall = async (tool, args, auth) => {
			if (down) return { text: `upstream exploded; token=${KEY}`, isError: true };
			if (failing > 0 && tool === "pull_request_read") {
				failing--;
				return { text: `Fake GitHub unavailable; token=${KEY}`, isError: true };
			}
			return original?.(tool, args, auth) ?? { text: "{}" };
		};
		// the agent shows the pull request as a card
		const faux = fauxProvider({ tokensPerSecond: 400 });
		const models = createModels();
		models.setProvider(faux.provider);
		faux.setResponses(
			Array.from({ length: 50 }, () => (context: { messages: { role: string }[] }) => {
				const last = context.messages.filter((m) => m.role !== "system").at(-1);
				if (last?.role !== "user") return fauxAssistantMessage("Done.");
				return fauxAssistantMessage([fauxToolCall("message_user", { text: "Here:", objects: [PR] } as never)], {
					stopReason: "toolUse",
				});
			}) as never,
		);
		const home = await tempHome();
		await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
		const shipped = join(home, "shipped");
		await mkdir(shipped, { recursive: true });
		await writeFile(join(shipped, "github.json"), githubObjectDefinition(fake.url, "key"));
		const daemon = await startDaemon({ home, port: 0, shipped, models, box: hostBox(home), log: () => {} });
		const port = process.env.BANDA_PORT;
		process.env.BANDA_PORT = String(daemon.port);
		const web = await webServer();
		try {
			const token = (await readDaemonFile(home))?.token ?? "";
			const api = (path: string, body: unknown) =>
				fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
					body: JSON.stringify(body),
				});
			await api("/capabilities/connections/github/add", {});
			await api("/capabilities/connections/github/key", { key: KEY, agent: "sancho" });
			await api("/messages", { agent: "sancho", text: "show objects" });
			await withPage(`${web.origin}/#token=${token}`, { width: 1280, height: 900 }, async (page) => {
				// a page nobody looks at runs no animation, and a dialog that never finishes closing never gives the focus back
				await page.input("Emulation.setFocusEmulationEnabled", { enabled: true });
				await page.until("document.body.innerText.trim().length > 0", 90_000);
				await page.run("location.hash = '#/a/sancho'");
				const menu = `document.querySelector('[aria-label^="Actions for"]')`;
				await page.until(menu, 60_000);

				// Follow, refused: GitHub fails the first look
				failing = 1;
				await enter(page, menu);
				await page.run("void (window.trigger = window.pressed)");
				await page.until(byText("[role=menuitem]", "Follow until merged"));
				await enter(page, byText("[role=menuitem]", "Follow until merged"));
				await page.until(`document.querySelector("[role=alert][data-act-problem]")`);
				// the menu closed: the focus is back on its button, the one the owner pressed
				await page.until("document.activeElement === window.trigger", 5_000);
				await page.run("void (window.pressed = window.trigger)");
				const refused = await said(page);
				expect(refused.line).toMatch(/^Couldn't follow it\. /);
				expect(refused.line).not.toContain(KEY);
				expect(refused).toMatchObject({ focused: true, describedBy: refused.lineId, toasts: 0 });
				// the next try clears it, and holds
				await enter(page, menu);
				await page.until(byText("[role=menuitem]", "Follow until merged"));
				await enter(page, byText("[role=menuitem]", "Follow until merged"));
				await page.until(
					`!document.querySelector("[role=alert][data-act-problem]") && document.querySelector("[data-following]")`,
				);

				// Check now on the panel's row, GitHub down: the look ran and could not read, said on the row
				await page.click(`document.querySelector('[aria-label="Show the panel"]')`);
				const more = `document.querySelector('[aria-label$=": more"]')`;
				await page.until(more, 20_000);
				down = true;
				await enter(page, more);
				await page.run("void (window.trigger = window.pressed)");
				await page.until(byText("[role=menuitem]", "Check now"));
				await enter(page, byText("[role=menuitem]", "Check now"));
				await page.until(`document.querySelector("li [role=alert][data-act-problem]")`, 20_000);
				await page.until("document.activeElement === window.trigger", 5_000);
				await page.run("void (window.pressed = window.trigger)");
				const unread = await said(page);
				expect(unread.line).toMatch(/^Couldn't check it\. /);
				expect(unread.line).not.toContain(KEY);
				expect(unread).toMatchObject({ focused: true, describedBy: unread.lineId, toasts: 0 });
				down = false;
				// a later look that reads, asked from somewhere else: the line was said of the look that could not, and goes;
				// the row says how the watch stands now
				const id = await watchId(daemon.port, token);
				const elsewhere = async (action: string, body: object = {}) =>
					expect((await api(`/watches/${id}/${action}`, body)).status).toBe(200);
				const rowLine = `document.querySelector("li [role=alert][data-act-problem]")`;
				await elsewhere("check", { key: "from-somewhere-else" });
				await page.until(`!${rowLine}`, 20_000);
				expect(await page.run(`${more}.closest("li").innerText`)).not.toMatch(/Couldn't|upstream/);

				// Stop on the row, confirmed, while the watch's folder cannot be read: refused in banda's words, on the row
				const folder = join(home, "workspace/agents/sancho");
				const refusedStop =
					/^Couldn't stop following it\. \S+'s watches folder cannot be read: fix it in the workspace\.$/;
				const confirm = byText("[role=alertdialog] button", "Stop");
				const refuseStop = async () => {
					await chmod(folder, 0o000);
					try {
						await enter(page, more);
						await page.run("void (window.trigger = window.pressed)");
						await page.until(byText("[role=menuitem]", "Stop"));
						await enter(page, byText("[role=menuitem]", "Stop"));
						await page.until(confirm);
						await enter(page, confirm);
						await page.until(rowLine, 20_000);
					} finally {
						await chmod(folder, 0o755);
					}
					await page.until("document.activeElement === window.trigger", 5_000);
					await page.run("void (window.pressed = window.trigger)");
				};
				await refuseStop();
				const stopped = await said(page);
				expect(stopped.line).toMatch(refusedStop);
				expect(stopped.line).not.toContain("agents/");
				expect(stopped).toMatchObject({ focused: true, describedBy: stopped.lineId, toasts: 0 });
				// a look from somewhere else that sees nothing new moves nothing the line was said of: it stays. The daemon
				// says its watches whole each time, so a watch made and removed after the look is drawn with it
				const rows = (count: number) => `document.querySelectorAll('[aria-label$=": more"]').length === ${count}`;
				// a watch made and removed is drawn after what came before it: the screen has had every push up to then
				const drawn = async () => {
					const made = await api("/watches", { agent: "sancho", object: PR.replace(/34$/, "35") });
					expect(made.status).toBe(200);
					const { id: other } = (await made.json()) as { id: string };
					await page.until(rows(2), 20_000);
					expect((await api(`/watches/${other}/remove`, {})).status).toBe(200);
					await page.until(rows(1), 20_000);
				};
				await elsewhere("check", { key: "a-quiet-look" });
				await drawn();
				expect((await said(page)).line).toMatch(refusedStop);

				// GitHub down: the first look that cannot read is news, and the line goes; Stop refused again while it fails,
				// another look that cannot read only says the same failure again, and the line stays
				down = true;
				await api(`/watches/${id}/check`, { key: "down-1" });
				await page.until(`!${rowLine}`, 20_000);
				await refuseStop();
				await api(`/watches/${id}/check`, { key: "down-2" });
				// GitHub back for the watch made to know the screen is current: it looks once; this one does not
				down = false;
				await drawn();
				expect((await said(page)).line).toMatch(refusedStop);

				// Stop asked on the row while a change to the watch's file arrives: the change ends the ask, and once it is
				// declined the ask does not come back unasked
				const watches = join(folder, "watches");
				const [file = ""] = await readdir(watches);
				const written = await readFile(join(watches, file), "utf8");
				await enter(page, more);
				await page.until(byText("[role=menuitem]", "Stop"));
				await enter(page, byText("[role=menuitem]", "Stop"));
				await page.until(confirm);
				await writeFile(join(watches, file), `${written}One more line.\n`);
				// the daemon reads its watches' files when it next says them: a look asks it to
				await elsewhere("check", { key: "after-the-edit" });
				const dont = byText("li button", "Don't");
				await page.until(dont, 20_000);
				await enter(page, dont);
				await page.until(`!${dont}`, 20_000);
				expect(await page.run(`Boolean(document.querySelector("[role=alertdialog]"))`)).toBe(false);

				// the detail: Pause, then Resume, each keeping the focus on the button pressed
				await page.click(`document.querySelector('[aria-label$=": open"]')`);
				const pause = byText("[data-watch-controls] button", "Pause");
				await page.until(pause, 10_000);
				await enter(page, pause);
				await page.until(`window.pressed.textContent.trim() === "Resume"`, 10_000);
				expect(await page.run("document.activeElement === window.pressed")).toBe(true);
				await enter(page, "window.pressed");
				await page.until(`window.pressed.textContent.trim() === "Pause"`, 10_000);
				expect(await page.run("document.activeElement === window.pressed")).toBe(true);
				expect(await page.run("window.pressed.isConnected")).toBe(true);

				// Stop in the detail, confirmed, refused the same way: said above its buttons, the focus back on Stop
				const controls = `document.querySelector("[data-watch-controls]")`;
				const detailLine = `${controls}.querySelector("[role=alert][data-act-problem]")`;
				await chmod(folder, 0o000);
				try {
					await enter(page, byText("[data-watch-controls] button", "Stop"));
					await page.run("void (window.trigger = window.pressed)");
					await page.until(confirm);
					await enter(page, confirm);
					await page.until(detailLine, 20_000);
				} finally {
					await chmod(folder, 0o755);
				}
				await page.until("document.activeElement === window.trigger", 5_000);
				await page.run("void (window.pressed = window.trigger)");
				const kept = await said(page, controls);
				expect(kept.line).toMatch(refusedStop);
				expect(kept).toMatchObject({ focused: true, describedBy: kept.lineId, toasts: 0 });
				// paused from somewhere else: the line was said of a watch that was not, and goes; resumed, the watch stands
				// as it did, and the line stays gone
				await elsewhere("pause");
				await page.until(`${byText("[data-watch-controls] button", "Resume")} && !${detailLine}`, 10_000);
				await elsewhere("resume");
				await page.until(byText("[data-watch-controls] button", "Pause"), 10_000);
				// drawn once more by the daemon's next word, so a line that came back would be there to see
				await elsewhere("check", { key: "after-the-resume" });
				expect(await page.run(`Boolean(${detailLine})`)).toBe(false);
				expect(await page.run("window.trigger.isConnected && !window.trigger.hasAttribute('aria-describedby')")).toBe(
					true,
				);

				// the detail's Check now with GitHub down, and its Pause refused, each said above its buttons
				down = true;
				await enter(page, byText("[data-watch-controls] button", "Check now"));
				await page.until(detailLine, 20_000);
				expect((await said(page, controls)).line).toMatch(/^Couldn't check it\. /);
				down = false;
				// the daemon's refusal of the pause, as it answers one for a watch that is gone
				await page.run(`void (() => {
					const sent = window.fetch;
					window.fetch = (path, init) => String(path).endsWith("/pause")
						? Promise.resolve(new Response(JSON.stringify({ error: "that watch is gone" }), { status: 404 }))
						: sent(path, init);
				})()`);
				await enter(page, pause);
				await page.until(`${detailLine}?.textContent === "Couldn't pause it. That watch is gone."`, 10_000);
			});
		} finally {
			if (port === undefined) delete process.env.BANDA_PORT;
			else process.env.BANDA_PORT = port;
			await web.close();
			await daemon.close();
			await fake.close();
		}
	},
	240_000,
);
