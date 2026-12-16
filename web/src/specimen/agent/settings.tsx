/** Settings: the page, each of its tabs, and the provider accounts the band thinks with. */
import { useContext, useState } from "react";
import type { AccountView, ConnectionView } from "../../../../src/server/api.ts";
import { type AddProviderActions, AddProviderSteps } from "../../chat/AddProvider.tsx";
import { Band } from "../../chat/Band.tsx";
import { BrowserWindow } from "../../chat/Browser.tsx";
import { ConnectionDetailsView } from "../../chat/ConnectionDetails.tsx";
import { CustomProviders } from "../../chat/CustomProviders.tsx";
import { GroupPanel } from "../../chat/Panel.tsx";
import { ServerSetup } from "../../chat/ServerSetup.tsx";
import {
	AppSettings,
	Block,
	Builds,
	ModelProviders,
	PauseAll,
	PermissionRow,
	Permissions,
	type ProviderRow,
	Rows,
	SettingsPage,
	SignedIn,
} from "../../chat/Settings.tsx";
import { UsagePanel } from "../../chat/Usage.tsx";
import { WebSearchSetting } from "../../chat/WebSearchSetting.tsx";
import type { Tier, TiersView } from "../../lib/api.ts";
import { Refused } from "../../lib/refusals.ts";
import {
	ADD_PROVIDERS,
	ATLAS,
	CUSTOM_PROVIDERS,
	EXPIRED_PROVIDERS,
	MARA,
	PAGE,
	ROWS,
	SANCHO,
	SERVER_LISTING,
	SETTINGS,
	SETTINGS_PROVIDERS,
	TOGETHER_CATALOG,
} from "../fixtures.ts";
import { Section, StageContext } from "../stage.tsx";

/** The dialog's daemon, as fixtures: nothing leaves the page. */
const FIXTURE_ACTIONS: AddProviderActions = {
	catalog: async () => TOGETHER_CATALOG,
	refresh: async () => TOGETHER_CATALOG,
	connect: async () => ({}),
	check: async () => "answered",
	providers: async () => ADD_PROVIDERS,
	answer: async () => undefined,
	cancel: async () => undefined,
	start: async () => undefined,
	list: async () => SERVER_LISTING,
	saveServer: async () => "custom-ollama",
	use: async () => undefined,
};

const example = {
	input: 120_000,
	output: 8_240,
	cacheRead: 640_000,
	cacheWrite: 40_000,
	estimatedUsd: 8.43,
	cacheReadRate: 0.8,
};
const usage = (
	<UsagePanel
		agent={(id) => {
			const one = id === "atlas" ? ATLAS : SANCHO;
			return { name: one.name, face: one.face };
		}}
		report={{
			total: example,
			byAgent: [
				{
					...example,
					id: "sancho",
					input: 90_000,
					output: 7_000,
					cacheRead: 600_000,
					cacheWrite: 10_000,
					estimatedUsd: 6.2,
					cacheReadRate: 6 / 7,
				},
				{
					...example,
					id: "atlas",
					input: 30_000,
					output: 1_240,
					cacheRead: 40_000,
					cacheWrite: 30_000,
					estimatedUsd: 2.23,
					cacheReadRate: 0.4,
				},
			],
			byProvider: [{ ...example, id: "anthropic" }],
			byModel: [{ ...example, id: "anthropic/claude-sonnet-5-5" }],
			system: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimatedUsd: 0, cacheReadRate: null },
			connections: [
				{
					connection: "x",
					account: "studio",
					tool: "search_posts",
					chat: 4,
					approved: 0,
					card: 0,
					watch: 96,
					"sign-in": 0,
					total: 100,
				},
				{
					connection: "github",
					account: "ana",
					tool: "get_issue",
					chat: 6,
					approved: 0,
					card: 9,
					watch: 24,
					"sign-in": 0,
					total: 39,
				},
				{
					connection: "x",
					account: "studio",
					tool: "create_post",
					chat: 0,
					approved: 3,
					card: 0,
					watch: 0,
					"sign-in": 0,
					total: 3,
				},
				{
					connection: "x",
					account: "",
					tool: "get_me",
					chat: 0,
					approved: 0,
					card: 0,
					watch: 0,
					"sign-in": 2,
					total: 2,
				},
			],
		}}
		connectionName={(name) => ({ x: "X", github: "GitHub" })[name]}
		// GitHub's ana was signed out since: her calls stay, under her key
		accountName={(connection, account) => (connection === "x" && account === "studio" ? "Studio" : undefined)}
	/>
);

const defaultModels: TiersView["models"] = {
	quick: { id: "claude-haiku-5-5", name: SETTINGS.models.quick },
	balanced: { id: "claude-sonnet-5-5", name: SETTINGS.models.balanced },
	deep: { id: "claude-opus-5-5", name: SETTINGS.models.deep },
};
const catalog = Object.values(defaultModels);

function SettingsExample({
	tab,
	expired = false,
}: {
	tab?: "model" | "usage" | "connections" | "agents";
	/** Opened by a sign-in that expired: on Model, its tab dotted, the expired accounts in it. */
	expired?: boolean;
}) {
	const [models, setModels] = useState(defaultModels);
	const onChange = (tier: Tier, id: string | null) => {
		const selected = catalog.find((one) => one.id === id);
		setModels((prior) => ({
			...prior,
			[tier]:
				selected === undefined || selected.id === defaultModels[tier].id
					? defaultModels[tier]
					: { ...selected, own: true },
		}));
	};
	return (
		<AppSettings
			{...(tab === undefined ? {} : { tab })}
			{...(expired ? { tab: "model", waiting: "model" } : {})}
			data={{ ...SETTINGS, archived: [{ ...ATLAS, when: "2 Oct" }] }}
			tierModels={{ models, catalog, onChange }}
			usage={usage}
			providers={<ModelProviders current="anthropic" providers={expired ? EXPIRED_PROVIDERS : SETTINGS_PROVIDERS} />}
		/>
	);
}

const DUCK = { id: "duckduckgo", name: "DuckDuckGo" };
const BRAVE = { id: "brave", name: "Brave Search" };

/** A provider connected: choosing changes who sees the searches, as the daemon's answer would. */
function WebSearchExample() {
	const [provider, setProvider] = useState("brave");
	return (
		<WebSearchSetting
			search={{ provider, options: [DUCK, BRAVE] }}
			onChoose={async (next) => setProvider(next)}
			onConnect={() => undefined}
		/>
	);
}

/** A daemon that takes a moment, then refuses in its own words, as a store busy with another change would. */
const refuse = () =>
	new Promise<never>((_, refused) =>
		setTimeout(() => refused(new Refused("another change is being saved; try again in a moment", 409)), 4_000),
	);

/** Two accounts signed in, and one added whose key was refused, to remove. */
const REFUSED_PROVIDERS: readonly ProviderRow[] = [
	{ id: "anthropic", name: "Anthropic", by: "key", connected: true, signedIn: true },
	{ id: "openai", name: "OpenAI", by: "key", connected: true },
	{
		id: "openai@work",
		name: "OpenAI",
		provider: "openai",
		label: "Work",
		by: "key",
		connected: false,
		error: "the key was refused",
	},
];

const account = (id: string): AccountView => ({
	account: id,
	id,
	label: `@${id}`,
	at: Date.UTC(2026, 10, 13),
	agents: [],
	scopes: [],
});

/**
 * A connection's account whose sign-out is refused because another tab was signing out of it: that one lands a
 * moment later, the row goes, and the focus goes to the list of those left.
 */
function RefusedDetails() {
	const [accounts, setAccounts] = useState([account("bandarra"), account("acme")]);
	const view: ConnectionView = { name: "github", state: "connected", tools: [], groups: [], draws: [], accounts };
	return (
		<ConnectionDetailsView
			view={view}
			service="GitHub"
			mode="details"
			agents={[MARA]}
			agentsFor={[]}
			onSignOut={(leaving) =>
				refuse().finally(() =>
					setTimeout(() => setAccounts((old) => old.filter((each) => each.account !== leaving.account)), 1_000),
				)
			}
		/>
	);
}

export function SettingsSections() {
	const { width } = useContext(StageContext);
	const phone = width === "phone";
	return (
		<>
			<Section id="settings" note="General, Model, Usage, Connections and Agents, as in the app." bleed>
				{phone ? null : <Band rows={ROWS} />}
				<SettingsPage title="Settings" phone={phone}>
					<SettingsExample />
				</SettingsPage>
			</Section>
			<Section
				id="settings-tabs"
				note="Model, Usage, Connections and Agents, as each opens; and Settings opened by a sign-in that expired, on Model with its dot."
			>
				{(["model", "usage", "connections", "agents"] as const).map((tab) => (
					<div key={tab} className="h-[30rem] overflow-hidden rounded-tile border border-line-soft">
						<SettingsPage title="Settings" phone={phone}>
							<SettingsExample tab={tab} />
						</SettingsPage>
					</div>
				))}
				<div className="h-[30rem] overflow-hidden rounded-tile border border-line-soft">
					<SettingsPage title="Settings" phone={phone}>
						<SettingsExample expired />
					</SettingsPage>
				</div>
			</Section>
			<Section
				id="settings-web-search"
				note="Where the band searches the web, in each state: DuckDuckGo with a provider still to connect; a provider connected and chosen; one chosen that lost its key, back with DuckDuckGo; one chosen whose key it rejected, still chosen, with a new key and DuckDuckGo to turn to; one chosen whose key banda could not read, still chosen; and settings banda could not read, no engine shown as chosen."
			>
				<div className="flex max-w-2xl flex-col gap-8">
					<WebSearchSetting
						search={{ provider: "duckduckgo", options: [DUCK], connect: [BRAVE] }}
						onChoose={async () => undefined}
						onConnect={() => undefined}
					/>
					<WebSearchExample />
					<WebSearchSetting
						search={{ provider: "duckduckgo", options: [DUCK], connect: [BRAVE], lapsed: "Brave Search" }}
						onChoose={async () => undefined}
						onConnect={() => undefined}
					/>
					<WebSearchSetting
						search={{ provider: "brave", options: [DUCK, BRAVE], keyRefused: "Brave Search" }}
						onChoose={async () => undefined}
						onConnect={() => undefined}
						onKey={() => undefined}
					/>
					<WebSearchSetting
						search={{ provider: "brave", options: [DUCK, BRAVE], keyUnreadable: "Brave Search" }}
						onChoose={async () => undefined}
					/>
					<WebSearchSetting
						search={{ provider: "", options: [DUCK, BRAVE], settingUnreadable: true }}
						onChoose={async () => undefined}
					/>
				</div>
			</Section>
			<Section id="settings-usage" note="Usage in full: model spend, and the calls made to each connection's server.">
				<div className="max-w-2xl">{usage}</div>
			</Section>
			<Section
				id="settings-about"
				note="The builds in use, at the foot of General: one banda on the computer named, and one too old to say."
			>
				<div className="flex max-w-2xl flex-col gap-6">
					<Builds builds={{ app: "0.2.0 (4f2a9c1)", daemon: "0.2.0" }} />
					<Builds builds={{ app: "0.2.0 (4f2a9c1)", daemon: undefined }} />
				</div>
			</Section>
			<Section
				id="settings-providers"
				note="Every provider account the band may think with, in each state; adding, renaming and signing out."
			>
				<SettingsPage title="Settings" phone={phone}>
					<ModelProviders current="anthropic" providers={SETTINGS_PROVIDERS} open="mistral" />
				</SettingsPage>
				<SettingsPage title="Settings, adding an account" phone={phone}>
					<ModelProviders current="anthropic" providers={SETTINGS_PROVIDERS} adding="anthropic" />
				</SettingsPage>
				<SettingsPage title="Settings, renaming an account" phone={phone}>
					<ModelProviders
						current="anthropic"
						providers={SETTINGS_PROVIDERS}
						onRename={() => {}}
						renaming="anthropic@work"
					/>
				</SettingsPage>
				<SettingsPage title="Settings, adding a keyed account" phone={phone}>
					<ModelProviders
						current="anthropic"
						providers={[{ id: "mistral", name: "Mistral", by: "key", connected: true }]}
						adding="mistral"
					/>
				</SettingsPage>
				<SettingsPage title="Settings, a key being checked as it is saved" phone={phone}>
					<ModelProviders
						current="anthropic"
						providers={[{ id: "mistral", name: "Mistral", by: "key", connected: false }]}
						open="mistral"
						waiting="mistral"
						checking="mistral"
					/>
				</SettingsPage>
				<SettingsPage title="Settings, a key its provider refused: not saved" phone={phone}>
					<ModelProviders
						current="anthropic"
						providers={[{ id: "mistral", name: "Mistral", by: "key", connected: false }]}
						open="mistral"
						error="Mistral refused this key. Copy it whole, or make a new one."
					/>
				</SettingsPage>
				{(["answered", "declined", "unreachable"] as const).map((check) => (
					<SettingsPage key={check} title={`Settings, a key saved: its check ${check}`} phone={phone}>
						<ModelProviders
							current="anthropic"
							providers={[{ id: "mistral", name: "Mistral", by: "key", connected: true }]}
							checked={{ id: "mistral", check }}
							onCheck={() => {}}
						/>
					</SettingsPage>
				))}
				<SettingsPage title="Settings, on a device" phone={phone}>
					<ModelProviders current="anthropic" providers={SETTINGS_PROVIDERS} here={false} />
				</SettingsPage>
				<SettingsPage title="Settings, a sign-in that expired: the one in use, and another" phone={phone}>
					<ModelProviders current="anthropic" providers={EXPIRED_PROVIDERS} />
				</SettingsPage>
				<SettingsPage title="Settings, a sign-in that expired, on a device" phone={phone}>
					<ModelProviders current="anthropic" providers={EXPIRED_PROVIDERS} here={false} />
				</SettingsPage>
			</Section>
			<Section
				id="settings-refused"
				note="Press any of them: the daemon refuses, and the line under what was pressed says what didn't happen and its words for why; the focus stays on the control, and the next press clears it. Pause all, sign out of a site, of a provider and of a connection's account (refused while another tab signs out of it, whose sign-out then lands), revoke a permission and a host, archive a group, and stop the browser."
			>
				<div className="flex max-w-2xl flex-col gap-6">
					<PauseAll paused={false} onPause={refuse} />
					<SignedIn sites={SETTINGS.signedIn ?? []} onSignOut={refuse} />
					<Permissions
						agent="Mara"
						permissions={[{ id: "p1", what: "Send email as you", scope: "To anyone in your contacts" }]}
						onRevoke={refuse}
					/>
					<Block title="Hosts">
						<Rows>
							<PermissionRow
								title="relay.example.com"
								detail="Always"
								body="Mara will ask you again before sending to relay.example.com."
								what="take back Mara's permission to send to relay.example.com"
								onRevoke={refuse}
							/>
						</Rows>
					</Block>
					<ModelProviders current="anthropic" providers={REFUSED_PROVIDERS} onSignOut={refuse} />
					<RefusedDetails />
					<div className="max-w-sm rounded-tile border border-line-soft p-3">
						<GroupPanel name="Trip" members={[SANCHO, ATLAS]} others={[]} onArchive={refuse} />
					</div>
					<BrowserWindow agent="Mara" host="flights.example" title="Lisbon, Fri 14 Nov" shot={PAGE} onStop={refuse} />
				</div>
			</Section>
			<Section
				id="settings-custom-providers"
				note="Add a provider: every provider pi-ai supports and servers of the owner's; a cloud's own form; a catalog to start from; a server's listed models, kept apart from the one it starts on; saved, then Use. The owner's servers, each with where it sends things."
			>
				<SettingsPage title="Add a provider" phone={phone}>
					<AddProviderSteps providers={ADD_PROVIDERS} actions={FIXTURE_ACTIONS} onDone={() => {}} />
				</SettingsPage>
				<SettingsPage title="A cloud's own form" phone={phone}>
					<AddProviderSteps
						providers={ADD_PROVIDERS}
						actions={FIXTURE_ACTIONS}
						step={{ kind: "builtin", id: "cloudflare-ai-gateway" }}
						onDone={() => {}}
					/>
				</SettingsPage>
				<SettingsPage title="Starting a provider without a preset" phone={phone}>
					<AddProviderSteps
						providers={ADD_PROVIDERS}
						actions={FIXTURE_ACTIONS}
						step={{ kind: "builtin", id: "together" }}
						onDone={() => {}}
					/>
				</SettingsPage>
				{(["answered", "declined", "unreachable"] as const).map((checked) => (
					<SettingsPage key={checked} title={`A key saved: its check ${checked}`} phone={phone}>
						<AddProviderSteps
							providers={ADD_PROVIDERS}
							actions={FIXTURE_ACTIONS}
							step={{ kind: "builtin", id: "together", checked }}
							onDone={() => {}}
						/>
					</SettingsPage>
				))}
				<SettingsPage title="A key saved, its models not read" phone={phone}>
					<AddProviderSteps
						providers={ADD_PROVIDERS}
						actions={{ ...FIXTURE_ACTIONS, catalog: refuse }}
						step={{ kind: "builtin", id: "together", checked: "answered" }}
						onDone={() => {}}
					/>
				</SettingsPage>
				<SettingsPage title="A server's models, found" phone={phone}>
					<ServerSetup kind="ollama" listing={SERVER_LISTING} list={FIXTURE_ACTIONS.list} />
				</SettingsPage>
				<SettingsPage title="Saved, not used" phone={phone}>
					<AddProviderSteps
						providers={ADD_PROVIDERS}
						actions={FIXTURE_ACTIONS}
						step={{
							kind: "saved",
							id: "together",
							name: "Together",
							what: "Connected. It thinks with Qwen3 235B for Quick, Balanced and Deep; you can change each later.",
						}}
						onDone={() => {}}
					/>
				</SettingsPage>
				<SettingsPage title="Your own servers" phone={phone}>
					<CustomProviders view={{ providers: CUSTOM_PROVIDERS }} current="custom-ollama" />
				</SettingsPage>
				<SettingsPage title="Your own servers, on a phone" phone={phone}>
					<CustomProviders view={{ providers: CUSTOM_PROVIDERS }} current="anthropic" here={false} />
				</SettingsPage>
			</Section>
		</>
	);
}
