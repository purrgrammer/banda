/** The API's shape for the lead's greeting (`../../core/greeting.ts`). Re-exported by `../api.ts`. */
import type { GreetingState } from "../../core/greeting.ts";

/**
 * The lead's greeting (`GET /api/greeting`; `POST /api/greeting` asks for one, `POST /api/greeting/skip` enters
 * without one, stopping one under way): first run ends once it is `answered` or `skipped`. `failed` carries what
 * happened in banda's words, the fix it names (`fix`, typed: the screen says its own way for it) and the provider it
 * tried: connected to another since, the app asks again.
 */
export type GreetingView = GreetingState;
