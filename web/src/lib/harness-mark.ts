/**
 * Which image a harness's mark draws: its own logo, else its provider's, else none (the terminal). The daemon names the
 * mark and the app's own files carry it, and the two need not be one build, so a mark that did not load gives way to
 * the next. Pure: no DOM, so it is unit-tested.
 */

/** The mark to draw, and whether it is a provider's (monochrome, inverted in the dark); undefined for the terminal. */
export function markSource(
	logo: string | undefined,
	provider: string | undefined,
	failed: ReadonlySet<string>,
): { readonly src: string; readonly provider: boolean } | undefined {
	const own = logo === undefined ? undefined : `/harnesses/${logo}.svg`;
	const providers = provider === undefined ? undefined : `/providers/${provider}.svg`;
	if (own !== undefined && !failed.has(own)) return { src: own, provider: false };
	if (providers !== undefined && !failed.has(providers)) return { src: providers, provider: true };
	return undefined;
}
