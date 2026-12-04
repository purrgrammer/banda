/**
 * Reading a QR code off the camera's picture, in a page: the browser's own detector where it has one that reads QR
 * codes (Chrome on a phone), and a decoder the page carries, which reads where the browser's detector goes on reading
 * nothing (Safari, on every iPhone, has none; Android's WebView names one that is Google's service, which a phone
 * without Google services, or without the service's download, answers with nothing or an error). The decoder is loaded
 * only when it is needed.
 */

/** The text of a QR code in the picture `video` shows now, if there is one. */
export type ReadCode = (video: HTMLVideoElement) => Promise<string | undefined>;

/** The browser's barcode detector, as far as this file uses it: not every browser has one, and TypeScript names none. */
export type Detector = { detect(source: HTMLVideoElement): Promise<readonly { readonly rawValue: string }[]> };
type DetectorClass = {
	new (options: { formats: string[] }): Detector;
	getSupportedFormats(): Promise<readonly string[]>;
};

/** The longest side a picture is read at by the page's own decoder: enough for a dense code, small enough to be quick. */
const SIDE = 1024;

/**
 * How long a detector that reads nothing is believed before the page's own decoder reads a picture too: this many
 * empty answers in a row, or this long, whichever comes first. A working detector answers nothing for every picture
 * with no code in it, which is most of them while the owner points, and the page's decoder costs a phone tens of
 * milliseconds a picture: so it reads about one a second there, and a detector that never reads loses half a second.
 */
const EMPTY = 4;
const QUIET_MS = 600;

export const qrReader = async (): Promise<ReadCode> => readWith(await browsers(), carried);

/**
 * How a picture is read: by the browser's detector first, where there is one, and by the page's own decoder (`own`,
 * loaded the first time it is needed, and again if loading it failed) once the detector has read nothing for `EMPTY`
 * pictures or `QUIET_MS`. Once the page's decoder has read a code where the detector read none, it reads every
 * picture the detector reads nothing of; a detector that cannot read at all (it throws) is not asked again. So a code
 * in the picture is read whatever the detector does: never reading is what a detector whose service is not on the
 * phone does, and it says nothing.
 */
export function readWith(
	detector: Detector | undefined,
	own: () => Promise<ReadCode>,
	now: () => number = () => performance.now(),
): ReadCode {
	let instead: Promise<ReadCode> | undefined;
	// a load that failed is not kept: the next picture asks for the decoder again
	const decoder = () =>
		(instead ??= own().catch((error: unknown) => {
			instead = undefined;
			throw error;
		}));
	let asked = detector;
	/** The detector's empty answers since the page's decoder last read, and when the first of them came. */
	let empty = 0;
	let since: number | undefined;
	/** The page's decoder read a code the detector did not: the detector is no longer waited on. */
	let better = false;
	return async (video) => {
		if (asked !== undefined) {
			try {
				const read = (await asked.detect(video))[0]?.rawValue;
				if (read) return read;
				empty++;
				since ??= now();
				if (!better && empty < EMPTY && now() - since < QUIET_MS) return undefined;
			} catch {
				asked = undefined;
			}
		}
		const read = await decoder();
		empty = 0;
		since = undefined;
		const text = await read(video);
		if (text !== undefined && asked !== undefined) better = true;
		return text;
	};
}

/** The browser's detector, if it has one that says it reads QR codes. */
async function browsers(): Promise<Detector | undefined> {
	const Native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
	if (Native === undefined) return undefined;
	try {
		if ((await Native.getSupportedFormats()).includes("qr_code")) return new Native({ formats: ["qr_code"] });
	} catch {
		// a detector that will not say what it reads is not relied on
	}
	return undefined;
}

/** The decoder the page carries, fetched when it is first needed. */
async function carried(): Promise<ReadCode> {
	const { default: decode } = await import("jsqr");
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d", { willReadFrequently: true });
	return async (video) => {
		// the code is held in the middle of the picture, where the screen draws its frame: that square is read at the
		// camera's own grain, where the whole picture scaled down would run a dense code's modules together
		const side = Math.min(video.videoWidth, video.videoHeight);
		const size = Math.round(side * Math.min(1, SIDE / Math.max(side, 1)));
		if (context === null || size === 0) return undefined;
		canvas.width = size;
		canvas.height = size;
		context.drawImage(
			video,
			(video.videoWidth - side) / 2,
			(video.videoHeight - side) / 2,
			side,
			side,
			0,
			0,
			size,
			size,
		);
		const picture = context.getImageData(0, 0, size, size);
		return decode(picture.data, size, size, { inversionAttempts: "dontInvert" })?.data || undefined;
	};
}

/**
 * The camera that faces away from the owner, where the device has one, at a grain fine enough for the code a
 * computer shows: a camera asked for nothing gives a small picture, in which that code's modules are a pixel or two.
 */
export const openCamera = () =>
	navigator.mediaDevices.getUserMedia({
		video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
		audio: false,
	});
