// The place switch's Settings part: the switch.

import {
	ErrorLine,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import type { PlaceKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The Settings part (see the file's head). */
export function PlaceSettings({ held, readOnly }: ThingSettingsProps<typeof PlaceKind>) {
	const { t } = useMessages(messages);
	const on = useWatch(held.can.read?.on);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	if (on === undefined) return null;
	return (
		<>
			<RowList>
				<SwitchRow
					checked={on}
					data={{ "data-worktrees-on": "" }}
					description={t("switchLine")}
					disabled={action.pending}
					label={t("switchLabel")}
					{...(edit === undefined
						? {}
						: { onChange: (next: boolean) => void action.run((ctx) => edit.setOn({ on: next }, ctx)) })}
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
