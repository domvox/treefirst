// What one run is of, as one snapshot: read once before its row is written, stored in that row, and never read again. The
// assignment is made from the row alone (`assignmentOf`), now or after a restart, and a verdict is held to the same row. So
// what a reviewer was given, what its verdict counts for and what `digest` stands for are one thing, whatever is noted,
// taken back or sent again meanwhile. From data alone: no server, no git, no clock.

import { createHash } from "node:crypto";
import { arr, bool, int, nul, obj, oneOf, type Static, str, union } from "@earendil-works/pi-roam/v1";
import type { ProjectRules } from "./review-checkout.ts";
import { assignment, fitting } from "./review-task.ts";
import { Finding, type Missing, type ReviewLine } from "./reviewer-contract.ts";

/**
 * A part of what a worker was asked. `call`: which call sent it (`""`: its task). `known` false: it was sent while no
 * reviewer was on, and what it says is not kept. `whole`: of a task, that nothing it was sent before is unknown.
 */
export const TaskPart = obj({ call: str(), text: str(), known: bool(), whole: bool() });
export type TaskPart = Static<typeof TaskPart>;

/** What a part's call starts with that the worker was told by nobody who noted it; then the entry of its conversation. */
const HEARD = "heard:";
export const heardPart = (entry: string): TaskPart => ({
	call: `${HEARD}${entry}`,
	text: "",
	known: false,
	whole: false,
});

/** What of the noted `parts` the orchestrator sent: the digests of what is known, and how many more. */
export function sentOf(parts: readonly TaskPart[]): { readonly texts: string[]; readonly untold: number } {
	const sent = parts.filter(({ call }) => !call.startsWith(HEARD));
	const texts = sent.filter(({ known }) => known).map(({ text }) => digestOf(text));
	return { texts, untold: sent.length - texts.length };
}

/** What a run was given beside what its line says: the task as far as it fits, the base's rules, the earlier problems. */
export const Given = obj({
	task: str(),
	messages: arr(str()),
	projectRules: union([obj({ file: str(), text: str(), cut: bool() }), nul()]),
	/** Every blocker of this piece of work, `touched` by git's word since it was found. */
	earlier: arr(obj({ finding: Finding, commit: str(), open: bool(), touched: oneOf("yes", "no", "notKnown") })),
	/** How many were open after each round before. */
	opens: arr(int()),
});
export type Given = Static<typeof Given>;

/** What a worker was asked, as far as it is known. `digest` stands for all of it, for what is missing too. */
export type Task = {
	/** `undefined`: the task itself is not known. */
	readonly text: string | undefined;
	readonly messages: readonly string[];
	readonly whole: boolean;
	readonly digest: string;
};

/** What stands for `text` where the text itself is not wanted. */
export const digestOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * The task of the worker whose first words have the digest `first`, from its noted `parts`. Each part counts by the call
 * that sent it, not by its words alone: one taken back and sent again by another call is another message, though it says
 * the same. Whatever makes it another task makes it another digest, and so ends an approval.
 */
export function taskFrom(first: string, parts: readonly TaskPart[]): Task {
	const task = parts.find(({ call }) => call === "");
	const later = parts.filter(({ call }) => call !== "");
	const whole = task?.whole === true && later.every(({ known }) => known);
	const all = [first, whole, ...later.map(({ call, known, text }) => [call, known, text])];
	return {
		text: task?.text,
		messages: later.filter(({ known }) => known).map(({ text }) => text),
		whole,
		digest: digestOf(JSON.stringify(all)),
	};
}

/** What of `task` and of the project's rules a run is given, and what is `missing` of them. */
export function givenOf(
	task: Task,
	{ rules: projectRules, unread }: Pick<ProjectRules, "rules" | "unread">,
): { readonly given: Pick<Given, "task" | "messages" | "projectRules">; readonly missing: Missing[] } {
	const { messages, whole } = fitting(task.messages);
	const missing: Missing[] = [];
	if (!task.whole) missing.push("unknown");
	if (!whole) missing.push("messagesCut");
	if (projectRules?.cut === true) missing.push("rulesCut");
	if (unread) missing.push("rulesUnread");
	return { given: { task: task.text ?? "", messages: [...messages], projectRules }, missing };
}

/** Whether nothing of the task is `missing`. */
export const taskIsWhole = (missing: readonly Missing[]): boolean =>
	!missing.includes("unknown") && !missing.includes("messagesCut");

/** The assignment of the run whose row has `line` and `given`. */
export function assignmentOf(line: ReviewLine, given: Given): string {
	const { path, commit, base, previous, taskWhole, rules, missing } = line;
	const { task, messages, projectRules } = given;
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
	return assignment({ ...of, task, messages, projectRules, earlier });
}
