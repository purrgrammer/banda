/**
 * banda.connections as version 4 reads a doc any earlier version wrote. Its own module, with no import that runs, so the
 * home's format step that reads that doc (`format-connections-added.ts`) can use it before anything else loads.
 */
import type { ConnectedValue } from "./connections.ts";

/** What a home's connections are before anything is connected. */
export const emptyConnected = (): ConnectedValue => ({
	epoch: 0,
	connections: {},
	off: {},
	accounts: {},
	on: {},
	public: {},
	added: {},
	servers: {},
	reads: {},
	versions: 0,
});

/** A version 1 to 3 doc as any build wrote it: what came later may be missing, and the shapes `connectedBefore4` names. */
export type OldConnected = Partial<Omit<ConnectedValue, "connections" | "off">> & {
	connections?: { [name: string]: ConnectedValue["connections"][string] | OldListing };
	off?: { [tool: string]: ConnectedValue["off"][string] | true };
};

/** A listing 0.1.0-alpha.8 or earlier kept: bound to the hash of the connection's accepted file, as `version` is now. */
type OldListing = Omit<ConnectedValue["connections"][string], "version"> & { sha: string };

/**
 * A doc any earlier version holds, in version 4: each field it lacks as `initial` has it, a listing's `sha` as its
 * `version` (the definition it was listed for; it differs from every definition now, so it is listed again), and a tool
 * switched off as `true`, which only the owner could do then, as the owner's.
 */
export function connectedBefore4(old: OldConnected): ConnectedValue {
	const connections: ConnectedValue["connections"] = {};
	for (const [name, listing] of Object.entries(old.connections ?? {})) {
		if ("sha" in listing) {
			const { sha, ...rest } = listing;
			connections[name] = { ...rest, version: sha };
		} else connections[name] = listing;
	}
	const off: ConnectedValue["off"] = {};
	for (const [tool, why] of Object.entries(old.off ?? {})) off[tool] = why === true ? "owner" : why;
	return { ...emptyConnected(), ...old, connections, off };
}
