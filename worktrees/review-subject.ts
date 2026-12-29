// What one run is of, as one snapshot: read once before its row is written, stored in that row, and never read again. The
// assignment is made from the row alone (`assignmentOf`), now or after a restart, and a verdict is held to the same row. So
// what a reviewer was given, what its verdict counts for and what `digest` stands for are one thing, whatever the worker is
// told meanwhile. From data alone: no server, no git, no clock.

import { createHash } from "node:crypto";
import { arr, bool, int, nul, obj, oneOf, type Static, str, union } from "@earendil-works/pi-roam/v1";
import type { ProjectRules } from "./review-checkout.ts";
import { assignment, MESSAGES_MAX } from "./review-task.ts";
import { Finding, type Missing, type ReviewLine, type Task, Told } from "./reviewer-contract.ts";
import type { Word } from "./told.ts";

/** What a run was given beside what its line says: the task, the base's rules, the earlier problems. */
export const Given = obj({
	/** What the worker was told, as far as it fits. */
	told: arr(Told),
	projectRules: union([obj({ file: str(), text: str(), cut: bool() }), nul()]),
	/** Every blocker of this piece of work, `touched` by git's word since it was found. */
	earlier: arr(obj({ finding: Finding, commit: str(), open: bool(), touched: oneOf("yes", "no", "notKnown") })),
	/** How many were open after each round before. */
	opens: arr(int()),
});
export type Given = Static<typeof Given>;

/**
 * The task of a worker from the `words` that reached it, oldest first, with `waiting` more on their way. Each counts by its
 * place in the conversation, not by what it says alone: the same words said again are another message. Whatever makes it
 * another task makes it another digest, and so ends an approval.
 */
export function taskFrom(words: readonly Word[], waiting: number): Task {
	const first = words.findIndex(({ from }) => from === "orchestrator");
	const fits = new Set([first]);
	let left = MESSAGES_MAX;
	for (let at = words.length - 1; at >= 0; at--) {
		if (at === first) continue;
		left -= words[at]!.text.length + words[at]!.question.length;
		if (left < 0) break;
		fits.add(at);
	}
	const told = words.filter((_, at) => fits.has(at));
	const all = words.map(({ id, from, text, question, whole }) => [id, from, text, question, whole]);
	return {
		told: told.map(({ from, text, question }) => ({ from, text, question })),
		digest: createHash("sha256")
			.update(JSON.stringify([waiting, ...all]))
			.digest("hex"),
		whole: waiting === 0 && words.every(({ whole }) => whole),
		cut: told.length < words.length,
	};
}

/** What of `task` and of the project's rules a run is given, and what is `missing` of them. */
export function givenOf(
	{ told, whole, cut }: Task,
	{ rules: projectRules, unread }: Pick<ProjectRules, "rules" | "unread">,
): { readonly given: Pick<Given, "told" | "projectRules">; readonly missing: Missing[] } {
	const missing: Missing[] = [];
	if (!whole) missing.push("unknown");
	if (cut) missing.push("messagesCut");
	if (projectRules?.cut === true) missing.push("rulesCut");
	if (unread) missing.push("rulesUnread");
	return { given: { told: [...told], projectRules }, missing };
}

/** Whether nothing of the task is `missing`. */
export const taskIsWhole = (missing: readonly Missing[]): boolean =>
	!missing.includes("unknown") && !missing.includes("messagesCut");

/** The assignment of the run whose row has `line` and `given`. */
export function assignmentOf(line: ReviewLine, given: Given): string {
	const { path, commit, base, previous, taskWhole, rules, missing } = line;
	const { told, projectRules } = given;
	const earlier = given.earlier.map(({ finding, commit: foundIn, open, touched }) => {
		const { finding: name, kind, file, line: at, what, consequence, shown } = finding;
		return { finding: name, kind, file, line: at, what, consequence, shown, commit: foundIn, open, touched };
	});
	const of = {
		path,
		commit,
		base,
		previous,
		taskWhole,
		rulesChanged: rules,
		rulesUnread: missing.includes("rulesUnread"),
	};
	return assignment({ ...of, told, projectRules, earlier });
}
