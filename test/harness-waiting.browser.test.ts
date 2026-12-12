/**
 * A coding session that waits on the owner is reached from the row that says so: a routine's run starts a session in
 * the run's own conversation, the session asks, the agent's row says it waits, and opening the row shows the routine's
 * line and the session's card with its ask, whose answer takes the count back down with no reload. The line stays
 * once the session ended, after a reload too, and opens the run, where the session's record is. The real web app in
 * Chrome against a real daemon, on pi-ai's faux provider and the fake ACP agent. `BANDA_HARNESS_SHOTS=<dir>` saves
 * screenshots.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ChatRow, HarnessesView } from "../src/server/api.ts";
import { routineSession } from "./fixtures/routine-session.ts";
import { until, webServer } from "./helpers.ts";
import { hasChrome, withPage } from "./smoke/chrome.ts";

const SHOTS = process.env.BANDA_HARNESS_SHOTS;
const COMMAND = "npm run routine";
const LINE = "You ran Daily digest";

/** The daemon whose routine's session asks, and the app served against it. */
async function scene() {
	const daemon = await routineSession(`ask ${COMMAND}`);
	const kept = process.env.BANDA_PORT;
	process.env.BANDA_PORT = String(daemon.port);
	const web = await webServer();
	return {
		...daemon,
		web,
		close: async () => {
			await web.close();
			await daemon.close();
			if (kept === undefined) delete process.env.BANDA_PORT;
			else process.env.BANDA_PORT = kept;
		},
	};
}

const visible = (selector: string, test: string) =>
	`[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.getClientRects().length > 0 && (${test}))`;
const row = (name: string) =>
	visible("button[aria-label]", `el.getAttribute("aria-label").startsWith(${JSON.stringify(name)})`);
const button = (label: string) => visible("button", `el.textContent.trim() === ${JSON.stringify(label)}`);
const line = visible("button[data-run-toggle]", `el.getAttribute("aria-label").startsWith(${JSON.stringify(LINE)})`);
const record = visible("[data-routine-run]", "true");
const card = visible("[data-harness-card]", "true");

for (const [width, height, scheme] of [
	[1440, 900, "light"],
	[390, 844, "dark"],
] as const)
	it.skipIf(!hasChrome())(
		`a routine's run's coding session that asks is answered from the row that says it waits, at ${width}px`,
		async () => {
			const { web, token, owner, ask, close } = await scene();
			try {
				const { session, chat } = await ask();
				// the session started in the run's own conversation, and is shown in the lead's chat
				expect(session?.chat).not.toBe(chat?.chat);
				expect(session?.shownIn).toBe(chat?.chat);
				if (SHOTS !== undefined) await mkdir(SHOTS, { recursive: true });
				await withPage(`${web.origin}/#token=${token}`, { width, height }, async (page) => {
					const shoot = async (name: string) => {
						if (SHOTS === undefined) return;
						// the ask's buttons rest a moment after they appear: shot once they are live
						await new Promise((resolve) => setTimeout(resolve, 800));
						await page.shoot(join(SHOTS, `routine-ask-${width}-${scheme}-${name}.png`));
					};
					await page.until("document.body.innerText.trim().length > 0", 90_000);
					await page.run(`localStorage.setItem("banda.theme", ${JSON.stringify(scheme)})`);
					await page.reload();
					// in Settings (a window), or on the band (a phone): the session's card is not on screen
					await page.until(row("Sancho"), 90_000);
					if (width >= 768) await page.run(`location.hash = "#/settings"`);
					await page.until(
						`(${row("Sancho")})?.getAttribute("aria-label").includes("waiting on you: 1 coding session")`,
					);
					// beside what is unread, on a phone whose chat was not opened yet
					await page.until(`document.title.startsWith("(1 waiting")`);
					expect(await page.run(`document.body.innerText.includes("Run a command")`)).toBe(false);
					await shoot("1-row");
					// the row opens the chat that shows the session: its card, and its ask
					await page.click(row("Sancho"));
					await page.until(button("Run a command"));
					expect(await page.run("location.hash")).toBe("#/a/sancho");
					// the routine's line says whose it is, above the card
					await page.until(
						`(${line})?.compareDocumentPosition(${button("Run a command")}) & Node.DOCUMENT_POSITION_FOLLOWING`,
					);
					await page.click(button("Run a command"));
					await page.until(`document.body.innerText.includes(${JSON.stringify(COMMAND)})`);
					await page.until(`(${button("Run")})?.disabled === false`);
					await shoot("2-chat");
					// a pointer at the line's middle opens the run; the ask stays drawn once, under the line, not again in it
					await page.click(line);
					await page.until(`(${line})?.getAttribute("aria-expanded") === "true"`);
					await page.until(`(${record})?.innerText.includes("Run the digest.")`);
					expect(await page.run(`(${record}).querySelector("[data-harness-card]") === null`)).toBe(true);
					expect(
						await page.run(
							`[...document.querySelectorAll("[data-harness-card]")].filter((el) => el.getClientRects().length > 0).length`,
						),
					).toBe(1);
					// the routine itself is reached from the opened run
					await page.until(button("Open Daily digest"));
					await shoot("2b-line-open");
					await page.click(line);
					await page.until(`(${line})?.getAttribute("aria-expanded") === "false"`);
					// answered, the row and the title stop saying it waits, with no reload
					await page.click(button("Run"));
					await page.until(`!document.title.includes("waiting")`);
					await until(async () => (await owner<ChatRow[]>("/chats")).every((one) => one.asks === 0));
					// the rows are written before the sessions in one push: the card follows the title, a moment later
					await page.until(`!(${button("Run")})`);
					if (width >= 768)
						expect(await page.run(`(${row("Sancho")}).getAttribute("aria-label").includes("waiting on you")`)).toBe(
							false,
						);
					await shoot("3-answered");
					// the session ends: its card leaves the chat, and the routine's line stays, after a reload too
					await until(async () =>
						(await owner<HarnessesView>("/harnesses")).sessions.every((one) => one.ended !== undefined),
					);
					await page.until(`!(${card})`);
					await page.reload();
					await page.until(line);
					expect(await page.run(`Boolean(${card})`)).toBe(false);
					await shoot("4-ended");
					// the line opens the run, where the session's record is: the routine's words, and the session's card as it ended
					await page.click(line);
					await page.until(`(${record})?.querySelector("[data-harness-card]") !== null`);
					expect(await page.run(`(${record}).innerText`)).toContain("Run the digest.");
					expect(await page.run(`(${record}).innerText`)).toContain("Ended its turn");
					await shoot("5-run");
					// "Open Daily digest" opens that routine's own detail, its title focused, at either width
					await page.click(button("Open Daily digest"));
					await page.until(
						`document.activeElement?.tagName === "H2" && document.activeElement.textContent.trim() === "Daily digest"`,
					);
					expect(await page.run(`Boolean(${visible("h3", `el.id === "routine-runs"`)})`)).toBe(true);
					await shoot("6-routine");
					expect(page.errors()).toEqual([]);
				});
			} finally {
				await close();
			}
		},
		240_000,
	);
