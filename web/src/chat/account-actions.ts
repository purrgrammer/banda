/**
 * What a connection's details offer for its accounts: nothing in the review (a connection added is not signed in to
 * yet), and on the page only what the caller can do; signing out and changing access sit in a row's menu, a lapsed
 * sign-in is the row's one visible action. Pure: no DOM, so it is unit-tested.
 */
export type AccountOffers = {
	readonly review: boolean;
	readonly canChangeAccess: boolean;
	readonly canSignOut: boolean;
	readonly canAdd: boolean;
};

/** Whether the accounts' list shows at all, and whether "Add account" sits under it. */
export function accountsOffer(count: number, offers: AccountOffers): { readonly list: boolean; readonly add: boolean } {
	const list = count > 0 && !offers.review;
	return { list, add: list && offers.canAdd };
}

/** What one account's row offers: "Sign in again" in sight when it lapsed, and a menu of what else acts on it. */
export function accountRow(
	stale: boolean,
	offers: AccountOffers,
): {
	readonly signInAgain: boolean;
	readonly menu: boolean;
	readonly changeAccess: boolean;
	readonly signOut: boolean;
} {
	const changeAccess = offers.canChangeAccess && !stale;
	return {
		signInAgain: offers.canChangeAccess && stale,
		menu: changeAccess || offers.canSignOut,
		changeAccess,
		signOut: offers.canSignOut,
	};
}
