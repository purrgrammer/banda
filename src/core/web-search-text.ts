/**
 * What a web search's results look like as text (DESIGN.md "The box", Network: `web_search`): a numbered list, each
 * result its title, its address and its snippet on lines of their own, inside a `<results>` fence nothing in them can
 * close. The daemon writes it for the model; the web reads it back to draw the list. Pure, with no dependencies, so
 * both import the same shape.
 */

export type SearchResult = {
	readonly title: string;
	readonly url: string;
	readonly snippet: string;
};

/** `text` as one line: every run of whitespace one space, trimmed. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The results, numbered: title, then address, then snippet, each indented under its number. */
export function resultsText(results: readonly SearchResult[]): string {
	return results
		.map((result, i) => {
			const lines = [`${i + 1}. ${oneLine(result.title) || "(untitled)"}`, `   ${oneLine(result.url)}`];
			const snippet = oneLine(result.snippet);
			if (snippet !== "") lines.push(`   ${snippet}`);
			return lines.join("\n");
		})
		.join("\n");
}

/** The results inside their fence; nothing in them closes it early. */
export const framedResults = (results: readonly SearchResult[]) =>
	`<results>\n${resultsText(results).replace(/<\/(results)/gi, "<\\/$1")}\n</results>`;

/** The results a tool's text holds, read back from its fence; undefined when the text holds none. */
export function parseResultsText(text: string): readonly SearchResult[] | undefined {
	const open = text.indexOf("<results>\n");
	const close = text.lastIndexOf("\n</results>");
	if (open < 0 || close <= open) return undefined;
	const body = text.slice(open + "<results>\n".length, close).replace(/<\\\/(results)/gi, "</$1");
	const results: SearchResult[] = [];
	for (const line of body.split("\n")) {
		const numbered = /^\d+\. (.*)$/.exec(line);
		if (numbered !== null) {
			results.push({ title: numbered[1] ?? "", url: "", snippet: "" });
			continue;
		}
		const last = results.at(-1);
		if (last === undefined || !line.startsWith("   ")) continue;
		const rest = line.slice(3);
		if (last.url === "") results[results.length - 1] = { ...last, url: rest };
		else results[results.length - 1] = { ...last, snippet: last.snippet === "" ? rest : `${last.snippet} ${rest}` };
	}
	return results.filter((result) => result.url !== "");
}
