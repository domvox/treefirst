// A review's report, opened: what this plugin itself knows of it first, then the reviewer's words, under a line that says
// whose they are and that nothing here checked them, along a rail of their own to their very end. The labels between them
// are the page's. What failed by its own word stands before all else, under an approval most of all. A problem has its place, what is wrong, what follows and how that was shown; then what was not checked,
// which is said also when the reviewer says nothing of it, and the commands it says it ran.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { messages } from "./messages.ts";
import { asOptions } from "./metro-line.tsx";
import { plain, verbatim } from "./metro-quote.ts";
import styles from "./reviewer.module.css";
import type { Check, Finding, Review } from "./reviewer-contract.ts";

const KINDS = { defect: "kindDefect", rule: "kindRule", proof: "kindProof", advice: "kindAdvice" } as const;
const CHECKS = { passed: "checkPassed", failed: "checkFailed", notRun: "checkNotRun" } as const;
const EARLIER = { fixed: "earlierFixed", open: "earlierOpen", notKnown: "earlierNotKnown" } as const;

/** As much of each text as its contract keeps: one this long was cut. */
const HELD = { summary: 2000, unverified: 2000, what: 500, consequence: 1000, shown: 4000, command: 1000, note: 1000 };

/** What someone who hears the page hears where a text of the reviewer's ends. */
function Over() {
	const { t } = useMessages(messages);
	return <span className={styles.heard}> {t("metroQuoteOver")} </span>;
}

/** What the reviewer wrote, letter for letter, on a ground and of a direction of its own. */
export function Quote({ text, held }: { readonly text: string; readonly held: number }) {
	return (
		<>
			<q className={styles.quote}>
				<bdi>{asOptions(verbatim(text, held), styles.option)}</bdi>
			</q>
			<Over />
		</>
	);
}

/** The same of what is no prose, a command or a proof. */
export function Code({ text, held }: { readonly text: string; readonly held: number }) {
	return (
		<>
			<bdi className={styles.verbatim}>{asOptions(verbatim(text, held), styles.option)}</bdi>
			<Over />
		</>
	);
}

/** A part of the report under `title`, a word of the page's. */
function Part({
	title,
	name,
	children,
}: {
	readonly title: string;
	readonly name: string;
	readonly children: ReactNode;
}) {
	return (
		<section className={styles.reportPart} data-worktrees-report-part={name}>
			<h6>{title}</h6>
			{children}
		</section>
	);
}

/** One problem, or a piece of advice. */
function Problem({ of }: { readonly of: Finding }) {
	const { t } = useMessages(messages);
	const { finding, blocking, kind, file, line, what, consequence, shown } = of;
	return (
		<li className={styles.problem} data-blocking={blocking ? "" : undefined} data-worktrees-finding={kind}>
			<p className={styles.problemHead}>
				<strong className={styles.kind}>{t(KINDS[kind])}</strong>
				{file === "" ? null : <code>{`${plain(file)}${line === 0 ? "" : `:${line}`}`}</code>}
				<span className={styles.id}>{finding}</span>
			</p>
			<p className={styles.what}>
				<Quote held={HELD.what} text={what} />
			</p>
			<dl>
				<dt>{t("reportConsequence")}</dt>
				<dd>
					<Quote held={HELD.consequence} text={consequence} />
				</dd>
				<dt>{t("reportShown")}</dt>
				<dd>
					<Code held={HELD.shown} text={shown} />
				</dd>
			</dl>
		</li>
	);
}

/** A command the reviewer says it ran, how that ended by its word, and what it says of it. */
function Command({ of: { command, result, note } }: { readonly of: Check }) {
	const { t } = useMessages(messages);
	return (
		<li className={styles.check} data-worktrees-check={result}>
			<strong className={styles.kind}>{t(CHECKS[result])}</strong>
			<Code held={HELD.command} text={command} />
			{plain(note) === "" ? null : (
				<p>
					<Quote held={HELD.note} text={note} />
				</p>
			)}
		</li>
	);
}

/** The report `review` (see the file's head). */
export function Report({ review }: { readonly review: Review }) {
	const { t } = useMessages(messages);
	const { summary, unverified, checks, earlier, findings, left, state } = review;
	const problems = findings.filter(({ blocking }) => blocking);
	const advice = findings.filter(({ blocking }) => !blocking);
	const failed = checks.filter(({ result }) => result === "failed");
	const others = checks.filter(({ result }) => result !== "failed");
	return (
		<div className={styles.report} data-worktrees-report-text="">
			{left === null || left === 0 ? null : <p className={styles.fact}>{t("reportLeft", left)}</p>}
			<p className={styles.whose}>{t("reportWords")}</p>
			<div className={styles.speech}>
				{failed.length === 0 ? null : (
					<div className={styles.failed}>
						<Part name="failed" title={t("reportFailed", failed.length)}>
							{state === "approved" ? (
								<p data-worktrees-failed-approved="">{t("reportFailedApproved")}</p>
							) : null}
							<ul>
								{failed.map((each, at) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: two may be the same, and none keeps anything.
									<Command key={at} of={each} />
								))}
							</ul>
						</Part>
					</div>
				)}
				{summary === "" ? null : (
					<Part name="summary" title={t("reportSummary")}>
						<p>
							<Quote held={HELD.summary} text={summary} />
						</p>
					</Part>
				)}
				{problems.length === 0 ? null : (
					<Part name="problems" title={t("reportFindings", problems.length)}>
						<ol>
							{problems.map((each) => (
								<Problem key={each.finding} of={each} />
							))}
						</ol>
					</Part>
				)}
				{earlier.length === 0 ? null : (
					<Part name="earlier" title={t("reportEarlier")}>
						<ul>
							{earlier.map(({ finding, now, shown, touched }) => (
								<li className={styles.earlier} data-worktrees-earlier={now} key={finding}>
									<p className={styles.problemHead}>
										<strong className={styles.kind}>{t(EARLIER[now])}</strong>
										{now === "fixed" && touched === "no" ? (
											<span className={styles.against}>{t("earlierUntouched")}</span>
										) : null}
										<span className={styles.id}>{finding}</span>
									</p>
									<p>
										<Quote held={HELD.unverified} text={shown} />
									</p>
								</li>
							))}
						</ul>
					</Part>
				)}
				{advice.length === 0 ? null : (
					<Part name="advice" title={t("reportAdvice")}>
						<ul>
							{advice.map((each) => (
								<Problem key={each.finding} of={each} />
							))}
						</ul>
					</Part>
				)}
				<Part name="unverified" title={t("reportUnverified")}>
					<p>
						{plain(unverified) === "" ? (
							t("reportUnverifiedNone")
						) : (
							<Quote held={HELD.unverified} text={unverified} />
						)}
					</p>
				</Part>
				{checks.length > 0 && others.length === 0 ? null : (
					<Part name="checks" title={t("reportChecks")}>
						{checks.length === 0 ? (
							<p>{t("reportChecksNone")}</p>
						) : (
							<ul>
								{others.map((each, at) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: two may be the same, and none keeps anything.
									<Command key={at} of={each} />
								))}
							</ul>
						)}
					</Part>
				)}
			</div>
		</div>
	);
}
