import type { OpenWait, StatusView } from "../../../src/server/api.ts";
import type { Scene, Stage } from "../scene.ts";

const ask = `document.querySelector("[data-open-ask]")`;

const open = async ({ api, until }: Stage): Promise<OpenWait> =>
	until("an ask is open", async () => (await api<StatusView>("/status")).waits[0]);

export default {
	name: "approval",
	about: "An agent asks before it sends a message for you.",
	setup: async (stage) => {
		await stage.tell("Tell Ana I'm running late.");
		await open(stage);
	},
	steps: async ({ agent, go }) => go(`#/a/${agent}`),
	// its buttons take a press: a card that just appeared holds still first
	shows: {
		desktop: `${ask}?.querySelector("button:not(:disabled)")`,
		phone: `${ask}?.querySelector("button:not(:disabled)")`,
	},
	fact: async (stage) => {
		const { ask } = await open(stage);
		const sent = stage.ran().length;
		if (sent > 0) throw new Error("the message was sent before the owner allowed it");
		return { asksOpen: (await stage.api<StatusView>("/status")).waits.length, ask: ask.type, sent };
	},
} satisfies Scene;
