/**
 * A link or a search result that names a failure a run folds away reaches it: on a real daemon whose model always fails
 * (one turn records the same failure four times, as the model request is tried again), the chat opened at the folded
 * one opens the run before it looks, and marks that failure as it marks any entry it was opened at. In an agent's chat
 * and in a group.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { expect, it } from "vitest";
import { startDaemon } from "../src/daemon.ts";
import { readDaemonFile } from "../src/home.ts";
import { hostBox } from "./fixtures/host-box.ts";
import { echoModels } from "./fixtures/models.ts";
import { tempHome, until, webServer } from "./helpers.ts";
import { hasChrome, type Page, withPage } from "./smoke/chrome.ts";

type Item = { id: number; role: string; error?: string };
type Notice = { entry: number; agent?: string; failed?: string };

/** A daemon whose model fails every request (`release` lets the failures out, held until then), and the app. */
async function failing(
	run: (at: {
		page: (url: string, use: (page: Page) => Promise<void>) => Promise<void>;
		owner: <T>(path: string, method?: string, body?: object) => Promise<T>;
		release: () => void;
	}) => Promise<void>,
) {
	const home = await tempHome();
	await writeFile(join(home, "config.json"), JSON.stringify({ model: { provider: "faux", modelId: "faux-1" } }));
	let release = () => {};
	const held = new Promise<void>((done) => {
		release = done;
	});
	const { models, faux } = echoModels();
	faux.setResponses(
		Array.from({ length: 200 }, () => async () => {
			await held;
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: "fetch failed" });
		}) as never,
	);
	const daemon = await startDaemon({ home, port: 0, models, log: () => {}, box: hostBox(home) });
	const token = (await readDaemonFile(home))?.token ?? "";
	const owner = async <T>(path: string, method = "GET", body?: object): Promise<T> => {
		const response = await fetch(`http://127.0.0.1:${daemon.port}/api${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-banda-api": "9" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		return (await response.json()) as T;
	};
	const port = process.env.BANDA_PORT;
	process.env.BANDA_PORT = String(daemon.port);
	const web = await webServer();
	try {
		await run({
			owner,
			release,
			page: (url, use) =>
				withPage(`${web.origin}/#token=${token}`, { width: 1440, height: 900 }, async (page) => {
					await page.until("document.body.innerText.trim().length > 0", 90_000);
					await page.goto(`${web.origin}/${url}`);
					await page.reload();
					await use(page);
					expect(page.errors()).toEqual([]);
				}),
		});
	} finally {
		if (port === undefined) delete process.env.BANDA_PORT;
		else process.env.BANDA_PORT = port;
		await web.close();
		await daemon.close();
	}
}

/** What the page shows of entry `entry` and of the run around it. */
const reached = (entry: number) => `(() => {
	const target = document.querySelector('[data-entry="${entry}"]');
	const run = target?.closest("[data-failure-run]");
	return {
		shown: target !== null && target.getClientRects().length > 0,
		marked: target?.hasAttribute("data-found") ?? false,
		open: run?.querySelector(":scope > button")?.getAttribute("aria-expanded") ?? null,
	};
})()`;

it.skipIf(!hasChrome())(
	"in an agent's chat: opened at a folded failure, the run opens and marks it",
	async () => {
		await failing(async ({ owner, release, page }) => {
			release();
			const posted = await owner<{ chat: number }>("/messages", "POST", {
				id: crypto.randomUUID(),
				text: "Book me a seat",
				agent: "sancho",
			});
			const errors = await until(async () => {
				const { items } = await owner<{ items: Item[] }>(`/chats/${posted.chat}/items?through=999999`);
				const failed = items.filter((item) => item.error !== undefined);
				return failed.length >= 2 ? failed : undefined;
			});
			const folded = errors[0]?.id as number;
			await page(`#/a/sancho?at=${folded}`, async (page) => {
				await page.until(`${reached(folded)}.marked`, 30_000);
				expect(await page.run(reached(folded))).toEqual({ shown: true, marked: true, open: "true" });
				// the turn goes on failing while the page is open, and each try joins the run where it stands. Once it is
				// over (the newest failure offers Try again, as it does only then), the run counts every one stored
				// but the newest
				await page.until(
					`[...document.querySelectorAll("[data-failure-run] button")].some((b) => b.textContent === "Try again")`,
					60_000,
				);
				const { items } = await owner<{ items: Item[] }>(`/chats/${posted.chat}/items?through=999999`);
				const earlier = items.filter((item) => item.error !== undefined).length - 1;
				expect(earlier).toBeGreaterThanOrEqual(1);
				await page.until(
					`document.querySelector("[data-failure-run] > button").textContent === "${earlier} earlier failure${earlier === 1 ? "" : "s"}"`,
				);
				// still open, the failure it was opened at in sight (its mark fades by then)
				expect(await page.run(reached(folded))).toMatchObject({ shown: true, open: "true" });
			});
		});
	},
	180_000,
);

it.skipIf(!hasChrome())(
	"in a group: opened at a folded failure, the run opens and marks it",
	async () => {
		await failing(async ({ owner, release, page }) => {
			// past the first run's greeting, which a failing model never gets through
			await owner("/greeting/skip", "POST");
			const { room } = await owner<{ room: number }>("/groups", "POST", { members: ["sancho"], name: "Trip" });
			// two asks while the first is still at work: the member fails each, one after another
			for (const text of ["Book me a seat", "And a hotel"])
				await owner(`/groups/${room}/messages`, "POST", { key: crypto.randomUUID(), text, mentions: ["sancho"] });
			release();
			const notices = await until(async () => {
				const group = await owner<{ notices: Notice[]; messages: { entry: number }[] }>(`/groups/${room}`);
				const failed = group.notices.filter((notice) => notice.failed !== undefined);
				if (failed.length < 2) return undefined;
				// adjacent in the log: no message of anyone's between them
				const [a, b] = failed.slice(-2) as [Notice, Notice];
				expect(group.messages.some((message) => message.entry > a.entry && message.entry < b.entry)).toBe(false);
				return failed;
			});
			const folded = notices.at(-2)?.entry as number;
			await page(`#/g/${room}?at=${folded}`, async (page) => {
				await page.until(`${reached(folded)}.marked`, 30_000);
				expect(await page.run(reached(folded))).toEqual({ shown: true, marked: true, open: "true" });
			});
		});
	},
	180_000,
);
