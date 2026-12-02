/**
 * The words and refs a settled dialog folds into (chat/Done.tsx): an approval's verb in the past, what kind of row it
 * is, and the object it acted on read as a rich ref. And which cards were seen open on this page, so one answered
 * here folds as the owner watches while one already answered when the chat opened is a row from the start.
 */
import { useEffect, useState } from "react";
import type { ObjectShown } from "../../../src/server/objects.ts";
import { ObjectLink } from "../chat/Object.tsx";
import { api } from "../lib/api.ts";
import { approvalKind, didNotWords, didWords, openCards, past } from "./done-rows.ts";

const cards = openCards();

/** A card drawn open: it may settle here. */
export const sawOpen = cards.sawOpen;
/** It was open on this page: its settling is seen, so it folds rather than appearing folded. */
export const wasOpen = cards.wasOpen;
/** It folded as the owner watched: drawn again (the chat left and come back to), it is the row from the start. */
export const sawFold = cards.sawFold;

export { approvalKind, didNotWords, didWords, past };

type Readable = Extract<ObjectShown, { shown: "card" }>["card"];

/**
 * The object an effect acted on, as a message draws it: the service's mark, its state, its title, linked. Read once;
 * until it reads, or when it cannot, nothing (the row's words already name it).
 */
export function AskRef({
	chat,
	on,
	agent,
}: {
	chat: number;
	on: { readonly refs: readonly string[]; readonly account?: string };
	agent?: string | undefined;
}) {
	const [card, setCard] = useState<Readable | undefined>();
	const request = JSON.stringify({ ...on, ...(agent === undefined ? {} : { agent }) });
	useEffect(() => {
		let gone = false;
		api<ObjectShown[]>("/objects", {
			method: "POST",
			body: JSON.stringify({ chat, asks: [JSON.parse(request)] }),
		}).then(
			(shown) => {
				const first = shown[0];
				if (!gone && first?.shown === "card") setCard(first.card);
			},
			() => {
				// no preview: the words stand alone
			},
		);
		return () => {
			gone = true;
		};
	}, [chat, request]);
	if (card === undefined || card.card === "notification") return null;
	return <ObjectLink object={card} href={("url" in card ? card.url : undefined) ?? ""} />;
}
