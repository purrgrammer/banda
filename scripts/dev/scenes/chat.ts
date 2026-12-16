import type { GreetingView } from "../../../src/server/api.ts";
import type { Scene } from "../scene.ts";

const said = (mine: boolean) => `document.querySelectorAll("[data-message-bubble]${mine ? "" : ":not([data-mine])"}")`;

export default {
	name: "chat",
	about: "First run: the first agent's greeting, then a message and its answer.",
	firstRun: true,
	steps: async ({ agent, go, page, say, shoot, until, api }) => {
		// the page itself asks for the greeting
		await until("the agent greeted", async () => (await api<GreetingView>("/greeting")).state === "answered");
		// the app in place of first run
		await page.until(`document.querySelector("nav, form:has(textarea)")`);
		await shoot("home");
		await go(`#/a/${agent}`);
		await page.until(`${said(false)}.length === 1`);
		await say("What can you do for me on a Monday morning?");
	},
	shows: { desktop: `${said(false)}.length === 2`, phone: `${said(false)}.length === 2` },
	fact: async ({ api }) => ({ greeting: (await api<GreetingView>("/greeting")).state }),
} satisfies Scene;
