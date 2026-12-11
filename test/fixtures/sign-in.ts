/**
 * A provider that signs in: pi-ai's faux "anthropic" with an OAuth sign-in, whose refresh is refused while `refused()`
 * says so (a revoked grant, or a network that is down: pi-ai sees the same thrown refresh) and renews otherwise. Its
 * models resolve their credentials through `credentials`, as the daemon's do, so a renewal goes through pi-ai's own
 * `refreshStoredOAuthCredential` and the store's `modify`. `models` are its models' ids: the tiers' presets, for an agent
 * that thinks on one.
 */
import { type CredentialStore, createModels, fauxProvider, type OAuthCredential } from "@earendil-works/pi-ai";

export const PROVIDER = "anthropic";

/** A sign-in whose access has run out: pi-ai renews it before anything is asked. */
export const EXPIRED: OAuthCredential = { type: "oauth", access: "access-0", refresh: "refresh-0", expires: 0 };

export function signInModels(credentials: CredentialStore, refused: () => boolean, models?: readonly string[]) {
	const faux = fauxProvider({
		provider: PROVIDER,
		...(models === undefined ? {} : { models: models.map((id) => ({ id })) }),
	});
	const collection = createModels({ credentials });
	let renewed = 0;
	collection.setProvider({
		...faux.provider,
		auth: {
			oauth: {
				name: "Test sign-in",
				login: async ({ notify }) => {
					// as a browser sign-in does: its link first, then the credential once the owner signed in
					notify?.({ type: "auth_url", url: "https://sign-in.invalid/" });
					return { type: "oauth", access: "access-login", refresh: "refresh-login", expires: Date.now() + 3_600_000 };
				},
				refresh: async (credential) => {
					if (refused()) throw new Error(`token refresh failed (400): {"error":"invalid_grant"}`);
					renewed++;
					return { ...credential, access: `access-${renewed}`, expires: Date.now() + 3_600_000 };
				},
				toAuth: async (credential) => ({ apiKey: credential.access }),
			},
		},
	});
	return { models: collection, faux, renewed: () => renewed };
}
