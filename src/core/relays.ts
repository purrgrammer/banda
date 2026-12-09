/**
 * The relays the daemon speaks to for the owner's wallets (`nwc.ts`): one socket for each relay, shared by every wallet
 * behind it and by every call, and closed once nothing used it for a while. The sockets are applesauce's
 * (`applesauce-relay`); a relay that dropped is opened again only after a wait that grows with each failure, and is
 * not asked while it waits. The pool holds addresses and sockets and never a key: a wallet's key is its line's
 * (`nwc.ts`), and the lines over a pool close with it.
 */
import { normalizeURL } from "applesauce-core/helpers/url";
import { type Relay, type RelayOptions, RelayPool } from "applesauce-relay";

/** How long a relay's socket stays open with nothing asked through it. */
const IDLE_MS = 60_000;
/** The relays the daemon holds at once: an owner's wallets name few, and each may name four. */
const MAX_RELAYS = 16;
/** The calls one wallet has under way at once; the next waits its turn. */
const MAX_CALLS = 4;

/** A relay the daemon may speak to: over TLS, or on this computer. */
export function relayUrl(text: string): boolean {
	try {
		const url = new URL(text);
		const here = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
		return !url.username && !url.password && (url.protocol === "wss:" || (url.protocol === "ws:" && here));
	} catch {
		return false;
	}
}

/**
 * A frame a relay may send that the daemon's sockets pass on: JSON, an array, and for an `EVENT` an object where the
 * event goes. applesauce takes any `EVENT` as an event and anything else that parses as an end of stored events, and
 * rxjs ends the socket on text that is no JSON, so one stray frame would end every call through the relay.
 */
function wellFormed(data: unknown): boolean {
	if (typeof data !== "string") return false;
	try {
		const frame: unknown = JSON.parse(data);
		if (!Array.isArray(frame) || typeof frame[0] !== "string") return false;
		const event: unknown = frame[2];
		return frame[0] !== "EVENT" || (typeof event === "object" && event !== null && !Array.isArray(event));
	} catch {
		return false;
	}
}

type Socket = NonNullable<RelayOptions["WebSocket"]>;

/** Sockets that hear only well-formed frames: what a relay sends otherwise is dropped before anything reads it. */
function sifted(open: () => Socket): Socket {
	return function Sifted(url: string, protocols?: string | string[]) {
		const socket = new (open())(url, protocols);
		return new Proxy(socket, {
			get(target, key) {
				const value: unknown = Reflect.get(target, key, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
			set(target, key, value) {
				const heard =
					key === "onmessage" && typeof value === "function"
						? (event: MessageEvent) => {
								if (wellFormed(event.data)) value.call(target, event);
							}
						: value;
				return Reflect.set(target, key, heard, target);
			},
		});
	} as unknown as Socket;
}

export type RelaysOptions = {
	/** What opens a socket, so a test can stand in for a relay. */
	readonly WebSocket?: RelayOptions["WebSocket"];
	readonly idle?: number;
};

export class Relays {
	readonly #pool: RelayPool;
	/** The calls under way through each relay. */
	readonly #calls = new Map<Relay, number>();
	/** For each wallet, by its connection's public key: the calls under way, and those waiting. */
	readonly #turns = new Map<string, { busy: number; readonly waiting: (() => void)[] }>();
	/** What closes with the pool: the wallets' lines over it. */
	readonly #closing: (() => void)[] = [];
	/** How long a socket stays open with nothing asked through it. */
	readonly idle: number;

	constructor({ WebSocket, idle = IDLE_MS }: RelaysOptions = {}) {
		this.idle = idle;
		// the process's WebSocket as it is when a socket opens, so one put in place after this is the one used
		this.#pool = new RelayPool({ keepAlive: idle, WebSocket: sifted(() => WebSocket ?? globalThis.WebSocket) });
	}

	/**
	 * The relay at `url`, held until `free`: undefined for an address the daemon does not speak to, or with every place
	 * taken by a relay in use. One nothing is using gives up its place, the oldest first.
	 */
	hold(text: string): { readonly relay: Relay; readonly free: () => void } | undefined {
		if (!relayUrl(text)) return undefined;
		// the pool's own key for it, so a relay written two ways is one place
		const url = normalizeURL(text);
		const known = this.#pool.relays.size;
		const relay = this.#pool.relay(url);
		if (this.#pool.relays.size > known && known >= MAX_RELAYS) {
			const idle = [...this.#pool.relays.values()].find((each) => each !== relay && !this.#calls.has(each));
			this.#pool.remove(idle ?? relay);
			if (idle === undefined) return undefined;
		}
		this.#calls.set(relay, (this.#calls.get(relay) ?? 0) + 1);
		let held = true;
		return {
			relay,
			free: () => {
				if (!held) return;
				held = false;
				const left = (this.#calls.get(relay) ?? 1) - 1;
				if (left > 0) this.#calls.set(relay, left);
				else this.#calls.delete(relay);
			},
		};
	}

	/**
	 * A wallet's turn to ask, given back by calling what it resolves to; undefined when `signal` stopped it or `ms`
	 * passed while it waited.
	 */
	turn(wallet: string, ms: number, signal?: AbortSignal): Promise<(() => void) | undefined> {
		const turns = this.#turns.get(wallet) ?? { busy: 0, waiting: [] };
		this.#turns.set(wallet, turns);
		const done = () => {
			let given = false;
			return () => {
				if (given) return;
				given = true;
				const next = turns.waiting.shift();
				if (next !== undefined) return next();
				turns.busy -= 1;
				if (turns.busy === 0) this.#turns.delete(wallet);
			};
		};
		if (signal?.aborted) return Promise.resolve(undefined);
		if (turns.busy < MAX_CALLS) {
			turns.busy += 1;
			return Promise.resolve(done());
		}
		return new Promise((resolve) => {
			const leave = (given: (() => void) | undefined) => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", stopped);
				resolve(given);
			};
			// the one before hands its place on, so the count stays
			const mine = () => leave(done());
			const stopped = () => {
				turns.waiting.splice(turns.waiting.indexOf(mine), 1);
				leave(undefined);
			};
			const timer = setTimeout(stopped, ms);
			signal?.addEventListener("abort", stopped);
			turns.waiting.push(mine);
		});
	}

	/** Whether `relay` is still the pool's: one it let go of is never asked again. */
	holds(relay: Relay): boolean {
		return [...this.#pool.relays.values()].includes(relay);
	}

	/**
	 * `relay`'s socket looks open but does not answer: the pool lets it go, closing it, so whoever asks next opens a
	 * new one.
	 */
	stale(relay: Relay): void {
		if (!this.holds(relay)) return;
		this.#pool.remove(relay);
		this.#calls.delete(relay);
	}

	/** Run `step` as the pool closes. */
	closing(step: () => void): void {
		this.#closing.push(step);
	}

	/** The addresses of the relays held, for a test. */
	get held(): string[] {
		return [...this.#pool.relays.keys()];
	}

	/** Close every socket: the daemon is stopping. */
	close(): void {
		for (const step of this.#closing.splice(0)) step();
		this.#pool.close();
		this.#calls.clear();
	}
}

let shared: Relays | undefined;

/** The daemon's relays: one pool for the process. */
export function relays(): Relays {
	shared ??= new Relays();
	return shared;
}

/** Close the daemon's relays; the next call opens them again. */
export function closeRelays(): void {
	shared?.close();
	shared = undefined;
}
