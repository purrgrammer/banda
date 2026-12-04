/**
 * The camera's view as the page shows it while it scans a pairing code: the page's camera, read by `lib/qr-reader.ts`.
 * The phone's app and a browser on the app's own origin scan with this alone; `PairDevice.tsx` loads it when the owner
 * asks to scan, so the decoder is fetched then and not before.
 */
import { ScanCode } from "../chat/ScanCode.tsx";
import { openCamera, qrReader } from "../lib/qr-reader.ts";

export function PageScan(props: { onCode: (text: string) => void; onClose: () => void }) {
	return <ScanCode {...props} camera={openCamera} reader={qrReader} />;
}
