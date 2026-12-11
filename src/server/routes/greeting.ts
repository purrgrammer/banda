/**
 * The lead's greeting (`../../core/greeting.ts`): `GET /api/greeting` says how it stands, `POST /api/greeting` asks for
 * one (nothing, when one runs, answered or was skipped), and `POST /api/greeting/skip` enters without one, stopping
 * the turn under way. The app reads it while first run shows, as it reads the providers.
 */
import { Companion, type CompanionDoc } from "../../core/companion.ts";
import { greet, greetingOf, skipGreeting } from "../../core/greeting.ts";
import { context } from "../../core/store.ts";
import { providerOf } from "../../core/tiers.ts";
import { stop } from "../../core/turn.ts";
import type { GreetingView } from "../api.ts";
import type { AreaModule } from "./area.ts";

/** The area; `fault` is the fault suite's point inside the commit that greets (`test/fault/`). */
export const greetingArea = (options: { readonly fault?: (point: string) => void } = {}): AreaModule => ({
	start: (deps) => ({
		route: async (request) => {
			if (request.path === "/greeting" && request.method === "GET")
				return { body: (await greetingOf(deps.harness)) satisfies GreetingView };
			if (request.method !== "POST") return undefined;
			if (request.path === "/greeting") {
				const choice: CompanionDoc = (await deps.harness.snapshot(Companion, context)) ?? {};
				const state = await greet(deps.harness, deps.core, providerOf(choice, deps.config.model), options.fault);
				deps.changed();
				return { body: state satisfies GreetingView };
			}
			if (request.path === "/greeting/skip") {
				// the word and the turn to stop, decided in one commit: a greeting that lands between finds the word
				const running = await deps.harness.commit(skipGreeting, context);
				if (running !== undefined) await stop(deps.harness, running);
				deps.changed();
				return { body: (await greetingOf(deps.harness)) satisfies GreetingView };
			}
			return undefined;
		},
	}),
});

export const greeting: AreaModule = greetingArea();
