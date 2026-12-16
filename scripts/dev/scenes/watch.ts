import type { WatchesShellEvent } from "../../../src/server/api.ts";
import type { Scene, Stage } from "../scene.ts";

const watches = async ({ shell }: Stage) => (await shell<WatchesShellEvent>("watches")).watches;

export default {
	name: "watch",
	about: "A pull request an agent showed, followed until it is merged.",
	with: ["github"],
	setup: async (stage) => {
		await stage.github.connect();
		stage.model.on(/pull request/i, {
			tool: "message_user",
			args: { text: "It's open, with one check still running.", objects: [stage.github.pull] },
		});
		await stage.tell("How is my pull request?");
		await stage.api("/watches", { agent: stage.agent, object: stage.github.pull });
		await stage.until("the watch has looked once", async () => (await watches(stage))[0]?.state === "active");
	},
	steps: async ({ agent, go, page, shoot }) => {
		await go(`#/a/${agent}`);
		await page.until(`document.querySelector("[data-following]")`);
		await shoot("card");
		await page.click(`document.querySelector("header h1 button")`);
	},
	shows: {
		desktop: `document.querySelector('li[class*="group/watch"]')`,
		phone: `document.querySelector('li[class*="group/watch"]')`,
	},
	fact: async (stage) => {
		const [watch, ...others] = await watches(stage);
		if (watch?.state !== "active") throw new Error(`the watch is ${watch?.state ?? "not there"}, not active`);
		return { watches: 1 + others.length, state: watch.state };
	},
} satisfies Scene;
