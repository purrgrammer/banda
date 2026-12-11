/**
 * The library's glass tints a face by how saturated its colour is, and banda's colours are muted on purpose (Sky is
 * about 0.31 in HSV saturation), so on glass a face came out nearly clear: grey on a light page, the dark page itself
 * on a dark one, its colour (half of who the agent is) gone. On glass alone, a face keeps its hue, deepened, and its
 * layer is saturated a little more than the glass can be told to be.
 */

/** The face's colour as glass is given it: its own hue at HSV saturation 0.95 and value 0.9; a grey stays grey. */
export function glassColor(hex: string): string {
	const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255;
	const [r, g, b] = [channel(1), channel(3), channel(5)];
	const most = Math.max(r, g, b);
	const least = Math.min(r, g, b);
	const spread = most - least;
	const saturation = most === 0 ? 0 : spread / most;
	if (saturation < 0.05) return hex.toLowerCase();
	const sector = most === r ? ((g - b) / spread + 6) % 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
	const value = 0.9;
	const chroma = value * 0.95;
	const x = chroma * (1 - Math.abs((sector % 2) - 1));
	const floor = value - chroma;
	const [red, green, blue] = [
		[chroma, x, 0],
		[x, chroma, 0],
		[0, chroma, x],
		[0, x, chroma],
		[x, 0, chroma],
		[chroma, 0, x],
	][Math.floor(sector) % 6] as [number, number, number];
	const byte = (n: number) =>
		Math.round((n + floor) * 255)
			.toString(16)
			.padStart(2, "0");
	return `#${byte(red)}${byte(green)}${byte(blue)}`;
}

/**
 * What the glass layer is drawn through: more colour than the glass alone gives, and light enough that a dark page
 * showing through it still reads as the agent's colour; one setting for both themes, chosen side by side by eye.
 */
export const GLASS_FILTER = "saturate(1.7) brightness(1.2)";
