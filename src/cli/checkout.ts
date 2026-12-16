/** What the CLI does differently when it runs from a source checkout: it never opens the owner's home unasked. */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Whether `root`, the folder that holds this build, is a source checkout: no release carries either of the two. */
export function isCheckout(root: string): boolean {
	return existsSync(join(root, ".git")) && existsSync(join(root, "src", "cli", "index.ts"));
}

/** Whether a home was named: an empty name is what a failed `mktemp` leaves, so it names none. */
export function homeNamed(flag: string | undefined, env: string | undefined): boolean {
	return (flag ?? env ?? "") !== "";
}

export const LIVE_HOME_REFUSED = `This is a source checkout and no home was named, so this would use the owner's banda (~/.banda).
To try something:   npm run try -- chat --keep
A home of its own:  BANDA_HOME=$(mktemp -d) node dist/cli/index.js serve
The owner's own home, for the owner only, never an agent: add --home ~/.banda`;

const real = (path: string) => {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
};

/** The port a checkout serves `home` on when none was asked for: the owner's home has banda's own, any other a free one. */
export function checkoutPort(home: string): number | undefined {
	return real(home) === real(join(homedir(), ".banda")) ? undefined : 0;
}

/** What to say when the port a checkout was to serve on is in use. */
export function portTaken(port: number, asked: boolean): string {
	const taken = `Port ${port} is taken${port === 7787 ? ", probably by the banda you use" : ""}.`;
	return `${taken} ${asked ? "Leave out --port to get a free one." : "Add --port 0 to get a free one."}`;
}
