/** The first of `base`, `base-2`, `base-3`… that `taken` does not hold. */
export function freeId(base: string, taken: ReadonlySet<string>): string {
	if (!taken.has(base)) return base;
	for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}
