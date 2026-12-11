/**
 * banda's own states, for looks the library's six draw in a way that misreads: written against the library's pose
 * model (`pose` returns what differs from the resting pose), pure functions of the moment, still under less motion.
 * The custom-state API is experimental upstream: the exact pin and the specimen's Face playground hold it.
 */
import type { AvatarMark, AvatarState, AvatarStateDefinition } from "open-bot-avatar";

/** A library state by name, or one of banda's own below. */
export type Drawn = AvatarState | AvatarStateDefinition;

const cycle = (t: number, length: number) => (((t % length) + length) % length) / length;
const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Waiting on the owner, as "your turn": eyes open and on the owner, head tilted, and now and then a quick perk up. The
 * library's waiting (slit eyes, glancing off, sighing) read as bored.
 */
export const ASKING: AvatarStateDefinition = {
	id: "banda.asking",
	pose(ctx) {
		const pose = ctx.rest(1.2);
		const p = ctx.reducedMotion ? 1 : cycle(ctx.t, 4.8);
		const perk = Math.sin(Math.PI * between(p / 0.16, 0, 1)) * ctx.live;
		return {
			...pose,
			roll: -6 + 0.8 * ctx.wave(5.6),
			pitch: pose.pitch - 0.05,
			lift: pose.lift - 1.6 * perk,
			sy: 1 + 0.045 * perk,
			sx: 1 - 0.02 * perk,
			gazeX: 0,
			gazeY: -0.1,
			squintL: 0,
			squintR: 0,
		};
	},
};

/**
 * What a failed agent rests in once its "!" has played: its own body, sagged and leaning, eyes down and half shut,
 * breathing slowly. The "!" alone took its body away, and with it which agent failed.
 */
export const SLUMPED: AvatarStateDefinition = {
	id: "banda.slumped",
	pose(ctx) {
		const breath = ctx.wave(7.2);
		return {
			roll: 11 + 0.8 * breath,
			pitch: ctx.base.pitch + 0.1,
			lift: 4,
			sy: 0.9 + 0.012 * breath,
			sx: 1.05,
			gazeX: 0.2,
			gazeY: 1,
			eyes: { arc: 0, slit: 0.55 },
			squintL: 0.2,
			squintR: 0.2,
		};
	},
};

/**
 * A question mark: a hook over a dot, in the body's colour. The library's own example of a mark (its README, "Custom
 * states"), held still under less motion and rocking a little otherwise.
 */
const QUESTION_MARK: AvatarMark = {
	id: "banda.question",
	parts: ({ unit: u, time }) => {
		const arc = (r: number, large: 0 | 1, sweep: 0 | 1, x: number, y: number) =>
			`A${r * u} ${r * u} 0 ${large} ${sweep} ${x * u} ${y * u}`;
		const hook = [
			`M${-0.26 * u} ${-0.062 * u}`,
			arc(0.26, 1, 1, 0.13, 0.163),
			arc(0.08, 0, 0, 0.09, 0.232),
			arc(0.09, 0, 1, -0.09, 0.232),
			arc(0.26, 0, 1, 0.04, 0.007),
			arc(0.08, 1, 0, -0.08, -0.062),
			arc(0.09, 0, 1, -0.26, -0.062),
			"Z",
		].join("");
		const w = 0.52 * u;
		const h = 0.645 * u;
		const r = 0.115 * u;
		const gap = 0.1 * u;
		const dot = `M${r} 0A${r} ${r} 0 1 1 ${-r} 0A${r} ${r} 0 1 1 ${r} 0Z`;
		const top = -(h + gap + 2 * r) / 2;
		const turn = 0.12 * Math.sin(2.4 * time);
		return [
			{ shape: "question-hook", d: hook, box: { x: -w / 2, y: -h / 2, w, h }, x: 0, y: top + h / 2, turn, scale: 1 },
			{
				shape: "question-dot",
				d: dot,
				box: { x: -r, y: -r, w: 2 * r, h: 2 * r },
				x: 0,
				y: -top - r,
				turn,
				scale: 1,
				round: true,
			},
		];
	},
};

/**
 * A question for the owner, apart from a permission: the body gives way to a "?" for a beat, as a failure's "!", then
 * rests in ASKING, so which agent asks is never lost for longer than the beat.
 */
export const QUESTION: AvatarStateDefinition = {
	id: "banda.question",
	pose: () => ({ sy: 1.02, sx: 0.99, marks: [{ mark: QUESTION_MARK, weight: 1 }] }),
};

/** The owner said yes to it: one nod, down and back up, glad. Played once, then the look it had. */
export const NOD: AvatarStateDefinition = {
	id: "banda.nod",
	pose(ctx) {
		const pose = ctx.rest();
		const age = ctx.reducedMotion ? 0 : Math.max(0, ctx.stateAge ?? 0);
		// two dips in the first 1.1 s, the second smaller
		const dip = age < 1.1 ? Math.sin((Math.PI * 2 * age) / 0.55) * (age < 0.55 ? 1 : 0.5) : 0;
		const down = Math.max(0, dip);
		return { ...pose, pitch: pose.pitch + 0.16 * down, lift: pose.lift + 1.4 * down, gazeX: 0, gazeY: 0.1 };
	},
};

/** Its routines are paused: eyes closed, breathing slowly. Still under less motion. */
export const DOZING: AvatarStateDefinition = {
	id: "banda.dozing",
	pose(ctx) {
		const breath = ctx.wave(5.5);
		return {
			roll: 3,
			lift: 1 - 0.6 * breath,
			sy: 0.97 + 0.02 * breath,
			sx: 1.01,
			blink: 1,
			gazeY: 0.3,
		};
	},
};

/**
 * How long one of banda's own states holds before the next look may replace it, as the library's own have a beat
 * (avatar/scene.ts STATE_BEAT_MS): the "?" as long as the "!", the nod for its two dips; none for the rest.
 */
export const OWN_BEAT_MS: ReadonlyMap<AvatarStateDefinition, number> = new Map([
	[QUESTION, 1920],
	[NOD, 1300],
]);
