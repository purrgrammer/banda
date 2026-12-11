/**
 * A provider's key, pasted in: for one without a sign-in, at first run and in Settings alike. The daemon checks the key
 * with the provider before it keeps it, so the form says what came of it right here: checking while it asks, the
 * provider's refusal on the field (the key not kept, the field focused for another), or a key kept unchecked, with a
 * way on (`onContinue`) where the screen would otherwise move on before the owner read it.
 */
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/cn";

export function ProviderKeyForm({
	provider,
	action = "Start",
	busy,
	problem,
	notice,
	onContinue,
	next: nextWord = "Continue",
	className,
	onKey,
}: {
	provider: { readonly id: string; readonly name: string; readonly keyUrl?: string | undefined };
	/** The submit button's word. */
	action?: string;
	/** The key is being checked with the provider. */
	busy?: boolean | undefined;
	/** The provider refused the key: said on the field, which takes the focus for another. */
	problem?: string | undefined;
	/** The key was kept without being checked: said in place of the field, which has done its part. */
	notice?: string | undefined;
	/** Going on past the notice, and its button's word. */
	onContinue?: (() => void) | undefined;
	next?: string;
	className?: string | undefined;
	onKey?: ((id: string, key: string) => void) | undefined;
}) {
	const field = useRef<HTMLInputElement>(null);
	const next = useRef<HTMLButtonElement>(null);
	const problemId = useId();
	const statusId = useId();
	useEffect(() => {
		if (problem === undefined) return;
		field.current?.focus();
		field.current?.select();
	}, [problem]);
	useEffect(() => {
		if (notice !== undefined) next.current?.focus();
	}, [notice]);
	if (notice !== undefined)
		return (
			<div className={cn("flex flex-col items-start gap-2", className)}>
				<p role="status" className="text-ui text-ink-2">
					{notice}
				</p>
				{onContinue === undefined ? null : (
					<Button ref={next} onClick={onContinue}>
						{nextWord}
					</Button>
				)}
			</div>
		);
	return (
		<form
			className={cn("flex flex-col gap-2", className)}
			onSubmit={(event) => {
				event.preventDefault();
				const key = new FormData(event.currentTarget).get("key");
				if (typeof key === "string" && key.trim() !== "") onKey?.(provider.id, key.trim());
			}}
		>
			<span className="flex gap-2">
				<Input
					ref={field}
					name="key"
					type="password"
					autoComplete="off"
					aria-label={`${provider.name} key`}
					aria-invalid={problem === undefined ? undefined : true}
					aria-describedby={problem === undefined ? statusId : `${problemId} ${statusId}`}
					placeholder="Paste your key"
					className="flex-1 bg-paper"
				/>
				<Button type="submit" disabled={busy}>
					{busy ? <Spinner className="size-3.5" /> : null}
					{action}
				</Button>
			</span>
			{problem === undefined ? null : (
				<p id={problemId} role="alert" className="text-meta text-danger">
					{problem}
				</p>
			)}
			<p id={statusId} aria-live="polite" className={cn("text-meta text-ink-2", !busy && "sr-only")}>
				{busy ? `Checking the key with ${provider.name}…` : ""}
			</p>
			{provider.keyUrl === undefined ? null : (
				<a
					href={provider.keyUrl}
					target="_blank"
					rel="noreferrer"
					className="inline-flex items-center gap-1 self-start text-meta text-ink-2 underline decoration-line underline-offset-[3px] hover:text-ink"
				>
					Get a key from {provider.name}
					<ExternalLinkIcon className="size-3" />
				</a>
			)}
		</form>
	);
}
