/**
 * Settings, a group and the browser say a refusal where the owner acted (DESIGN.md "Copy"): pause all, sign out (of a
 * site, a provider, a connection's account), a group's rename, members and archive, revoking a permission, and taking
 * the browser over or stopping it. Each site's action returns the daemon's promise, so a refusal is one `role="alert"`
 * line in place, "Couldn't X. " and the daemon's words; the pressed control keeps the focus (it is never disabled, and
 * the line describes it), and the line goes with the next press. No site tells it as a toast.
 *
 * There is no DOM here: a component renders to markup, again after each press, with its state kept between renders
 * (React's `useState` and `useRef` by call order), and each element's handlers as the render gave them.
 */
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAvatarFace } from "../../../src/core/avatar-face.ts";
import type { AccountView, ConnectionView } from "../../../src/server/api.ts";
import { Refused } from "../lib/refusals.ts";

const hooks = vi.hoisted(() => ({
	slots: [] as unknown[],
	at: 0,
	/** Every element the last render made, its type and props, in order. */
	made: [] as { type: unknown; props: Record<string, unknown> }[],
	/** Whether effects run, after each render, as the app runs them: a component that reads its daemon needs them. */
	effects: false,
	ran: [] as (() => void)[],
}));
vi.mock("react", async (original) => {
	const react = await original<typeof import("react")>();
	const slot = (initial: () => unknown) => {
		const at = hooks.at++;
		if (!(at in hooks.slots)) hooks.slots[at] = initial();
		return at;
	};
	return {
		...react,
		// state lives across renders, by call order, as React keeps it
		useState: (initial: unknown) => {
			const at = slot(() => (typeof initial === "function" ? initial() : initial));
			const set = (next: unknown) => {
				hooks.slots[at] = typeof next === "function" ? next(hooks.slots[at]) : next;
			};
			return [hooks.slots[at], set];
		},
		useRef: (initial: unknown) => hooks.slots[slot(() => ({ current: initial }))],
		// a callback and an effect are kept by what they depend on, as React keeps them; an effect runs after the render
		useCallback: (callback: unknown, deps: readonly unknown[]) => {
			const kept = hooks.slots[slot(() => ({ callback, deps }))] as { callback: unknown; deps: readonly unknown[] };
			if (deps.some((dep, n) => !Object.is(dep, kept.deps[n]))) Object.assign(kept, { callback, deps });
			return kept.callback;
		},
		useEffect: (effect: () => undefined | (() => void), deps?: readonly unknown[]) => {
			const kept = hooks.slots[slot(() => ({}))] as {
				deps?: readonly unknown[] | undefined;
				stop?: (() => void) | undefined;
			};
			if (!hooks.effects) return;
			if (kept.deps !== undefined && deps !== undefined && deps.every((dep, n) => Object.is(dep, kept.deps?.[n])))
				return;
			kept.deps = deps;
			hooks.ran.push(() => {
				kept.stop?.();
				kept.stop = effect() ?? undefined;
			});
		},
	};
});
const { record } = vi.hoisted(() => ({
	record: async (original: () => Promise<Record<string, unknown>>) => {
		const runtime = await original();
		const keep =
			(make: (...args: unknown[]) => unknown) =>
			(type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => {
				hooks.made.push({ type, props });
				return make(type, props, ...rest);
			};
		return {
			...runtime,
			...(typeof runtime.jsx === "function"
				? { jsx: keep(runtime.jsx as never), jsxs: keep(runtime.jsxs as never) }
				: {}),
			...(typeof runtime.jsxDEV === "function" ? { jsxDEV: keep(runtime.jsxDEV as never) } : {}),
		};
	},
}));
vi.mock("react/jsx-runtime", (original) => record(original as never));
vi.mock("react/jsx-dev-runtime", (original) => record(original as never));
// a confirm and a menu are open in the app; here their actions are what the render gave them
vi.mock("./Confirm.tsx", () => ({
	Confirm: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@/components/ui/dropdown-menu", () => {
	const through = ({ children }: { children?: unknown }) => children ?? null;
	return {
		DropdownMenu: through,
		DropdownMenuTrigger: through,
		DropdownMenuContent: through,
		DropdownMenuItem: through,
		DropdownMenuSeparator: () => null,
		DropdownMenuLabel: through,
		DropdownMenuGroup: through,
	};
});
const toasts = vi.hoisted(() => ({ said: [] as unknown[][] }));
vi.mock("sonner", () => {
	const told = (...args: unknown[]) => void toasts.said.push(args);
	return { toast: Object.assign(told, { error: told, success: told, message: told, info: told }), Toaster: () => null };
});

// the Hosts block asks the daemon itself: here it asks a fake one
const daemon = vi.hoisted(() => ({
	revoke: (_id: string): Promise<unknown> => Promise.resolve({}),
	hold: (_chat: number, _hold: boolean): Promise<unknown> => Promise.resolve({}),
	api: (_path: string, _init?: { method?: string }): Promise<unknown> => Promise.resolve({}),
}));
vi.mock("../lib/api.ts", () => ({
	revokePermission: (id: string) => daemon.revoke(id),
	api: (path: string, init?: { method?: string }) => daemon.api(path, init),
	holdBrowser: (chat: number, hold: boolean) => daemon.hold(chat, hold),
	// the enlarged browser's feed: no events, until it is closed
	browserEvents: (_chat: number, _on: unknown, signal: AbortSignal) =>
		new Promise<void>((done) => signal.addEventListener("abort", () => done())),
	runsOnDevice: false,
}));
// the enlarged browser is open on chat 1, the page the owner's
const owned = { running: true, preparing: false, control: "owner", chat: 1 } as const;
vi.mock("../lib/shell.ts", () => ({
	showControl: () => {},
	useShell: () => ({}),
	browserOf: () => owned,
	showBrowser: () => {},
}));
vi.mock("../lib/browser.ts", () => ({ useBrowserOpen: () => 1, setBrowserOpen: () => {} }));
vi.mock("../lib/return-focus.ts", () => ({ useReturnFocus: () => () => {} }));
vi.mock("../components/BrowserScreen.tsx", () => ({ BrowserScreen: () => null }));
vi.mock("@/components/ui/dialog", () => {
	const through = ({ children }: { children?: unknown }) => children ?? null;
	return { Dialog: through, DialogContent: through, DialogTitle: through };
});

import { AllowHost } from "../app/Access.tsx";
import { setAgentState } from "../app/edits.ts";
import { BrowserDialog } from "../app/LiveBrowser.tsx";
import { SettingsProviders } from "../app/SettingsProviders.tsx";
import { BrowserWindow } from "./Browser.tsx";
import { ViewCard } from "./Cards.tsx";
import { ConnectionDetailsView } from "./ConnectionDetails.tsx";
import { GroupPanel, Routines } from "./Panel.tsx";
import { providerTitle } from "./provider-rows.ts";
import { ArchivedAgents, ModelProviders, PauseAll, Permissions, type ProviderRow, SignedIn } from "./Settings.tsx";

beforeEach(() => {
	// what the last test's effects left running stops with it
	for (const kept of hooks.slots) (kept as { stop?: () => void } | undefined)?.stop?.();
	hooks.slots = [];
	hooks.effects = false;
	toasts.said = [];
});

/** Words a daemon refuses with, and what the line then says. */
const REASON = "the store is busy, try again in a moment";
const said = (what: string) => `Couldn't ${what}. The store is busy, try again in a moment.`.replaceAll("'", "&#x27;");
const refusing = () => Promise.reject(new Refused(REASON, 409));
const settle = () => new Promise((settled) => setTimeout(settled, 0));

/** A component, rendered as the app would after each change of its state. */
function mount(element: () => ReactElement) {
	return () => {
		hooks.at = 0;
		hooks.made = [];
		const markup = renderToStaticMarkup(element());
		for (const effect of hooks.ran.splice(0)) effect();
		return markup;
	};
}

/** The props of the element the last render made that `which` picks. */
function propsOf(which: (props: Record<string, unknown>, type: unknown) => boolean): Record<string, unknown> {
	const found = hooks.made.find(({ type, props }) => which(props, type));
	if (found === undefined) throw new Error("no such element in the render");
	return found.props;
}
const labelled = (label: string) => (props: Record<string, unknown>) => props["aria-label"] === label;
/** The element whose own text, its children's strings, is `text`. */
const saying = (text: string) => (props: Record<string, unknown>) =>
	[props.children].flat(3).some((child) => child === text);
const confirming = (action: string, title: string) => (props: Record<string, unknown>) =>
	props.action === action && props.title === title && typeof props.onConfirm === "function";

/** The pressed control, as markup: its tag and attributes. */
const controlIn = (markup: string, label: RegExp) => {
	const tags = markup.match(/<(button|div)\b[^>]*>/g) ?? [];
	return tags.find((tag) => label.test(tag));
};

type Site = {
	/** The site, refusing or not. */
	render: (refuse: boolean) => ReactElement;
	/** Press it, from the last render's props; `draw` renders again, for a press that opens a confirm first. */
	press: (draw: () => string) => void;
	/** What the line says did not happen. */
	what: string;
	/** The pressed control's tag, among the markup's. */
	control: RegExp;
	/** Text before the line and after it: the line is in place, under what was pressed. */
	after?: string;
	before?: string;
};

/** Press `site` refused, then again with a daemon that takes it. */
async function refusedThenRetried(site: Site) {
	let refuse = true;
	const draw = mount(() => site.render(refuse));
	draw();
	site.press(draw);
	// under way: the control says so and takes no second press, but keeps the focus (aria-disabled, never disabled)
	const going = draw();
	const busy = controlIn(going, site.control);
	expect(busy).toContain('aria-busy="true"');
	expect(busy).toContain('aria-disabled="true"');
	expect(busy).not.toMatch(/\sdisabled=""/);
	await settle();
	const refused = draw();
	// the line, in place, in the daemon's words
	expect(refused).toContain(said(site.what));
	const line = /<p id="([^"]+)" role="alert"[^>]*>([^<]*)<\/p>/.exec(refused);
	expect(line?.[2]).toBe(said(site.what));
	if (site.after !== undefined) expect(refused.indexOf(site.after)).toBeLessThan(refused.indexOf(said(site.what)));
	if (site.before !== undefined) expect(refused.indexOf(said(site.what))).toBeLessThan(refused.indexOf(site.before));
	// the focus stays: the control is there, not disabled, and described by the line
	const control = controlIn(refused, site.control);
	expect(control).toBeDefined();
	expect(control).not.toMatch(/\s(aria-)?disabled=/);
	expect(control).toContain(`aria-describedby="${line?.[1]}"`);
	// pressed again, and taken: the line goes
	refuse = false;
	draw();
	site.press(draw);
	await settle();
	const taken = draw();
	expect(taken).not.toContain('role="alert"');
	expect(taken).not.toContain("Couldn&#x27;t");
	expect(toasts.said).toEqual([]);
}

/** A press of the element `which` picks, by the handler named `handler`, with `args`. */
const pressing =
	(which: (props: Record<string, unknown>, type: unknown) => boolean, handler: string, ...args: unknown[]) =>
	() =>
		(propsOf(which)[handler] as (...args: unknown[]) => unknown)(...args);

const answer = (refuse: boolean) => (refuse ? refusing() : Promise.resolve());

describe("pausing every routine", () => {
	it("from Settings is refused under its switch", async () => {
		await refusedThenRetried({
			render: (refuse) => createElement(PauseAll, { paused: false, onPause: () => answer(refuse) }),
			press: pressing((props) => typeof props.onCheckedChange === "function", "onCheckedChange", true),
			what: "pause all routines",
			control: /role="switch"/,
			after: "Pause all routines",
		});
	});

	it("from an agent's routines is refused under its switch", async () => {
		await refusedThenRetried({
			render: (refuse) =>
				createElement(Routines, {
					agent: "Mara",
					routines: [],
					watching: true,
					onAllPaused: () => answer(refuse),
				}),
			press: pressing((props) => typeof props.onCheckedChange === "function", "onCheckedChange", false),
			what: "pause all routines",
			control: /role="switch"/,
			after: "Watching on",
		});
	});
});

describe("signing out", () => {
	it("of a site in an agent's browser is refused under its row", async () => {
		const sites = [
			{ agent: { id: "mara", name: "Mara", face: defaultAvatarFace() }, site: "github.com", when: "May 2" },
			{ agent: { id: "octo", name: "Octo", face: defaultAvatarFace() }, site: "gitlab.com", when: "May 3" },
		];
		await refusedThenRetried({
			render: (refuse) => createElement(SignedIn, { sites, onSignOut: () => answer(refuse) }),
			press: pressing(confirming("Sign out", "Sign out of github.com?"), "onConfirm"),
			what: "sign out of github.com",
			control: /destructive/,
			after: "github.com",
			before: "gitlab.com",
		});
	});

	const providers = [
		{ id: "anthropic", name: "Anthropic", by: "key" as const, connected: true, signedIn: true },
		{ id: "openai", name: "OpenAI", by: "key" as const, connected: true },
	];
	it("of a provider is refused under its row", async () => {
		await refusedThenRetried({
			render: (refuse) =>
				createElement(ModelProviders, { current: "anthropic", providers, onSignOut: () => answer(refuse) }),
			press: pressing(confirming("Sign out", "Sign out of Anthropic?"), "onConfirm"),
			what: "sign out of Anthropic",
			control: /aria-label="More for Anthropic"/,
			after: "Anthropic",
			before: "OpenAI",
		});
	});

	it("of a provider's account that never connected is refused under its row", async () => {
		const failed = [
			...providers,
			{ id: "openai-2", provider: "openai", name: "OpenAI", label: "Work", by: "key" as const, connected: false },
		];
		await refusedThenRetried({
			render: (refuse) =>
				createElement(ModelProviders, { current: "anthropic", providers: failed, onSignOut: () => answer(refuse) }),
			press: pressing((props) => /^Remove /.test(String(props["aria-label"])), "onClick"),
			what: `remove ${providerTitle(failed[2] as ProviderRow, failed, true)}`,
			control: /aria-label="Remove [^"]+"/,
		});
	});

	it("of two providers at once runs both, and each row says its own refusal under itself", async () => {
		const going: { id: string; refuse: (why: string) => void }[] = [];
		const draw = mount(() =>
			createElement(ModelProviders, {
				current: "anthropic",
				providers,
				onSignOut: (id: string) =>
					new Promise<void>((_, refuse) => {
						going.push({ id, refuse: (why) => refuse(new Refused(why, 409)) });
					}),
			}),
		);
		draw();
		pressing(confirming("Sign out", "Sign out of Anthropic?"), "onConfirm")();
		const first = draw();
		// one going leaves the other row as it was: its Sign out offered, its menu taking a press
		expect(controlIn(first, /aria-label="More for OpenAI"/)).not.toMatch(/aria-(disabled|busy)=/);
		pressing(confirming("Sign out", "Sign out of OpenAI?"), "onConfirm")();
		draw();
		expect(going.map(({ id }) => id)).toEqual(["anthropic", "openai"]);
		for (const { props } of hooks.made.filter(({ props }) => saying("Sign out")(props) && "onSelect" in props))
			expect(props.disabled).toBeUndefined();
		going[0]?.refuse("the key is still in use by a routine");
		going[1]?.refuse("the store is busy");
		await settle();
		const refused = draw();
		const lines = [...refused.matchAll(/<p id="([^"]+)" role="alert"[^>]*>([^<]*)<\/p>/g)];
		expect(lines.map((line) => line[2])).toEqual([
			"Couldn&#x27;t sign out of Anthropic. The key is still in use by a routine.",
			"Couldn&#x27;t sign out of OpenAI. The store is busy.",
		]);
		// each line under its own row, and describing its own row's menu
		expect(refused.indexOf(">OpenAI<")).toBeGreaterThan(refused.indexOf(lines[0]?.[0] ?? "?"));
		expect(refused.indexOf(">OpenAI<")).toBeLessThan(refused.indexOf(lines[1]?.[0] ?? "?"));
		expect(controlIn(refused, /aria-label="More for Anthropic"/)).toContain(`aria-describedby="${lines[0]?.[1]}"`);
		expect(controlIn(refused, /aria-label="More for OpenAI"/)).toContain(`aria-describedby="${lines[1]?.[1]}"`);
		expect(toasts.said).toEqual([]);
	});

	it("of a connection's account is refused under its accounts", async () => {
		const account = (id: string, label: string) =>
			({ account: id, label, agents: [], scopes: [] }) as unknown as AccountView;
		const view = {
			name: "github",
			state: "connected",
			tools: [],
			draws: [],
			accounts: [account("a1", "@bandarra"), account("a2", "@acme")],
		} as unknown as ConnectionView;
		const details = (refuse: boolean) => ({
			view,
			service: "GitHub",
			mode: "details" as const,
			agents: [],
			agentsFor: [],
			onSignOut: () => answer(refuse),
		});
		await refusedThenRetried({
			render: (refuse) => createElement(ConnectionDetailsView, details(refuse)),
			// the row's menu asks first; the confirm signs out
			press: (draw) => {
				pressing((props) => saying("Sign out")(props) && typeof props.onSelect === "function", "onSelect")();
				draw();
				pressing((props) => typeof props.onConfirm === "function", "onConfirm")();
			},
			what: "sign out of @bandarra",
			control: /aria-label="More for @bandarra"/,
			after: "@acme",
		});
	});
});

describe("a group's panel", () => {
	const members = [
		{ id: "mara", name: "Mara", face: defaultAvatarFace() },
		{ id: "octo", name: "Octo", face: defaultAvatarFace() },
	] as never;
	const others = [{ id: "atlas", name: "Atlas", face: defaultAvatarFace() }] as never;

	it("says a refused archive under Archive the group", async () => {
		await refusedThenRetried({
			render: (refuse) => createElement(GroupPanel, { name: "Trip", members, others, onArchive: () => answer(refuse) }),
			press: pressing(confirming("Archive", "Archive Trip?"), "onConfirm"),
			what: "archive Trip",
			control: /destructive/,
			after: "Archive the group",
		});
	});

	it("says a refused removal under its members", async () => {
		await refusedThenRetried({
			render: (refuse) => createElement(GroupPanel, { name: "Trip", members, others, onRemove: () => answer(refuse) }),
			press: pressing(confirming("Remove", "Remove Mara?"), "onConfirm"),
			what: "remove Mara",
			control: /destructive/,
			after: "Octo",
			before: "Add to the group",
		});
	});

	it("says a refused addition under who may join", async () => {
		await refusedThenRetried({
			render: (refuse) => createElement(GroupPanel, { name: "Trip", members, others, onAdd: () => answer(refuse) }),
			press: pressing(
				(props, type) => type === "button" && typeof props.onClick === "function" && "aria-busy" in props,
				"onClick",
			),
			what: "add Atlas",
			control: /text-left hover:bg-paper-3/,
			after: "Atlas",
		});
	});

	it("keeps the name form open on a refused rename, and says why under it", async () => {
		let refuse = true;
		const draw = mount(() =>
			createElement(GroupPanel, { name: "Trip", members, others, onRename: () => answer(refuse) }),
		);
		draw();
		(propsOf(labelled("Trip: rename")).onClick as () => void)();
		draw();
		const submit = () =>
			(propsOf((_, type) => type === "form").onSubmit as (event: unknown) => void)({
				preventDefault: () => {},
				currentTarget: {},
			});
		vi.stubGlobal(
			"FormData",
			class {
				get = () => "Road trip";
			},
		);
		submit();
		await settle();
		const refused = draw();
		expect(refused).toContain(said("rename Trip"));
		expect(refused).toContain('aria-label="The group&#x27;s name"');
		expect(controlIn(refused, /type="submit"/)).not.toMatch(/\s(aria-)?disabled=/);
		refuse = false;
		submit();
		await settle();
		const taken = draw();
		expect(taken).not.toContain('role="alert"');
		expect(taken).not.toContain('aria-label="The group&#x27;s name"');
		expect(toasts.said).toEqual([]);
		vi.unstubAllGlobals();
	});
});

describe("revoking a permission", () => {
	it("is refused under its row", async () => {
		const permissions = [
			{ id: "p1", what: "send email as you", scope: "Any address" },
			{ id: "p2", what: "post to Slack", scope: "#general" },
		];
		await refusedThenRetried({
			render: (refuse) => createElement(Permissions, { agent: "Mara", permissions, onRevoke: () => answer(refuse) }),
			press: pressing(
				(props) => typeof props.onConfirm === "function" && String(props.body).includes("send email"),
				"onConfirm",
			),
			what: "take back “send email as you” from Mara",
			control: /destructive/,
			after: "Any address",
			before: "post to Slack",
		});
	});
});

describe("revoking a host", () => {
	it("is refused under its row, in banda's words", async () => {
		const hosts = [
			{ id: "h1", host: "relay.example.com" },
			{ id: "h2", host: "api.example.com" },
		];
		await refusedThenRetried({
			render: (refuse) => {
				daemon.revoke = () => answer(refuse);
				return createElement(AllowHost, { agent: { id: "mara", name: "Mara" }, hosts });
			},
			press: pressing(
				(props) => typeof props.onConfirm === "function" && String(props.body).includes("relay.example.com"),
				"onConfirm",
			),
			what: "take back Mara's permission to send to relay.example.com",
			control: /destructive/,
			after: "relay.example.com",
			before: "api.example.com",
		});
	});
});

describe("the agent's browser", () => {
	it("says a refused take-over on the chat's card, which opens nothing", async () => {
		await refusedThenRetried({
			render: (refuse) =>
				createElement(ViewCard, { host: "github.com", title: "Pull requests", onTakeOver: () => answer(refuse) }),
			press: pressing(saying("Take over"), "onClick"),
			what: "take over",
			control: /aria-busy|aria-describedby|ml-auto/,
		});
	});

	it("says a refused take-over under its bar", async () => {
		await refusedThenRetried({
			render: (refuse) =>
				createElement(BrowserWindow, {
					agent: "Mara",
					host: "github.com",
					title: "Pull requests",
					onTakeOver: () => answer(refuse),
				}),
			press: pressing(saying("Take over"), "onClick"),
			what: "take over",
			control: /ml-1/,
		});
	});

	it("says a refused stop under its bar", async () => {
		await refusedThenRetried({
			render: (refuse) =>
				createElement(BrowserWindow, {
					agent: "Mara",
					host: "github.com",
					title: "Pull requests",
					onStop: () => answer(refuse),
				}),
			press: pressing(saying("Stop"), "onClick"),
			what: "stop Mara's run",
			control: /destructive/,
		});
	});
});

describe("the enlarged browser not given back", () => {
	for (const [how, handler] of [
		["giving it back", "onGiveBack"],
		["closing", "onClose"],
	] as const) {
		it(`says so ${how}, with the daemon's words`, async () => {
			daemon.hold = () => refusing();
			hooks.effects = true;
			const draw = mount(() =>
				createElement(BrowserDialog, { who: () => ({ name: "Mara", face: defaultAvatarFace() }) }),
			);
			draw();
			draw();
			pressing((_props, type) => type === BrowserWindow, handler)();
			await settle();
			expect(draw()).toContain("Mara hasn&#x27;t taken the page back. The store is busy, try again in a moment.");
		});
	}
});

describe("an archived agent whose file is not in effect", () => {
	it("says so in banda's words when restored", async () => {
		const archived = [{ id: "mara", name: "Mara", face: defaultAvatarFace(), when: "yesterday" }];
		const draw = mount(() =>
			createElement(ArchivedAgents, {
				archived,
				// as the app restores one: its agents, here none with Mara's file
				onRestore: (who: { id?: string }) => setAgentState(who.id ?? "", "active", []),
			} as never),
		);
		draw();
		pressing(saying("Restore"), "onClick")();
		await settle();
		const shown = draw();
		expect(shown).toContain("This agent&#x27;s file is not in effect yet.");
		expect(shown).not.toContain("didn&#x27;t answer");
	});
});

describe("a provider signed in to", () => {
	it("says under the providers that the band couldn't think with it, in banda's words", async () => {
		hooks.effects = true;
		// the sign-in's tab, as the browser opens it from the press
		vi.stubGlobal("window", { open: () => ({ location: { replace: () => {} }, close: () => {} }) });
		let connected = false;
		daemon.api = async (path, init) => {
			const method = init?.method ?? "GET";
			if (path === "/providers")
				return [
					{
						id: "codex",
						name: "OpenAI Codex",
						apiKey: false,
						oauth: true,
						models: 3,
						presets: true,
						accounts: [
							{
								id: "codex",
								label: "OpenAI Codex",
								connected,
								connecting: false,
								...(connected ? { signedIn: true } : { error: "the sign-in was closed" }),
							},
						],
					},
				];
			// the sign-in starts, and is finished in its tab by the time the providers are read again
			if (path === "/providers/codex" && method === "POST") {
				connected = true;
				return { url: "https://sign-in.example/" };
			}
			// signed in, the band would think with it: the daemon refuses
			if (path === "/tiers" && method === "PUT") throw new Refused(REASON, 409);
			return {};
		};
		const draw = mount(() => createElement(SettingsProviders, { current: "anthropic" }));
		draw();
		await settle();
		draw();
		(propsOf(labelled("Connect OpenAI Codex")).onClick as () => void)();
		await settle();
		const refused = draw();
		expect(refused).toContain(said("think with OpenAI Codex"));
		expect(refused).toContain("Signed in");
		expect(toasts.said).toEqual([]);
		vi.unstubAllGlobals();
	});
});
