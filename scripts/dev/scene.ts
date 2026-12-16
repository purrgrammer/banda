/**
 * A scene: one state of the app worth looking at, and how to get there. To add one, write `scenes/<name>.ts` with a
 * default export `satisfies Scene`; for one pull request's screen, write the file anywhere and give `npm run try` its
 * path. A scene imports only types: all it uses is handed to it, so the same file also runs against the code the branch
 * started from (`--base`).
 */
import type { Page as ChromePage } from "../../test/smoke/chrome.ts";

/** How a scene, and an extra frame of one, may be named: lowercase words and numbers joined by `-`, as their files are. */
export const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type Width = "desktop" | "phone";
export type Scheme = "light" | "dark";

/** What the scripted model does when told something: text it sends the owner, or a tool it calls. */
export type Act = string | { readonly tool: string; readonly args: object };

export type Stage = {
	/** The daemon's API: GET, or POST with a body. A refusal throws. `path` starts after `/api`. */
	readonly api: <T = unknown>(path: string, body?: object) => Promise<T>;
	/** The newest event of `type` a client just connected is told on the shell's stream. */
	readonly shell: <T = unknown>(type: string) => Promise<T>;
	/** Wait until `check` gives a value (anything but undefined, null or false); `what` names it if it never comes. */
	readonly until: <T>(
		what: string,
		check: () => T | undefined | null | false | Promise<T | undefined | null | false>,
	) => Promise<T>;
	/** The first agent's id: its chat is `#/a/<id>`. */
	readonly agent: string;
	/** Send `text` to the first agent as the owner. */
	readonly tell: (text: string) => Promise<void>;
	readonly model: {
		/** When told something matching `when`, do all of `acts` in one step. The newest match wins over the built-in script. */
		readonly on: (when: RegExp, ...acts: readonly Act[]) => void;
	};
	/** What the demo effect tools (`send_message`, `pay`) did: nothing until the owner allowed it. */
	readonly ran: () => readonly { readonly tool: string; readonly args: object }[];
	/** The stand-in GitHub of a scene `with: ["github"]`: not connected until `connect`, and `pull` a link it knows. */
	readonly github: { readonly connect: () => Promise<void>; readonly pull: string };
};

export type Screen = Stage & {
	readonly page: ChromePage;
	readonly width: Width;
	/** Open a place by its hash, such as `#/connections`. */
	readonly go: (hash: string) => Promise<void>;
	/** Type `text` into the composer on screen and send it. */
	readonly say: (text: string) => Promise<void>;
	/** An extra frame, in each colour scheme, beside the last one: `<scene>-<name>-<width>-<scheme>.png`. `name` as `NAME` says. */
	readonly shoot: (name: string) => Promise<void>;
};

export type Fact = { readonly [name: string]: string | number | boolean };

export type Scene = {
	/** As its file, and as `NAME` says. */
	readonly name: string;
	/** One line: what it shows. */
	readonly about: string;
	readonly with?: readonly "github"[];
	/** The page opens on first run. Otherwise the owner is past it, with no greeting. */
	readonly firstRun?: true;
	/** Before a page opens; also all that `--keep` does. Each width has a home of its own. */
	readonly setup?: (stage: Stage) => Promise<void>;
	/** In the page, from the app's start to the state to show. */
	readonly steps?: (screen: Screen) => Promise<void>;
	/** An expression of the page, true once the state is on screen: a state or a stable attribute, not a wording. */
	readonly shows: { readonly [width in Width]: string };
	/** What the store holds, read through the API: it throws when that is not what the screen claims. */
	readonly fact: (stage: Stage) => Promise<Fact>;
};
