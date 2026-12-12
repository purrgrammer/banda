/**
 * The local notifications (DESIGN.md "The app"): on the desktop, when an agent starts waiting on the owner while banda
 * is not in front, the device says so; a routine's message only badges; and a provider whose sign-in the daemon calls
 * expired is said once for that outage, on each device. Needs no vendor: the browser's own notifications, allowed per device, and the
 * owner's choice kept on this device.
 */
import { useEffect, useRef, useState } from "react";
import { MODEL_REMEDY } from "../../../src/core/model-words.ts";
import type { ChatRow } from "../../../src/server/api.ts";
import type { BandRow } from "./band.ts";

const KEY = "banda.notify";

export type NotifyState = "on" | "off" | "blocked";

function stateNow(): NotifyState | undefined {
	if (typeof Notification === "undefined") return undefined;
	if (Notification.permission === "denied") return "blocked";
	let wanted: string | null = null;
	try {
		wanted = localStorage.getItem(KEY);
	} catch {}
	return Notification.permission === "granted" && wanted !== "off" ? "on" : "off";
}

/** Whether this device notifies, and a way to turn it on (asking the browser) or off. */
export function useNotify(): [NotifyState | undefined, (on: boolean) => void] {
	const [state, setState] = useState(stateNow);
	const set = (on: boolean) => {
		try {
			localStorage.setItem(KEY, on ? "on" : "off");
		} catch {}
		if (on && Notification.permission === "default")
			void Notification.requestPermission().then(() => setState(stateNow()));
		else setState(stateNow());
	};
	return [state, set];
}

/** Notify for each ask that opened since the band was last seen, while the page is hidden or not focused. */
export function useAskNotifications(rows: readonly BandRow[], on: boolean, open: (row: BandRow) => void) {
	const seen = useRef<Map<string, string> | undefined>(undefined);
	useEffect(() => {
		const asks = new Map(rows.flatMap((row) => (row.ask === undefined ? [] : [[row.id, row.ask] as const])));
		const before = seen.current;
		seen.current = asks;
		// the first look only learns what is open already
		if (before === undefined || !on || (document.visibilityState === "visible" && document.hasFocus())) return;
		for (const [id, ask] of asks) {
			if (before.get(id) === ask) continue;
			const row = rows.find((each) => each.id === id);
			if (row === undefined) continue;
			// a harness's ask carries its own body (harness, kind and project), never the command or the path
			const notice = new Notification(`${row.name} is waiting on you`, { body: row.notice ?? ask, tag: id });
			notice.onclick = () => {
				window.focus();
				open(row);
				notice.close();
			};
		}
	}, [rows, on, open]);
}

/** The sign-in outages this device already said, newest last: a reload, or the desktop app relaunching, says none again. */
const SAID = "banda.sign-ins-said";
/** How many it keeps: an outage is told by when it began, so one that ended never comes back. */
const SAID_MAX = 8;
/** Where they are kept while the page has no storage, so one is still said once. */
let kept: readonly string[] = [];

function saidOutages(): readonly string[] {
	try {
		const raw = localStorage.getItem(SAID);
		const parsed: unknown = raw === null ? [] : JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string") : [];
	} catch {
		return kept;
	}
}

function keepSaid(said: readonly string[]) {
	kept = said;
	try {
		localStorage.setItem(SAID, JSON.stringify(said));
	} catch {}
}

/** Notify for each sign-in outage this device has not said yet (`noticeSignIns`), as the rows change. */
export function useSignInNotifications(rows: readonly Pick<ChatRow, "waits">[], on: boolean, open: () => void) {
	useEffect(() => {
		noticeSignIns(rows, on, open);
	}, [rows, on, open]);
}

/**
 * Notify once for each outage of a provider's sign-in the daemon calls expired (a chat that thinks with it says so,
 * `ChatRow.waits`), however many chats think with it: an outage is its provider and since when it failed, so another
 * outage of the same provider is said again, and one this device said is not, after a reload too. The daemon calls it
 * expired only once its checks kept failing a quarter of an hour, so a blip says nothing. Said, not notified, while
 * banda is in front: the chat's foot says it then.
 */
export function noticeSignIns(rows: readonly Pick<ChatRow, "waits">[], on: boolean, open: () => void): void {
	const outages = new Map(
		rows.flatMap(({ waits }) =>
			waits?.outage === undefined ? [] : [[`${waits.outage.provider}@${waits.outage.since}`, waits.provider] as const],
		),
	);
	if (outages.size === 0) return;
	const said = saidOutages();
	const fresh = [...outages].filter(([key]) => !said.includes(key));
	if (fresh.length === 0) return;
	keepSaid([...said, ...fresh.map(([key]) => key)].slice(-SAID_MAX));
	if (!on || (document.visibilityState === "visible" && document.hasFocus())) return;
	for (const [, provider] of fresh) {
		const notice = new Notification(`Your ${provider} sign-in expired`, {
			body: MODEL_REMEDY.signIn,
			tag: `sign-in:${provider}`,
		});
		notice.onclick = () => {
			window.focus();
			open();
			notice.close();
		};
	}
}
