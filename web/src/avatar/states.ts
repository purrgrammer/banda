/**
 * banda's own states, for looks the library's six draw in a way that misreads: written against the library's pose
 * model (`pose` returns what differs from the resting pose), pure functions of the moment, still under less motion.
 * Positive pitch turns a face up, negative down. Sizes are viewBox units: 1 is 0.4 px on a row's 40 px face, so a motion
 * meant to be seen there takes a few. A state that shapes the eyes leaves the happy arc its share (`base.eyes.arc`), so
 * glad shows on any look; one that begins with a gesture counts it from `stateAge`, after the library has eased it in.
 * The custom-state API is experimental upstream: the exact pin and the specimen's Face playground hold it.
 */
import {
	type AvatarMark,
	type AvatarState,
	type AvatarStateDefinition,
	type PoseMark,
	type StateContext,
	stateDefinition,
} from "open-bot-avatar";

/** A library state by name, or one of banda's own below. */
export type Drawn = AvatarState | AvatarStateDefinition;

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Out and back once over `length` seconds from `start`, else 0: a gesture's swell. */
const swell = (age: number, start: number, length: number) => Math.sin(Math.PI * between((age - start) / length, 0, 1));
/** Seconds into the current round of a gesture done every `every` seconds, the first one `first` in; negative before it. */
const round = (age: number, first: number, every: number) => (age < first ? age - first : (age - first) % every);
/** A fraction of a second that is this avatar's own, so faces that took a look together do not gesture together. */
const own = (ctx: StateContext) => (ctx.reducedMotion ? 0 : (ctx.t - ctx.time) % 1);

/**
 * At rest, exactly as the still drawing of idle: what a live face eases out of when it wakes and into before it goes
 * still, so a drawing and a scene swap with nothing seen to jump.
 */
export const STILL: AvatarStateDefinition = { id: "banda.still", pose: () => ({}) };

/**
 * Waiting on the owner, as "your turn": eyes open and on the owner, head tilted, and a perk up as it begins and now and
 * then after: it gathers, then rises. The library's waiting (slit eyes, glancing off, sighing) read as bored.
 */
export const ASKING: AvatarStateDefinition = {
	id: "banda.asking",
	pose(ctx) {
		const pose = ctx.rest(1.2);
		const at = round(ctx.stateAge ?? ctx.time, 0.3 + own(ctx), 5.2);
		const gather = swell(at, 0, 0.26) * ctx.live;
		const perk = swell(at, 0.2, 0.62) * ctx.live;
		return {
			...pose,
			roll: -6 + 0.8 * ctx.wave(5.6) - 3 * perk,
			lift: pose.lift - 3.4 * perk,
			sy: pose.sy - 0.05 * gather + 0.06 * perk,
			sx: pose.sx + 0.03 * gather - 0.03 * perk,
			gazeX: 0,
			gazeY: -0.1,
		};
	},
};

/**
 * What a failed agent rests in once its "!" has played: its own body, sagged and leaning, face and eyes down under heavy
 * lids, and now and then a sigh. The "!" alone took its body away, and with it which agent failed.
 */
export const SLUMPED: AvatarStateDefinition = {
	id: "banda.slumped",
	pose(ctx) {
		const { base } = ctx;
		const at = round(ctx.stateAge ?? ctx.time, 1 + own(ctx), 7.5);
		// in, then out for longer and a little lower than it was
		const sigh = (swell(at, 0, 1.1) - 0.5 * swell(at, 1.1, 1.8)) * ctx.live;
		return {
			roll: 9 + 0.6 * ctx.wave(7.2),
			pitch: base.pitch - 0.22 + 0.05 * sigh,
			lift: 2,
			sy: 0.88 + 0.035 * sigh,
			sx: 1.06 - 0.015 * sigh,
			gazeX: 0.2,
			gazeY: 1,
			eyes: { arc: base.eyes.arc, slit: 0.8 * (1 - base.eyes.arc) },
			blink: ctx.rest(1.6).blink,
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

/** How far into the change a mark has grown enough for its gesture to be seen. */
const MARK_IN_S = 0.25;

/**
 * The mark with its clock counted from when its state began. A mark moves on the page's clock, so one shown for a beat
 * caught its gesture at any point of it, or not at all.
 */
const fromStart = (mark: AvatarMark, ctx: StateContext): PoseMark => {
	const age = Math.max(0, (ctx.stateAge ?? ctx.time) - MARK_IN_S);
	return { mark: { id: mark.id, parts: (at) => mark.parts({ ...at, time: at.still ? 0 : age }) }, weight: 1 };
};
/**
 * A question for the owner, apart from a permission: the body gives way to a "?" for a beat, as a failure's "!", then
 * rests in ASKING, so which agent asks is never lost for longer than the beat.
 */
export const QUESTION: AvatarStateDefinition = {
	id: "banda.question",
	pose: (ctx) => ({ sy: 1.02, sx: 0.99, marks: [fromStart(QUESTION_MARK, ctx)] }),
};

/** A failure: the library's blocked, its "!" jumping and shaking once as it lands, then (face-words) SLUMPED. */
export const FAILED: AvatarStateDefinition = {
	id: "banda.failed",
	pose(ctx) {
		const pose = stateDefinition("blocked").pose(ctx);
		return { ...pose, marks: (pose.marks ?? []).map(({ mark }) => fromStart(mark, ctx)) };
	},
};

/** How long the nod's two dips take, and when they start: once the look before it has mostly given way. */
const NOD_START_S = 0.2;
const NOD_DIP_S = 0.5;

/** The owner said yes to it: a nod, chin down twice, the second smaller, glad. Played once, then the look it had. */
export const NOD: AvatarStateDefinition = {
	id: "banda.nod",
	pose(ctx) {
		const pose = ctx.rest();
		const age = between((ctx.stateAge ?? 0) - NOD_START_S, 0, 2 * NOD_DIP_S);
		// each dip is led by a small lift of the chin, as a nod is
		const beat = -Math.sin((2 * Math.PI * age) / NOD_DIP_S) * ctx.live * (age < NOD_DIP_S ? 1 : 0.6);
		const chin = beat > 0 ? beat : 0.35 * beat;
		return {
			...pose,
			pitch: pose.pitch - 0.42 * chin,
			lift: pose.lift + 1.5 * chin,
			sy: pose.sy - 0.05 * chin,
			sx: pose.sx + 0.025 * chin,
			gazeX: 0,
			gazeY: 0.8 * Math.max(0, chin),
		};
	},
};

/** Its routines are paused: asleep, head down to one side, its eyes two flat lines, breathing slow and deep. */
export const DOZING: AvatarStateDefinition = {
	id: "banda.dozing",
	pose(ctx) {
		const { base } = ctx;
		const breath = ctx.wave(5.2);
		return {
			roll: 5 + 0.7 * breath,
			pitch: base.pitch - 0.14 + 0.04 * breath,
			lift: 0.6,
			sy: 0.95 + 0.03 * breath,
			sx: 1.02 - 0.012 * breath,
			eyes: { arc: base.eyes.arc, slit: 1 - base.eyes.arc },
			gazeY: 0.7,
		};
	},
};

/**
 * How long one of banda's own states holds before the next look may replace it, as the library's own have a beat
 * (avatar/scene.ts STATE_BEAT_MS): the "?" and the "!" for their one gesture, the nod for its two dips; none for the rest.
 */
export const OWN_BEAT_MS: ReadonlyMap<AvatarStateDefinition, number> = new Map([
	[QUESTION, 1920],
	[FAILED, 1920],
	[NOD, 1300],
]);
