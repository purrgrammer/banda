/**
 * A PDF's text read on a thread of its own (src/core/pdf.ts on a worker), as src/server/avatar-validation.ts checks a
 * face: the parser's own budget bounds the work a file costs, and this bounds the rest whatever it is. A stranger's
 * file read here never holds the daemon's event loop, which every agent shares: the thread has a deadline it is
 * stopped at, a ceiling on its heap (many small objects; one large string is the parser's to bound), and few run at
 * once.
 */
import { Worker } from "node:worker_threads";
import type { PdfText } from "./pdf.ts";

// the parser as this build has it: its source beside this file when run from source, its compiled file in dist
const PDF_MODULE = new URL(`./pdf${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url).href;

// Fixed worker code: only the bytes and a number cross into it, only the reading comes back, and only when it is
// within its bounds: a larger one would be copied whole into the caller's heap.
const READER = `
const { parentPort, workerData } = require("node:worker_threads");
import(workerData.module).then(
  ({ pdfText, withinBounds }) => {
    const read = pdfText(workerData.bytes, workerData.maxChars);
    parentPort.postMessage(withinBounds(read, workerData.maxChars) ? { read } : { broken: "a reading past its bounds" });
  },
  (error) => parentPort.postMessage({ broken: String(error) }),
);
`;

/** Why a PDF was not read: too slow, too large in memory, too many being read, or the reader would not start. */
export type PdfUnread = "slow" | "memory" | "busy" | "broken";
export type PdfReading = { readonly read: PdfText } | { readonly unread: PdfUnread };

/** Across all callers, at most two PDFs are read at once and at most eight wait. */
export const PDF_READERS = 2;
export const PDF_QUEUE = 8;
/**
 * How long a reading may run, from when its thread starts; and how long one may wait for a thread, after which it is
 * turned away as busy, never said to be slow when it never ran.
 */
export const PDF_SECONDS = 10;
const LIMITS = { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

type Waiting = { readonly start: () => void };
const waiting: Waiting[] = [];
let running = 0;

function drain(): void {
	while (running < PDF_READERS && waiting.length > 0) waiting.shift()?.start();
}

export type ReadOptions = {
	/** How long it may run once its thread starts. */
	readonly timeoutMs?: number;
	/** How long it may wait for a thread. */
	readonly waitMs?: number;
	readonly limits?: { readonly maxOldGenerationSizeMb: number };
	/** The parser module the thread loads (a test's stand-in); this build's by default. */
	readonly module?: string;
};

/** `pdfText(bytes, maxChars)` off the event loop, within `timeoutMs` of its start and the thread's heap; never throws. */
export function readPdf(bytes: Uint8Array, maxChars: number, options: ReadOptions = {}): Promise<PdfReading> {
	const { timeoutMs = PDF_SECONDS * 1000, waitMs = PDF_SECONDS * 1000, limits = LIMITS, module = PDF_MODULE } = options;
	if (running >= PDF_READERS && waiting.length >= PDF_QUEUE) return Promise.resolve({ unread: "busy" });
	return new Promise((resolve) => {
		let done = false;
		let worker: Worker | undefined;
		const entry: Waiting = {
			start: () => {
				clearTimeout(timer);
				timer = setTimeout(() => finish({ unread: "slow" }), timeoutMs);
				running++;
				try {
					worker = new Worker(READER, {
						eval: true,
						workerData: { module, bytes, maxChars },
						resourceLimits: { ...LIMITS, ...limits },
					});
					worker.once("message", (result: { read: PdfText } | { broken: string }) => {
						if ("read" in result) return finish(result);
						console.error(`PDF reader failed: ${result.broken}`);
						finish({ unread: "broken" });
					});
					worker.once("error", (error: NodeJS.ErrnoException) =>
						finish({ unread: error.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "broken" }),
					);
					worker.once("exit", () => finish({ unread: "broken" }));
				} catch {
					running--;
					finish({ unread: "broken" });
					drain();
				}
			},
		};
		const finish = (result: PdfReading) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			const index = waiting.indexOf(entry);
			if (index !== -1) waiting.splice(index, 1);
			if (worker !== undefined) {
				// the slot is held until the thread really stops, after a deadline too
				const released = () => {
					running--;
					drain();
				};
				void worker.terminate().then(released, released);
			} else drain();
			resolve(result);
		};
		let timer = setTimeout(() => finish({ unread: "busy" }), waitMs);
		waiting.push(entry);
		drain();
	});
}
