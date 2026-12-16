import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { UsagePage } from "../../../src/core/usage.ts";
import { UsagePanel } from "../chat/Usage.tsx";
import { api } from "../lib/api.ts";
import { useRead } from "../lib/use-read.ts";

export function SettingsUsage(props: Omit<ComponentProps<typeof UsagePanel>, "report">) {
	const usage = useRead("usage", () => api<UsagePage>("/usage"));
	switch (usage.state) {
		case "reading":
			return (
				<p role="status" className="flex items-center gap-2 text-ui text-ink-2">
					<Spinner /> Loading usage…
				</p>
			);
		case "failed":
			return (
				<div role="alert" className="flex items-center gap-3 text-ui text-ink-2">
					Couldn’t load usage.
					<Button size="sm" variant="outline" onClick={usage.again}>
						Try again
					</Button>
				</div>
			);
		case "read":
			return <UsagePanel report={usage.value} {...props} />;
	}
}
