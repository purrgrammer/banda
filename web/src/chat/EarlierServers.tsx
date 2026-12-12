/**
 * The servers an earlier version had that this one did not carry over (`earlierServers`): one row each in Connections,
 * until a server of its name is added or the owner forgets it. One with an address is added again from the add-server
 * form, filled in, sending nothing until the owner confirms it; one at an address the add form refuses says so in its
 * words, and the agent's own server, run by a command it wrote, is only forgotten. A row names the host its address
 * reaches, as a server's is shown, never the address as written. Forget takes its file, its accounts and their credentials, and says in place when it was refused.
 */
import { Button } from "@/components/ui/button";
import type { EarlierServer } from "../../../src/core/connections.ts";
import { ActProblem, answering, Going, useAct } from "./Act.tsx";
import { Confirm } from "./Confirm.tsx";
import { Block, Rows } from "./Settings.tsx";

export function EarlierServers({
	servers,
	onAgain,
	onForget,
}: {
	servers: readonly EarlierServer[];
	/** Open the add-server form filled in with it: nothing goes to the daemon from here. */
	onAgain: (server: EarlierServer) => void;
	onForget: (server: EarlierServer) => Promise<unknown>;
}) {
	if (servers.length === 0) return null;
	return (
		<Block title="From an earlier version">
			<Rows>
				{servers.map((server) => (
					<EarlierRow key={server.name} server={server} onAgain={onAgain} onForget={onForget} />
				))}
			</Rows>
		</Block>
	);
}

function EarlierRow({
	server,
	onAgain,
	onForget,
}: {
	server: EarlierServer;
	onAgain: (server: EarlierServer) => void;
	onForget: (server: EarlierServer) => Promise<unknown>;
}) {
	const act = useAct();
	const title = server.service ?? server.name;
	const forget = `forget ${title}`;
	return (
		<div className="flex flex-col gap-2 px-3.5 py-3" data-earlier={server.name}>
			<span className="text-ui font-semibold text-ink break-words">{title}</span>
			<p className="text-ui text-ink-2">
				<strong className="font-semibold text-ink">Not carried over.</strong>{" "}
				{server.where === undefined && server.refused === undefined ? (
					"Your agent’s own server from an earlier version. banda no longer runs a server an agent wrote."
				) : (
					<>
						An earlier version had this server
						{server.where === undefined ? null : (
							<>
								{" "}
								at <span className="text-ink [overflow-wrap:anywhere]">{server.where}</span>
							</>
						)}
						. {server.url === undefined ? server.refused : "It is off now: add it again to use it, or forget it."}
					</>
				)}
			</p>
			<div className="flex flex-wrap gap-2">
				{server.url === undefined ? null : (
					<Button size="sm" variant="outline" onClick={() => onAgain(server)} {...answering(act, "again")}>
						Add again
					</Button>
				)}
				<Confirm
					title={`Forget ${title}?`}
					body={
						server.where === undefined
							? "Its file goes, with any account and credentials banda kept for it."
							: "Its file goes, with its accounts and their credentials. To use it later, add it as a new server."
					}
					action="Forget"
					keep="Keep it"
					onConfirm={() => act.run(forget, () => onForget(server))}
				>
					<Button size="sm" variant="outline" {...answering(act, forget)}>
						<Going act={act} what={forget} />
						Forget
					</Button>
				</Confirm>
			</div>
			<ActProblem act={act} />
		</div>
	);
}

/**
 * Why a link to add server `name` again opens no filled-in form, said above the form it opens instead: in the row's
 * own words while it is listed (one only to forget), else that it is no longer listed (forgotten, or added since).
 * Nothing when it can be added again.
 */
export function AgainRefused({ servers, name }: { servers: readonly EarlierServer[]; name: string }) {
	const row = servers.find((each) => each.name === name);
	if (row?.url !== undefined) return null;
	return (
		<p role="status" className="mb-6 text-ui text-ink-2">
			{row === undefined
				? "That earlier server is no longer listed."
				: (row.refused ?? "banda no longer runs a server an agent wrote.")}
		</p>
	);
}

/**
 * Whether a setup met its connection untouched, as one just added is: with no account and on for no agent. Latched
 * at the first sight of it (`before` is what was latched, undefined until then), so the sign-in the setup itself
 * makes does not change the answer.
 */
export const metUntouched = (
	before: boolean | undefined,
	view: { readonly accounts?: readonly unknown[]; readonly agents?: readonly unknown[] } | undefined,
): boolean | undefined =>
	before ?? (view === undefined ? undefined : (view.accounts?.length ?? 0) === 0 && (view.agents?.length ?? 0) === 0);

/**
 * The agents an earlier version's sign-in was on for, as a review may start with them chosen: `row`'s, of the server
 * this setup added again, else those its link names (`route`, which names them only for a connection it says was
 * added again). Only for a connection the setup met `untouched` (no
 * account, on for no agent: one just added), and only agents the page shows (`shown`): a link is anyone's to write,
 * so on a connection in use it chooses nothing, and it never chooses an agent the owner cannot see.
 */
export const earlierChoice = (
	untouched: boolean,
	shown: readonly string[],
	row?: readonly string[],
	route?: readonly string[],
): string[] => (untouched ? (row ?? route ?? []).filter((id) => shown.includes(id)) : []);

/**
 * The agents the review starts with chosen: those the account is on for, the agent the setup was opened from, and the
 * agents an earlier version's sign-in was on for when it is added again, until the owner says otherwise.
 */
export const chosenAtFirst = (
	active: readonly string[],
	agent: string | undefined,
	earlier: readonly string[] = [],
): string[] => [...new Set([...active, ...(agent === undefined ? [] : [agent]), ...earlier])];
