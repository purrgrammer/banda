/** `npm run proof`: what `npm run try` took, as one artifact of a pull request. */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { command, output, Stop } from "./command.ts";
import { checkInstall } from "./install.ts";

const USAGE = `npm run proof -- <pull request> <folder> [--dry-run]

Publishes the proof.md and images of a folder npm run try made as the pull request's artifact "proof", tied to the
head commit it reads. Run again, it makes a new version of it. Only files named in the folder's manifest.json,
unchanged, are uploaded, and the images are then public to anyone with their address. Add your own words to proof.md
first. It takes gh's pr-artifact extension (gh extension install github/gh-pr-artifact) and Pull Request Artifacts
on in GitHub Feature preview.

  --dry-run   print the command, and send nothing

A GIF, only where motion is the change: gh pr-artifact publish <pull request> --name motion --body '![motion](./<file>.gif)' --attach ./<file>.gif`;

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
	const { publishProof } = await import("./proof-artifact.ts");
	const words = await publishProof({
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
