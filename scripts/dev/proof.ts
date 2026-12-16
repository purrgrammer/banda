/** `npm run proof`: what `npm run try` took, as one comment on a pull request. */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { command, output, Stop } from "./command.ts";
import { checkInstall } from "./install.ts";

const USAGE = `npm run proof -- <pull request> <folder> [--dry-run]

Posts the proof.md and images of a folder npm run try made, as one comment on the pull request. Run again, it edits
that comment, or posts a new one that says it replaces it when you have commented since. Only files named in the
folder's manifest.json, unchanged, are uploaded. Add your own words to proof.md first.

  --dry-run   print the comment and the command, and send nothing

A GIF, only where motion is the change: gh pr comment <pull request> --attach ./<file>.gif`;

await command("proof", async (argv) => {
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: { "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
	});
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const [pr = "", folder = "", ...rest] = positionals;
	const number = /^#?(\d+)$/.exec(pr)?.[1];
	if (number === undefined || folder === "" || rest.length > 0)
		throw new Stop(2, `It takes a pull request's number and a folder.\n\n${USAGE}`);
	checkInstall();
	const { postProof } = await import("./proof-comment.ts");
	const words = await postProof({
		gh: (args, cwd) =>
			output("gh", args, cwd === undefined ? {} : { cwd }).catch((error: NodeJS.ErrnoException) => {
				throw error.code === "ENOENT"
					? new Stop(2, "gh was not found: install it from https://cli.github.com.")
					: error;
			}),
		pr: number,
		folder: resolve(folder),
		dryRun: values["dry-run"] === true,
	});
	console.log(words);
	return 0;
});
