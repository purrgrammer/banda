/**
 * What a face preview can be asked to show: every look an agent's face takes, glad or not, and this device's finish.
 * Previewing changes no identity; the finish is this device's, for every face, so choosing it here is choosing it there.
 */
import {
	BrainIcon,
	CircleAlertIcon,
	CircleIcon,
	HourglassIcon,
	type LucideIcon,
	MessageCircleQuestionIcon,
	MoonIcon,
	PartyPopperIcon,
	SmileIcon,
	WrenchIcon,
} from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/cn";
import { LOOKS } from "../chat/face-words.ts";
import type { FaceState } from "../chat/types.ts";
import { FINISHES, type Finish, setFinish, useFinish } from "../lib/prefs.ts";

const ICONS: Readonly<Record<FaceState, LucideIcon>> = {
	idle: CircleIcon,
	thinking: BrainIcon,
	working: WrenchIcon,
	waiting: HourglassIcon,
	question: MessageCircleQuestionIcon,
	failed: CircleAlertIcon,
	said: PartyPopperIcon,
	dozing: MoonIcon,
};

const isLook = (value: string): value is FaceState => LOOKS.some((each) => each.look === value);

export function PreviewControls({
	state,
	glad,
	onState,
	onGlad,
	label = "Preview",
	named = false,
	className,
}: {
	state: FaceState;
	glad: boolean;
	onState: (state: FaceState) => void;
	onGlad: (glad: boolean) => void;
	label?: string;
	/** Each look's name beside its icon, where there is room (the playground). */
	named?: boolean;
	className?: string;
}) {
	return (
		<div className={cn("flex flex-wrap items-center gap-1.5", className)}>
			<ToggleGroup
				type="single"
				value={state}
				onValueChange={(value) => {
					if (isLook(value)) onState(value);
				}}
				aria-label={`${label} state`}
				variant="outline"
				size="sm"
				spacing={0}
			>
				{LOOKS.map(({ look, label: words }) => {
					const Icon = ICONS[look];
					return (
						<ToggleGroupItem
							key={look}
							value={look}
							aria-label={words}
							title={words}
							className={named ? "gap-1.5 px-2.5" : undefined}
						>
							<Icon aria-hidden="true" />
							{named ? <span className="text-meta">{look}</span> : null}
						</ToggleGroupItem>
					);
				})}
			</ToggleGroup>
			<Toggle
				variant="outline"
				size="sm"
				pressed={glad}
				onPressedChange={onGlad}
				aria-label="Glad"
				title="Glad"
				className={named ? "gap-1.5 px-2.5" : undefined}
			>
				<SmileIcon aria-hidden="true" />
				{named ? <span className="text-meta">glad</span> : null}
			</Toggle>
		</div>
	);
}

/** This device's finish for every face: flat, fur or glass. */
export function FinishChoice({ className }: { className?: string }) {
	const finish = useFinish();
	return (
		<ToggleGroup
			type="single"
			value={finish}
			onValueChange={(value) => {
				if (FINISHES.some((each) => each.value === value)) setFinish(value as Finish);
			}}
			aria-label="Finish of every face on this device"
			variant="outline"
			size="sm"
			spacing={0}
			className={className}
		>
			{FINISHES.map((each) => (
				<ToggleGroupItem key={each.value} value={each.value} className="px-3">
					{each.label}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
