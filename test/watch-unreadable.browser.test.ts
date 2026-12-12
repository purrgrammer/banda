/**
 * A watch its connection cannot read, in the app against a daemon (DESIGN.md, "A connection says how each kind of
 * object is followed"): GitHub, faked, comes to list no `actions_*` tools. A change waiting that no one can allow, on
 * its card in the chat and on its row in the panel, says why once before any press and offers only Don't, as the main
 * button; a watch that reads a pull request goes on saying how its looks went while such a change waits; one in effect
 * says why whole on its row and its detail, with no look to wait for; and Check now pressed four times with one click
 * lists GitHub once, a listing that fails saying GitHub's problem.
 *
 * `BANDA_WATCH_SHOTS=<folder>` keeps screenshots of each, at 1280 light and 390 dark.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import type { WatchView } from "../src/server/api.ts";
import { githubObjectDefinition, startGithubObjects } from "./fixtures/github-objects.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { tempHome, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_WATCH_SHOTS;
const PR = "https://github.com/acme/banda/pull/34";
const run = (id: number) => `https://github.com/acme/banda/actions/runs/${id}`;
const KEY = "fake-key-0123456789";
const CAN = "a pull request, issue, notification, discussion or repository";
const REFUSED = `GitHub, as you connected it, can't read a workflow run. Follow ${CAN} instead.`;
const WHY = `GitHub, as you connected it, can't read a workflow run. Stop this watch, or follow ${CAN} instead.`;

/** The change no one can allow, as its card (`card`) or its row (`row`) draws it. */
const drawn = (page: Page, where: "card" | "row") =>
	page.run<{
		said: string;
		times: number;
		buttons: { text: string; variant: string | null; why: string | undefined }[];
		waiting: boolean;
	}>(
		`(() => {
			const note = [...document.querySelectorAll("[data-watch-unreadable]")]
				.find((each) => (each.closest("li") !== null) === ${where === "row"});
			const box = ${where === "row"} ? note.closest("li") : note.parentElement;
			return {
				said: note.textContent.trim(),
				times: box.innerText.split(note.textContent.trim()).length - 1,
				buttons: [...box.querySelectorAll("button")].map((button) => ({
					text: button.textContent.trim(),
					variant: button.getAttribute("data-variant"),
					// what a screen reader says with it: the reason there is no Allow
					why: document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent.trim(),
				})),
				waiting: box.innerText.includes("Waiting for you"),
			};
		})()`,
	);

it.skipIf(!hasChrome())(
	"says why a change can't be allowed before any press, offers only Don't, and lists once for one click",
	async () => {
		const fake = await startGithubObjects({ auth: "key" });
		const all = fake.tools;
		let listings = 0;
		let down = false;
		fake.onList = async () => {
			listings++;
			if (down) throw new Error("down");
		};
		// the agent asks to follow a run, while GitHub can still read one
		const faux = fauxProvider({ tokensPerSecond: 400 });
		const models = createModels();
		models.setProvider(faux.provider);
		faux.setResponses(
			Array.from({ length: 50 }, () => (context: { messages: { role: string }[] }) => {
				// the turn so far: nothing yet, then the `watch` call, then the word to the owner
				const said = context.messages.length - 1 - context.messages.map((m) => m.role).lastIndexOf("user");
				if (said === 0)
					return fauxAssistantMessage(
						[fauxToolCall("watch", { object: run(21), ask: "Tell me if the release run fails." } as never)],
						{ stopReason: "toolUse" },
					);
				if (said === 2)
					return fauxAssistantMessage([fauxToolCall("message_user", { text: "I asked to follow it." } as never)], {
						stopReason: "toolUse",
					});
				return fauxAssistantMessage("Done.");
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
			const api = async (path: string, body: unknown) => {
				const answer = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-banda-api": "1" },
					body: JSON.stringify(body),
				});
				return {
					status: answer.status,
					body: (await answer.json()) as {
						id?: string;
						error?: string;
						looked?: { outcome: string; why?: string };
						watches?: WatchView[];
					},
				};
			};
			await api("/capabilities/connections/github/add", {});
			await api("/capabilities/connections/github/key", { key: KEY, agent: "sancho" });
			// the owner follows a pull request and a run, both read; the agent asks for another run
			const ask = "Tell me what changes.";
			const pr = await api("/watches", { agent: "sancho", object: PR, ask });
			const followed = await api("/watches", { agent: "sancho", object: run(20), ask });
			expect([pr.status, followed.status]).toEqual([200, 200]);
			const prId = pr.body.id ?? "";
			const runId = followed.body.id ?? "";
			const sent = await api("/messages", { id: randomUUID(), thread: "main", text: "watch the release run" });
			expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 200 });

			await withPage(`${web.origin}/#token=${token}`, { width: 1280, height: 900 }, async (page) => {
				await page.until("document.body.innerText.trim().length > 0", 90_000);
				await page.run("location.hash = '#/a/sancho'");
				// asked while GitHub could read it: its card offers Follow it
				await page.until(
					`[...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Follow it")`,
					60_000,
				);

				// GitHub comes to list no Actions tools, and a change written by hand would make the pull request's
				// watch follow a run
				fake.tools = all.filter((tool) => !tool.name.startsWith("actions_"));
				expect((await api("/capabilities/connections/github/refresh", {})).status).toBe(200);
				const path = pr.body.watches?.find((watch) => watch.id === prId)?.path ?? "";
				const file = join(home, "workspace", path);
				await writeFile(file, (await readFile(file, "utf8")).replace(PR, run(22)));

				// Check now, four presses of one click: GitHub is listed once, and the look says why once
				const before = listings;
				const presses = [];
				for (let press = 0; press < 4; press++)
					presses.push(await api(`/watches/${encodeURIComponent(runId)}/check`, { key: "click-1" }));
				expect(listings - before).toBe(1);
				expect(presses.map((press) => press.body.looked)).toEqual([
					{ outcome: "failed", why: WHY },
					{ outcome: "already" },
					{ outcome: "already" },
					{ outcome: "already" },
				]);
				// a listing that fails says GitHub's problem, not that it can't read
				down = true;
				const failed = await api(`/watches/${encodeURIComponent(runId)}/check`, { key: "click-2" });
				down = false;
				expect(failed.status).toBe(502);
				expect(failed.body.error).toMatch(/^GitHub didn't list its tools\./);
				expect(failed.body.error).not.toContain("can't read");

				// the daemon's list: the pull request's watch is judged by its file in effect, the refusal is its change's
				const views = presses[0]?.body.watches ?? [];
				const reading = views.find((watch) => watch.id === prId);
				expect(reading?.unreadable).toBeUndefined();
				expect(reading?.state).not.toBe("failing");
				expect(reading?.change).toMatchObject({ kind: "changed", unreadable: REFUSED });
				expect(views.find((watch) => watch.id === runId)?.unreadable).toBe(WHY);

				// the card: the reason once, before any press; no Follow it; Don't is the main button
				await page.until(`document.querySelectorAll("[data-watch-unreadable]").length > 0`, 30_000);
				const only = [{ text: "Don't", variant: "default", why: REFUSED }];
				expect(await drawn(page, "card")).toEqual({ said: REFUSED, times: 1, buttons: only, waiting: false });

				// the panel: the change's row says the same, once, and offers only Don't
				if (!(await page.run<boolean>(`document.querySelector('[aria-label="Hide the panel"]') !== null`)))
					await page.click(`document.querySelector('[aria-label="Show the panel"]')`);
				await page.until(`document.querySelector("li [data-watch-unreadable]")`, 20_000);
				expect(await drawn(page, "row")).toEqual({ said: REFUSED, times: 1, buttons: only, waiting: false });
				// the run's own row says why whole, the fix in view, and names no look to wait for
				const row = `[...document.querySelectorAll("li")].find((li) => li.innerText.includes(${JSON.stringify(WHY)}))`;
				await page.until(row, 20_000);
				expect(
					await page.run(`(() => {
						const line = [...${row}.querySelectorAll("span")].find((span) => span.textContent === ${JSON.stringify(WHY)});
						return line.scrollWidth <= line.clientWidth && line.scrollHeight <= line.clientHeight;
					})()`),
				).toBe(true);
				if (SHOTS !== undefined) await page.shoot(join(SHOTS, "1280-light-card-and-rows.png"));

				// its detail: why, with no last look and no next one
				await page.click(`${row}.querySelector('[aria-label$=": open"]')`);
				await page.until(`document.querySelector("[data-watch-controls]")`, 10_000);
				const detail = await page.run<string>(
					`document.querySelector("[data-watch-controls]").parentElement.innerText`,
				);
				expect(detail).toContain(WHY);
				expect(detail).not.toContain("Next look");
				expect(detail).not.toMatch(/\bLast\b/);
				if (SHOTS !== undefined) await page.shoot(join(SHOTS, "1280-light-detail.png"));

				// Don't, the act that works: the card goes, and the pull request's watch stays as it was
				await page.click(
					`[...document.querySelectorAll("[data-watch-unreadable]")].find((each) => each.closest("li") === null)
						.parentElement.querySelector("button")`,
				);
				await page.until(
					`![...document.querySelectorAll("[data-watch-unreadable]")].some((each) => each.closest("li") === null)`,
					20_000,
				);
			});

			if (SHOTS !== undefined) {
				// the agent asks again, so a card waits; then the same at a phone's width, dark
				fake.tools = all;
				await api("/capabilities/connections/github/refresh", {});
				await api("/messages", { id: randomUUID(), thread: "main", text: "watch the release run again" });
				await withPage(`${web.origin}/#token=${token}`, { width: 390, height: 844 }, async (page) => {
					await page.input("Emulation.setEmulatedMedia", {
						features: [{ name: "prefers-color-scheme", value: "dark" }],
					});
					await page.until("document.body.innerText.trim().length > 0", 90_000);
					await page.run("location.hash = '#/a/sancho'");
					await page.until(
						`[...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Follow it")`,
						60_000,
					);
					fake.tools = all.filter((tool) => !tool.name.startsWith("actions_"));
					await api("/capabilities/connections/github/refresh", {});
					await page.until(`document.querySelectorAll("[data-watch-unreadable]").length > 0`, 30_000);
					await page.run(`document.querySelector("[data-watch-unreadable]").scrollIntoView({ block: "center" })`);
					await page.shoot(join(SHOTS, "390-dark-card.png"));
					// on a phone the chat's name opens its panel
					await page.click(`document.querySelector('header button:not([aria-label="Back to the band"])')`);
					await page.until(`document.querySelector("li [data-watch-unreadable]")`, 20_000);
					await page.run(`document.querySelector("li [data-watch-unreadable]").scrollIntoView({ block: "center" })`);
					await page.shoot(join(SHOTS, "390-dark-rows.png"));
					const row = `[...document.querySelectorAll("li")].find((li) => li.innerText.includes(${JSON.stringify(WHY)}))`;
					await page.click(`${row}.querySelector('[aria-label$=": open"]')`);
					await page.until(`document.querySelector("[data-watch-controls]")`, 10_000);
					await page.shoot(join(SHOTS, "390-dark-detail.png"));
				});
			}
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
