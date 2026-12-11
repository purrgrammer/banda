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
 * The agents the review starts with chosen: those the account is on for, the agent the setup was opened from, and the
 * agents an earlier version's sign-in was on for when it is added again, until the owner says otherwise.
 */
export const chosenAtFirst = (
	active: readonly string[],
	agent: string | undefined,
	earlier: Pick<EarlierServer, "agents"> | undefined,
): string[] => [...new Set([...active, ...(agent === undefined ? [] : [agent]), ...(earlier?.agents ?? [])])];
