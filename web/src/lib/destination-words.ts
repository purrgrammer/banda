/**
 * Where a provider's address sends what the band says, in the owner's words. On a paired phone the computer is still
 * banda's, never the phone: `localhost` is the computer banda runs on. Pure: no DOM, so it is unit-tested.
 */
import type { Destination } from "../../../src/core/custom-providers.ts";

/** Where an address sends things, in a phrase; `here` when the app runs on the computer banda runs on. */
export function placeWords(destination: Pick<Destination, "place" | "secure">, here: boolean): string {
	if (destination.place === "computer")
		return here ? "On this computer" : "On the computer banda runs on, not this phone";
	if (destination.place === "network") return destination.secure ? "On your network" : "On your network, over http";
	return "On the internet";
}

/** What saving an address means, in a sentence: where it sends, and what crosses a network unencrypted over http. */
export function sendsToWords(
	destination: Pick<Destination, "place" | "secure" | "host">,
	here: boolean,
	needsKey: boolean,
): string {
	if (destination.place === "computer")
		return `Sends to ${destination.host}: ${here ? "this computer, where banda runs" : "the computer banda runs on, not this phone"}.`;
	if (destination.place === "network")
		return `Sends to ${destination.host}, on your network.${destination.secure ? "" : needsKey ? " Over http, its key and what you ask cross your network unencrypted." : " Over http, what you ask crosses your network unencrypted."}`;
	return `Sends everything the band says to ${destination.host}, on the internet.`;
}
