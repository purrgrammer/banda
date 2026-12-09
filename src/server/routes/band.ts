/**
 * The band's own file (`../../core/band.ts`): `GET /api/band` reads the pins from `band.json` at the workspace root,
 * checked against its schema; `POST /api/band/pin` pins or unpins one, and `POST /api/band` centres the tiles or not,
 * each writing the file in effect at once. The shell stream carries the pins on
 * every push, so a change to the file by hand or by an agent shows with the next one. The file is read without
 * following a link, and one the daemon does not read is never written over. The file writes each pin as a string; the
 * API speaks it typed from API 2 (`Pin`), and as the file's string below it.
 */
import type { Context } from "@earendil-works/chord/context";
import { AGENT_NAME } from "../../core/agents.ts";
import {
	BAND_FILE,
	type BandFile,
	bandFile,
	DEFAULT_PINS,
	isPin,
	MAX_BAND_BYTES,
	pinned,
	readBandFile,
} from "../../core/band.ts";
import { context } from "../../core/store.ts";
import { readBytes, textOf, type Workspace, write } from "../agents.ts";
import type { BandView, BandViewBelow2, Pin } from "../api.ts";
import { BadRequest } from "../http.ts";
import type { AreaModule } from "./area.ts";

/** `band.json` as the daemon reads it (Sancho pinned with no file), or why it is not one it reads. */
async function readBand(workspace: Workspace, ctx: Context): Promise<BandFile | { readonly unreadable: string }> {
	const env = workspace.env();
	const path = `${workspace.root}/${BAND_FILE}`;
	// opened without following a link: none there is no file, a link (even one to nothing) is not one it reads
	const opened = await env.openBinaryReader(path, { noFollow: true }, ctx);
	if (!opened.ok) {
		if (opened.error.code === "not_found") return readBandFile(undefined);
		if (opened.error.code === "invalid") return { unreadable: "it is a link, not a file" };
		throw opened.error;
	}
	await opened.value.close(ctx);
	const read = await readBytes(env, path, MAX_BAND_BYTES, ctx);
	if (!("bytes" in read)) return read;
	const text = textOf(read.bytes);
	return "text" in text ? readBandFile(text.text) : text;
}

const unavailable: BandViewBelow2 = { pinned: [...DEFAULT_PINS], centred: false, unavailable: true };
const viewOf = (band: BandFile): BandViewBelow2 => ({ pinned: band.pinned, centred: band.centred === true });

/**
 * The pin `band.json` writes as `pin`, as the API speaks it from API 2. The file's two kinds of string are read here,
 * at the API's edge, and nowhere else.
 */
const typed = (pin: string): Pin =>
	pin.startsWith("group:") ? { room: Number(pin.slice("group:".length)) } : { agent: pin };

/** How `band.json` writes the pin a request names as the API speaks it from API 2; undefined when it names none. */
function written(value: unknown): string | undefined {
	if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).length !== 1)
		return undefined;
	const { agent, room } = value as { readonly agent?: unknown; readonly room?: unknown };
	if (typeof agent === "string") return AGENT_NAME.test(agent) ? agent : undefined;
	if (typeof room !== "number" || !Number.isSafeInteger(room)) return undefined;
	const pin = `group:${room}`;
	return isPin(pin) ? pin : undefined;
}

/** `band` as a client speaking `api` reads it: typed pins from API 2, the file's strings below it. */
const shown = (band: BandViewBelow2, api: number): BandView | BandViewBelow2 =>
	api >= 2 ? { ...band, pinned: band.pinned.map(typed) } : band;

/**
 * The band as the app shows it, each pin as `band.json` writes it: the file's pins, or Sancho's when the file is one
 * the daemon does not read.
 */
export async function bandView(workspace: Workspace, ctx: Context = context): Promise<BandViewBelow2> {
	try {
		const read = await readBand(workspace, ctx);
		return "unreadable" in read ? unavailable : viewOf(read);
	} catch {
		return unavailable;
	}
}

/** Change `band.json` as `change` says, and write it; the band as it is after. */
async function change(
	workspace: Workspace,
	change: (band: BandFile) => BandFile,
	ctx: Context = context,
): Promise<BandViewBelow2> {
	const read = await readBand(workspace, ctx);
	if ("unreadable" in read) throw new BadRequest(`band.json can't be changed here: ${read.unreadable}`, 409);
	const next = change(read);
	await write(workspace.env(), workspace, `${workspace.root}/${BAND_FILE}`, bandFile(next), ctx);
	return viewOf(next);
}

/** Pin `pin`, as `band.json` writes it (to the end of the row), or unpin it; the band as it is after. */
export const pin = (workspace: Workspace, pin: string, on: boolean, ctx: Context = context): Promise<BandViewBelow2> =>
	change(workspace, (band) => ({ ...band, pinned: pinned(band.pinned, pin, on) }), ctx);

/** Centre the pinned tiles or not; the band as it is after. */
export const centre = (workspace: Workspace, centred: boolean, ctx: Context = context): Promise<BandViewBelow2> =>
	change(workspace, ({ centred: _was, ...band }) => (centred ? { ...band, centred } : band), ctx);

export const band: AreaModule = {
	start: (deps) => {
		// one change to the file at a time: two quick pins never write over each other
		let last: Promise<unknown> = Promise.resolve();
		const serial = <T>(run: () => Promise<T>): Promise<T> => {
			const next = last.then(run, run);
			last = next.catch(() => {});
			return next;
		};
		return {
			// below API 2 the event carries the strings `ShellEvent`, this API's, no longer describes
			shell: async (api) => [{ type: "band", band: shown(await bandView(deps.workspace), api) as BandView }],
			route: async (request) => {
				const { api } = request;
				if (request.path === "/band") {
					if (request.method === "GET") return { body: shown(await bandView(deps.workspace), api) };
					if (request.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
					const { centred } = await request.json();
					if (typeof centred !== "boolean")
						throw new BadRequest("centred says whether the pinned tiles sit in the middle");
					const view = await serial(() => centre(deps.workspace, centred));
					deps.changed();
					return { body: shown(view, api) };
				}
				if (request.path !== "/band/pin") return undefined;
				if (request.method !== "POST") return { status: 405, body: { error: "method not allowed" } };
				const body = await request.json();
				const { on } = body;
				const which =
					api >= 2 ? written(body.pin) : typeof body.pin === "string" && isPin(body.pin) ? body.pin : undefined;
				if (which === undefined)
					throw new BadRequest(
						api >= 2 ? "pin is { agent: <its id> } or { room: <its room> }" : "pin is an agent's id or group:<room>",
					);
				if (typeof on !== "boolean") throw new BadRequest("on says whether to pin or unpin");
				const view = await serial(() => pin(deps.workspace, which, on));
				deps.changed();
				return { body: shown(view, api) };
			},
		};
	},
};
