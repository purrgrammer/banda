/** How a request to the daemon did not happen, apart from the request module that reads the page as it loads. */

/** No token, or the daemon refused it: the UI says where the link is. */
export class Unauthorized extends Error {}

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
