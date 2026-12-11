/**
 * The lead's greeting (`../../core/greeting.ts`): `GET /api/greeting` says how it stands, `POST /api/greeting` asks for
 * one (nothing, when one runs, answered or was skipped), and `POST /api/greeting/skip` enters without one, stopping
 * the turn under way. The app reads it while first run shows, as it reads the providers.
 */
import { LEAD } from "../../core/agent-id.ts";
import { Companion, type CompanionDoc } from "../../core/companion.ts";
import { GreetingRefused, greet, greetingOf, skipGreeting } from "../../core/greeting.ts";
import { context } from "../../core/store.ts";
import { providerOf } from "../../core/tiers.ts";
import { stop } from "../../core/turn.ts";
import type { GreetingView } from "../api.ts";
import { BadRequest } from "../http.ts";
import type { AreaModule } from "./area.ts";

/** The area; `fault` is the fault suite's point inside the commit that greets (`test/fault/`). */
export const greetingArea = (options: { readonly fault?: (point: string) => void } = {}): AreaModule => ({
	start: (deps) => ({
		route: async (request) => {
			if (request.path === "/greeting" && request.method === "GET")
				return { body: (await greetingOf(deps.harness, deps.core)) satisfies GreetingView };
			if (request.method !== "POST") return undefined;
			if (request.path === "/greeting") {
				const choice: CompanionDoc = (await deps.harness.snapshot(Companion, context)) ?? {};
				try {
					const state = await greet(deps.harness, deps.core, providerOf(choice, deps.config.model), options.fault);
					deps.changed();
					return { body: state satisfies GreetingView };
				} catch (error) {
					if (error instanceof GreetingRefused) throw new BadRequest(error.message, 409);
					throw error;
				}
			}
			if (request.path === "/greeting/skip") {
				const before = await greetingOf(deps.harness, deps.core);
				await deps.harness.commit(skipGreeting, context);
				// a greeting under way goes no further: the owner entered without it
				if (before.state === "running") {
					const chat = await deps.core.directChat(deps.harness, LEAD);
					if (chat !== undefined) await stop(deps.harness, chat);
				}
				deps.changed();
				return { body: (await greetingOf(deps.harness, deps.core)) satisfies GreetingView };
			}
			return undefined;
		},
	}),
});

export const greeting: AreaModule = greetingArea();
