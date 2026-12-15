import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// the daemon's API reads the page's address as it loads; nothing here asks it anything
vi.mock("../lib/api.ts", () => ({ api: () => new Promise(() => {}), runsOnDevice: false }));

import { SettingsProviders } from "./SettingsProviders.tsx";

// Drawn before the providers are read (no effect runs on the server, so the read never starts): that they are being
// read, where Add a provider goes, and no Add a provider under a list drawn empty as if it were, which the list would
// push down as it landed.
it("says the providers are being read, and draws no Add a provider, until they are read", () => {
	const drawn = renderToStaticMarkup(createElement(SettingsProviders, { current: "anthropic" }));
	expect(drawn).toContain("Reading the providers…");
	expect(drawn).not.toContain("Add a provider");
});
