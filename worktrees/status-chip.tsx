// A row's state in the Worktree pane, on a line of its own under the row's label: beside it, in the narrow end of a row, a
// narrow pane cuts the word that matters. What asks for care has the warning's icon, too, so that no state is told from
// another by its colour alone.

import { Chip } from "@earendil-works/elanor-react";
import { TaskAltIcon, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import styles from "./worktrees.module.css";

/** `good`: nothing holds it up; `care`: a person should look first; `plain`: neither. */
export type Weight = "good" | "care" | "plain";

const LOOKS = {
	good: ["positive", TaskAltIcon],
	care: ["warning", WarningIcon],
	plain: ["neutral", undefined],
} as const;

/** The state `word` of a row, weighing `weight`: the last of the lines of its description, drawn as the first. */
export function StatusChip({ word, weight }: { readonly word: string; readonly weight: Weight }) {
	const [semantic, Icon] = LOOKS[weight];
	return (
		<span className={styles.status}>
			<Chip.Root density="compact" semantic={semantic} variant="soft">
				{Icon === undefined ? null : (
					<Chip.Icon>
						<Icon />
					</Chip.Icon>
				)}
				<Chip.Label>{word}</Chip.Label>
			</Chip.Root>
		</span>
	);
}
