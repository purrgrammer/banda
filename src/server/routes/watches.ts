/**
 * Watches in full: the owner follows an object (`POST /api/watches`, answered with the id the store minted for it),
 * allows or declines the box's change to one (`POST /api/watches/:id/accept` with the `sha` shown or null,
 * `/decline`), changes what ends one, its wakes a day and what matters (`/edit` with the `sha` shown; `until: null` is
 * any end), pauses, resumes or removes one, and looks now (`/check`), each in effect at once and answered with the
 * control view. A watch's id is the store's, an opaque string of one path segment, or two for one from before ids
 * were minted; a bare name from a client below API 1 is refused as an older app's (`requested`). On start it finishes an owner's edit a restart cut short, so the box holds what the store accepted.
 */

import { secrets } from "../../core/connections.ts";
import { scrub } from "../../core/scrub.ts";
import { Followed, MAX_WAKES_A_DAY, Watches } from "../../core/watches.ts";
import { BadRequest } from "../http.ts";
import {
	accept,
	changeWatch,
	checkNow,
	createWatch,
	decline,
	finishEdits,
	forOwner,
	pause,
	relistUnreadable,
	remove,
	requested,
	watches as views,
} from "../watches.ts";
import type { AreaModule, AreaReply, AreaRequest } from "./area.ts";

/** A watch's action, by its id. */
const PATH = /^\/watches\/((?:[a-z0-9-]+\/)?[a-z0-9-]+)\/(accept|decline|edit|pause|resume|remove|check)$/;
const SHA = /^[0-9a-f]{64}$/;

/** An optional string field of a body, at most `max` long. */
const optional = (body: Record<string, unknown>, key: string, max: number): string | undefined => {
	const value = body[key];
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.length > max) throw new BadRequest(`${key} is text, at most ${max} long`);
	return value;
};

export const watches: AreaModule = {
	start: (deps) => {
		const reconcile = deps.core.reconcile;
		void finishEdits(deps.harness, deps.workspace).catch((error: unknown) =>
			deps.log(`watches: an edit is not in the box yet: ${(error as Error).message}`),
		);
		/** What every answer carries: the control room and the watches as they are after, so the app draws them at once. */
		/** The watches, each joined with its account as Connections draws it now, and what waits on a sign-in. */
		const joined = async () => views(deps.harness, deps.workspace, undefined, deps.signIns, deps.staleOf);
		const answer = async () => ({ control: await deps.control(), watches: await joined() });
		return {
			// the watches on the shell stream are the area's own event: a look, which moves their docs and nothing else the
			// shell shows, pushes them alone
			own: [Watches, Followed],
			shell: async () => [{ type: "watches", watches: await joined() }],
			route: (request) =>
				serve(request).catch(async (thrown: unknown) => {
					const error = await forOwner(deps.harness, deps.workspace, thrown);
					// a refusal's detail is what the box said: the log keeps it, scrubbed; the owner has banda's words. The
					// secrets it is scrubbed of may not be readable: then it is left out, and the refusal is still the answer
					const { detail } = error instanceof BadRequest ? error : {};
					if (detail !== undefined) {
						const said = await secrets(deps.home).then(
							(known) => scrub(detail, known),
							() => "what the box said is left out, as its secrets could not be read to scrub it",
						);
						deps.log(`watches: ${(error as BadRequest).message}: ${said}`);
					}
					throw error;
				}),
		};
		async function serve(request: AreaRequest): Promise<AreaReply | undefined> {
			if (request.path === "/watches") {
				if (request.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
				const body = await request.json();
				const agent = optional(body, "agent", 64);
				const object = optional(body, "object", 500);
				const account = optional(body, "account", 200);
				const until = optional(body, "until", 32);
				const ask = optional(body, "ask", 8000);
				if (agent === undefined || object === undefined)
					throw new BadRequest("a watch names its agent and the link it follows");
				const { id, name } = await createWatch(
					deps.harness,
					deps.workspace,
					reconcile,
					(harness, watch, ctx) => deps.core.lookWatch(harness, watch, ctx),
					{
						agent,
						object,
						...(account === undefined ? {} : { account }),
						...(until === undefined ? {} : { until }),
						...(ask === undefined ? {} : { ask }),
					},
					Date.now(),
				);
				deps.changed();
				return { body: { id, name, ...(await answer()) } };
			}
			const match = PATH.exec(request.path);
			if (match === null) return undefined;
			if (request.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
			const [, path = "", action] = match;
			const body = await request.json();
			const id = requested(path, request.api);
			const now = Date.now();
			if (action === "accept") {
				const { sha } = body;
				if (sha !== null && (typeof sha !== "string" || !SHA.test(sha)))
					throw new BadRequest("sha is the hash of the version you saw, or null for a removal");
				await accept(
					deps.harness,
					deps.workspace,
					reconcile,
					(harness, watch, ctx) => deps.core.lookWatch(harness, watch, ctx),
					id,
					sha,
					now,
				);
			} else if (action === "edit") {
				const { sha, until, wakesADay } = body;
				if (typeof sha !== "string" || !SHA.test(sha)) throw new BadRequest("sha is the hash of the version you saw");
				if (until !== undefined && until !== null && (typeof until !== "string" || until.length > 32))
					throw new BadRequest("until is one of its ends, or null for any of them");
				if (
					wakesADay !== undefined &&
					(typeof wakesADay !== "number" ||
						!Number.isInteger(wakesADay) ||
						wakesADay < 1 ||
						wakesADay > MAX_WAKES_A_DAY)
				)
					throw new BadRequest(`wakes a day is a whole number from 1 to ${MAX_WAKES_A_DAY}`);
				const ask = optional(body, "ask", 8000);
				await changeWatch(
					deps.harness,
					deps.workspace,
					reconcile,
					id,
					{
						...(until === undefined ? {} : { until: until as string | null }),
						...(wakesADay === undefined ? {} : { wakesADay }),
						...(ask === undefined ? {} : { ask }),
					},
					sha,
					now,
				);
			} else if (action === "decline") await decline(deps.harness, deps.workspace, id);
			else if (action === "remove") await remove(deps.harness, deps.workspace, reconcile, id, now);
			else if (action === "pause" || action === "resume") {
				const found = await pause(deps.harness, reconcile, id, action === "pause", now);
				if (!found) throw new BadRequest("that watch is gone", 404);
			} else {
				const { key } = body;
				if (typeof key !== "string") throw new BadRequest("key names the click");
				const looked = await checkNow(
					async (watch, click) => {
						// one that reads nothing since its connection cannot read its kind lists that connection again
						// first, once the click is known to be a new one
						await relistUnreadable(deps.harness, watch, click, deps.relist);
						return deps.core.checkWatch(deps.harness, watch, click);
					},
					id,
					key,
				);
				deps.changed();
				return { body: { looked, ...(await answer()) } };
			}
			deps.changed();
			return { body: await answer() };
		}
	},
};
