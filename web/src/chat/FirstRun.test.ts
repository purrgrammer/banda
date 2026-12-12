import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FirstRun } from "./FirstRun.tsx";

const drawn = (props: Partial<Parameters<typeof FirstRun>[0]>) =>
	renderToStaticMarkup(createElement(FirstRun, { providers: [], ...props }));

// "Nothing called …" answers a search: with none typed, an empty list says that it is being read, or why it could not
// be, and nothing once it was read.
it("says the providers are being read, or why they could not be, and never that nothing is called nothing", () => {
	expect(drawn({ unread: "Reading the providers…" })).toContain("Reading the providers…");
	const failed = "The providers could not be read: banda on this computer didn't answer. Check it's still running.";
	expect(drawn({ unread: failed })).toContain(failed.replace("'", "&#x27;").replace("'", "&#x27;"));
	for (const props of [{}, { unread: "Reading the providers…" }, { unread: failed }])
		expect(drawn(props)).not.toContain("Nothing called");
	expect(drawn({})).not.toContain('role="status"');
});
