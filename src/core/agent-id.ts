/** The id a new agent named `name` starts from: its name as lowercase words joined by dashes, as a file name takes. */
export const agentId = (name: string): string => {
	const slug = name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug === "" ? "agent" : /^[a-z]/.test(slug) ? slug : `agent-${slug}`;
};

/** The lead: every gateway's new chats run it unless the owner picks another. */
export const LEAD = "sancho";
