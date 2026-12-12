/**
 * The local notifications (DESIGN.md "The app"): on the desktop, when an agent starts waiting on the owner while banda
 * is not in front, the device says so; a routine's message only badges; and a provider whose sign-in the daemon calls
 * expired is said once for that outage. Needs no vendor: the browser's own notifications, allowed per device, and the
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

/**
 * Notify once for each provider whose sign-in the daemon newly calls expired (a chat that thinks with it says so,
 * `ChatRow.waits`), while the page is hidden or not focused: one per provider and outage, however many chats think with
 * it. The daemon calls it expired only once its checks kept failing a quarter of an hour, so a blip says nothing. Rows
 * undefined until the shell has spoken: the first look only learns what is expired already.
 */
export function useSignInNotifications(
	rows: readonly Pick<ChatRow, "waits">[] | undefined,
	on: boolean,
	open: () => void,
) {
	const seen = useRef<ReadonlySet<string> | undefined>(undefined);
	useEffect(() => {
		if (rows === undefined) return;
		const { expired, notify } = signInNotices(seen.current, rows);
		seen.current = expired;
		if (!on || (document.visibilityState === "visible" && document.hasFocus())) return;
		for (const provider of notify) {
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
	}, [rows, on, open]);
}

/**
 * The providers whose sign-in the daemon calls expired in `rows`, by the name the owner knows them, and those of them
 * to notify: the ones not expired when the rows were last seen (`before`), so one per provider and outage, never one per
 * chat. Nothing on the first look (`before` undefined): what is expired already was said before, or is said in the app.
 */
export function signInNotices(
	before: ReadonlySet<string> | undefined,
	rows: readonly Pick<ChatRow, "waits">[],
): { readonly expired: ReadonlySet<string>; readonly notify: readonly string[] } {
	const expired = new Set(rows.flatMap(({ waits }) => (waits?.expired === true ? [waits.provider] : [])));
	return { expired, notify: before === undefined ? [] : [...expired].filter((provider) => !before.has(provider)) };
}
