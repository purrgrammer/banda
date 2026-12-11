/**
 * banda's own states, for looks the library's six draw in a way that misreads: written against the library's pose
 * model (`pose` returns what differs from the resting pose), pure functions of the moment, still under less motion.
 * The custom-state API is experimental upstream: the exact pin and the specimen's Face playground hold it.
 */
import type { AvatarState, AvatarStateDefinition } from "open-bot-avatar";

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
