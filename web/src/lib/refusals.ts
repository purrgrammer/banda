/** How a request to the daemon did not happen, apart from the request module that reads the page as it loads. */

/** No token, or the daemon refused it: the UI says where the link is. */
export class Unauthorized extends Error {}

/**
 * The daemon took the answer, and the look it asked for could not read the object: why, in banda's words (the daemon
 * keeps a service's own text in its log). The request was not refused; what the owner asked for did not happen.
 */
export class NotRead extends Error {}

/** The daemon answered, and refused: its status, and why in its words. Any other failure did not reach it. */
export class Refused extends Error {
	readonly status: number;
	/** The answer said why (its body's `error`); an answer without words is named by its status alone. */
	readonly said: boolean;
	constructor(message: string, status: number, said = true) {
		super(message);
		this.status = status;
		this.said = said;
	}
}

/** The page did not send it, and says why in the owner's words: nothing went to the daemon to answer. */
export class Unsent extends Error {}
