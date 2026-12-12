/**
 * The owner's press of Start it, wherever the app offers it (Settings, the chat's notice): whether it is under way, and
 * what it came to until the daemon says the computer is anything but off. `pressed` turns these into what to show.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ComputerView } from "../../../src/server/api.ts";
import { pressStart, type StartOutcome } from "./computer-words.ts";

export function useStartComputer(
	state: ComputerView["state"] | undefined,
	start: (() => Promise<ComputerView>) | undefined,
) {
	const [pending, setPending] = useState(false);
	const [outcome, setOutcome] = useState<StartOutcome | undefined>(undefined);
	const running = useRef(false);
	// what the last press came to is about the computer as it left it, off: it goes once the daemon says anything else
	useEffect(() => {
		if (state !== "offline") setOutcome(undefined);
	}, [state]);
	const press = useCallback(() => {
		if (start === undefined || running.current) return;
		running.current = true;
		setOutcome(undefined);
		setPending(true);
		void pressStart(start).then((next) => {
			running.current = false;
			setOutcome(next);
			setPending(false);
		});
	}, [start]);
	return { pending, outcome, press };
}
