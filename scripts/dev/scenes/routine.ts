import type { ControlView, RoutineView } from "../../../src/server/api.ts";
import type { Scene, Stage } from "../scene.ts";

const routine = ({ api, until }: Stage): Promise<RoutineView> =>
	until("there is a routine", async () => (await api<ControlView>("/control")).routines[0]);

export default {
	name: "routine",
	about: "A routine an agent proposed, waiting in the chat and then allowed, in its panel.",
	setup: async (stage) => {
		stage.model.on(
			/every morning/i,
			{
				tool: "schedule",
				args: {
					name: "morning-plan",
					description: "Your day, before it starts",
					cron: "30 8 * * 1-5",
					zone: "Europe/Lisbon",
					ask: "Read what is due today and send the owner a short plan.",
				},
			},
			"I can do that on weekdays at 08:30. Allow it and it starts tomorrow.",
		);
		await stage.tell("Plan my day every morning.");
		await routine(stage);
	},
	steps: async (screen) => {
		const { agent, api, go, page, shoot } = screen;
		await go(`#/a/${agent}`);
		await page.until(`document.querySelector("[data-routine-scope]")`);
		await shoot("ask");
		const { id, change } = await routine(screen);
		if (change === undefined || !("sha" in change)) throw new Error("the routine does not wait for the owner");
		await api(`/routines/${id}/accept`, { sha: change.sha });
		// the chat's own name opens its panel, at both widths
		await page.click(`document.querySelector("header h1 button")`);
	},
	shows: {
		desktop: `document.querySelector('li[class*="group/routine"]')`,
		phone: `document.querySelector('li[class*="group/routine"]')`,
	},
	fact: async (stage) => {
		const { name, state, accepted } = await routine(stage);
		if (state !== "active") throw new Error(`the routine is ${state}, not active`);
		return { routine: name, state, when: accepted?.routine?.when ?? "" };
	},
} satisfies Scene;
