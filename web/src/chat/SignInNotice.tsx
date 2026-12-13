/**
 * The provider a chat thinks with, said in one line at its foot, above the composer, while the daemon calls its sign-in
 * expired (DESIGN.md "The app"): who can't answer, why, and Sign in again. A line of the chat's own, never a message, so
 * never unread; it goes by itself once a renewal works, since it is drawn from the daemon's view alone.
 */
import { CircleAlertIcon } from "lucide-react";
import type { SignInOutage } from "../../../src/server/api.ts";
import { Line } from "./Line.tsx";
import { cantAnswer } from "./Panel.tsx";

/**
 * The provider the chat thinks with, by its name, while the daemon calls its sign-in expired; which outage that is; and
 * the way to sign in again.
 */
export type SignIn = { readonly provider: string; readonly outage: SignInOutage; readonly onSignIn: () => void };

export function SignInNotice({ agent, signIn }: { agent: string; signIn: SignIn | undefined }) {
	return (
		// always there, so a screen reader hears it come; it takes no room while there is nothing to say
		<div role="status" data-sign-in-notice="" className={signIn === undefined ? "sr-only" : "w-full"}>
			{signIn === undefined ? null : (
				<Line icon={CircleAlertIcon} tone="danger" action={{ label: "Sign in again", onClick: signIn.onSignIn }}>
					{cantAnswer(agent, signIn.provider)}
				</Line>
			)}
		</div>
	);
}
