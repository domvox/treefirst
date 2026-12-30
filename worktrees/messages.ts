// The plugin's texts people read: the place switch, the session's Worktree pane and chip, every refusal.
// `refusalWords` says why no worktree was made, for people and agents alike (an agent reads the English).

import type { Refusal } from "./contract.ts";
import { lifecycleDe, lifecycleEn } from "./lifecycle-messages.ts";
import { metroDe, metroEn } from "./metro-messages.ts";
import { worktreesPlugin } from "./plugin.ts";
import { reviewerDe, reviewerEn } from "./reviewer-messages.ts";

export const messages = worktreesPlugin.messages({
	en: {
		kindTitle: "Worktrees",
		tickRead: "Read",
		tickEdit: "Edit",
		paneTitle: "Worktree",
		loading: "Loading…",
		branch: "Branch",
		from: (base: string) => `from ${base}`,
		agent: "Agent",
		agentWorking: "At work: this may change",
		agentIdle: "Not at work",
		agentFailed: "Stopped with an error",
		folder: "Folder",
		localBase: (branch: string, why: string) =>
			`origin could not be read, so the branch starts at the local ${branch}. ${why}`,
		chipNoFolder: "No folder chosen",
		chipFolderUnknown: "Folder unknown",
		chipChosen: (folder: string) => `This conversation’s chosen folder is “${folder}”.`,
		chipAssigned: (branch: string) =>
			`Treefirst assigned branch “${branch}”. This chip doesn’t verify the working directory or Git checkout.`,
		chipLoading: "Loading Treefirst assignment…",
		chipUnknown: "Unknown",
		chipAssignmentUnknown: "Treefirst assignment unknown.",
		chipNone: "No worktree",
		chipUnassigned: "No worktree assigned here by Treefirst.",
		chipElsewhere: "No worktree assigned here. This session’s Treefirst worktrees are elsewhere.",
		chipOpen: "Open the Worktree panel for the main conversation.",
		needsUse: "You need Use on this machine.",
		needsConfigure: "You need Configure on this session's agents.",
		unreachableMachine: "The machine can't be reached now.",
		noFolder: (folder: string) => `${folder} can't be read on this machine.`,
		sparseReviewer:
			"This repository has a sparse checkout: files are left out of it on purpose, so no whole commit can be laid out to review. Nothing was changed. Turn it off with `git sparse-checkout disable`, or do without the reviewer here.",
		noSession: "This session is archived or removed.",
		notPresent: "You are not in this session.",
		toolsTitle: "Worktree tools",
		toolsHidden: "Disabled here: agents here and below get no worktree tools.",
		toolInfo: "See the worktree and branch",
		// Why no worktree was made, by reason (`Refusal`), each with its detail.
		notRepository: (_detail: string) => "The folder is not in a git repository.",
		gitMissing: (_detail: string) => "git is not installed on this machine.",
		layout: (detail: string) =>
			`This repository is bare, a submodule, or keeps its git folder elsewhere (${detail}); that is not supported.`,
		pathExists: (detail: string) => `${detail} is there already.`,
		unsafePlace: (detail: string) =>
			`Worktrees are only made in a plain folder beside the repository, on its disk, and never elsewhere instead: ${detail}.`,
		instructions: (detail: string) =>
			`A worker would not get the same instructions as this session: ${detail}. A person can put what it says in the project's Instructions in Pi and remove the file, or commit and push it at the repository's top.`,
		branchExists: (detail: string) => `Branch ${detail} is there already.`,
		noBase: (detail: string) => `Neither origin's default branch nor a local one could be read. ${detail}`,
		noBranch: (detail: string) => `No such branch, here or on origin. ${detail}`,
		nowhere: (_detail: string) => "This session works on no machine.",
		unreachable: (detail: string) => `The machine or the folder can't be used. ${detail}`,
		moveFailed: (detail: string) => `The worktree was made, but the session could not move there. ${detail}`,
		switchLabel: "Agents need a worktree of their own",
		switchLine:
			"Agents here change files only in a git worktree made for their session, by a person or for a worker of the project's orchestrator. Until then, commands and edits are blocked.",
		hiddenLine:
			"Disabled here: agents here can't read the switch, so their commands and edits stay blocked. To turn it off, override it and switch it off.",
		none: "This session has no worktree of its own. Where one is needed, its agents' commands and edits are blocked.",
		create: "Create worktree",
		createHeading: "New worktree",
		noneLeads:
			"This session starts workers, each in a worktree of its own. It has none itself: where one is needed, its own agents' commands and edits are blocked.",
		createNote: "On a new branch from origin's default branch, beside the repository. Moves this session there.",
		attach: "Attach",
		attachHeading: "Existing branch",
		attachPlaceholder: "feature/login",
		attachNote: "Checks the branch out in a worktree of its own and moves this session there.",
		personOnly: "Only a person makes a session's worktree.",
		keepNote: "Nothing here is sent, removed or merged by itself, and agents can't do it for you here.",
		toolsNote: "Agents see which worktree they work in.",
		leftover: (detail: string) =>
			`An earlier try left something unfinished in ${detail}. It is kept: look at it before you go on.`,
		gone: (detail: string) =>
			`This session's worktree ${detail} is gone from disk. Put it back, or let git forget it (README, "By hand") and create again, or attach another branch.`,
		changed: (detail: string) =>
			`This session's worktree is not as it was made: ${detail}. Put that right by hand, or attach another branch.`,
		amiss: (detail: string) => `Agents can't work here now: ${detail}.`,
		defaultBranch: (detail: string) => `${detail} is the default branch: agents don't work on it here.`,
		checkedOut: (detail: string) => `That branch is checked out in ${detail}. Nothing is forced.`,
		badRef: (_detail: string) => "That is not a branch name.",
		failed: (detail: string) => `git failed. ${detail}`,
		agentsOnly: "Only a session's own agents work with its workers.",
		personOnlyRole: "Only a person makes a session its project's orchestrator.",
		roleHeading: "Orchestrator",
		roleLabel: "This session may start workers",
		roleLine:
			"Its agent then starts up to 8 more sessions in this project by itself, in your name, each in a new worktree and branch. Every worker costs you what its model costs: 8 at once is no spending limit. Whoever may write to this session can have it start workers and read their answers. Turned off, workers already running go on. Merging, pushing and removing stay with people.",
		roleBy: (name: string) => `Turned on by ${name}: the workers are made in their name and at their cost.`,
		roleIdle: (why: string) => `It can't start or reach workers now: ${why}.`,
		workersHeading: "Workers",
		workerWorking: "At work",
		workerIdle: "Not at work",
		workerFailed: "Stopped with an error",
		workerUnmade: "Its session was not made",
		workerWaiting: "Did not get its task yet",
		workerEarlier: "From an earlier role: this session no longer reaches it",
		startedBy: (key: string) => `An orchestrator session started this one, for its task ${key}.`,
		openOrchestrator: "Orchestrator session",
		// Why a session is not made the orchestrator, by reason (`RoleRefusal`), each with its detail.
		noProject: (_detail: string) => "This session is in no project.",
		mayNotMake: (_detail: string) => "You may not make sessions in this project.",
		switchOff: (_detail: string) =>
			"This project's Worktrees switch is not on. Without it nothing would hold the workers to their worktrees.",
		isWorker: (_detail: string) => "This session is a worker itself.",
		taken: (detail: string) => `“${detail}” is this project's orchestrator already.`,
		noRepository: (detail: string) => `This session works in no repository workers could use. ${detail}`,
		machineLost: (detail: string) => `The machine or the folder can't be used. ${detail}`,
		overtaken: (_detail: string) =>
			"It was turned off, or the session or your rights changed, while it was being turned on. It stays off.",
		workersTitle: "Worktree worker tools",
		workersNote: "They do nothing in a session no person made its project's orchestrator.",
		workersHidden: "Disabled here: agents here and below get no worktree worker tools.",
		toolStart: "Start workers",
		toolMessage: "Message its workers",
		toolRead: "Read its workers' answers and commits",
		toolList: "List its workers",
		...lifecycleEn,
		...reviewerEn,
		...metroEn,
	},
	de: {
		kindTitle: "Worktrees",
		tickRead: "Lesen",
		tickEdit: "Bearbeiten",
		paneTitle: "Worktree",
		loading: "Wird geladen…",
		branch: "Branch",
		from: (base: string) => `von ${base}`,
		agent: "Agent",
		agentWorking: "Arbeitet: Das kann sich ändern",
		agentIdle: "Arbeitet nicht",
		agentFailed: "Mit einem Fehler angehalten",
		folder: "Ordner",
		localBase: (branch: string, why: string) =>
			`origin war nicht lesbar, daher beginnt der Branch beim lokalen ${branch}. ${why}`,
		chipNoFolder: "Kein Ordner gewählt",
		chipFolderUnknown: "Ordner unbekannt",
		chipChosen: (folder: string) => `Für diese Unterhaltung ist der Ordner „${folder}“ ausgewählt.`,
		chipAssigned: (branch: string) =>
			`Treefirst hat den Branch „${branch}“ zugewiesen. Diese Anzeige prüft weder das Arbeitsverzeichnis noch den Git-Checkout.`,
		chipLoading: "Treefirst-Zuordnung wird geladen…",
		chipUnknown: "Unbekannt",
		chipAssignmentUnknown: "Treefirst-Zuordnung unbekannt.",
		chipNone: "Kein Worktree",
		chipUnassigned: "Kein Worktree von Treefirst zugewiesen.",
		chipElsewhere: "Kein Worktree hier zugewiesen. Die Treefirst-Worktrees dieser Sitzung liegen woanders.",
		chipOpen: "Worktree-Panel für die Hauptunterhaltung öffnen.",
		needsUse: "Du brauchst Benutzen auf dieser Maschine.",
		needsConfigure: "Du brauchst Konfigurieren für die Agenten dieser Sitzung.",
		unreachableMachine: "Die Maschine ist gerade nicht erreichbar.",
		noFolder: (folder: string) => `${folder} kann auf dieser Maschine nicht gelesen werden.`,
		sparseReviewer:
			"Dieses Repository hat einen Sparse-Checkout: Dateien fehlen darin mit Absicht, daher lässt sich kein ganzer Commit zum Prüfen auslegen. Nichts wurde geändert. Schalte ihn mit `git sparse-checkout disable` ab, oder verzichte hier auf den Reviewer.",
		noSession: "Diese Sitzung ist archiviert oder entfernt.",
		notPresent: "Du bist nicht in dieser Sitzung.",
		toolsTitle: "Worktree-Werkzeuge",
		toolsHidden: "Hier deaktiviert: Agenten hier und darunter bekommen keine Worktree-Werkzeuge.",
		toolInfo: "Worktree und Branch ansehen",
		notRepository: (_detail: string) => "Der Ordner liegt in keinem Git-Repository.",
		gitMissing: (_detail: string) => "git ist auf dieser Maschine nicht installiert.",
		layout: (detail: string) =>
			`Dieses Repository ist bare, ein Submodul oder hat seinen Git-Ordner woanders (${detail}); das wird nicht unterstützt.`,
		pathExists: (detail: string) => `${detail} gibt es schon.`,
		unsafePlace: (detail: string) =>
			`Worktrees entstehen nur in einem einfachen Ordner neben dem Repository, auf dessen Platte, und nie ersatzweise anderswo: ${detail}.`,
		instructions: (detail: string) =>
			`Ein Worker bekäme nicht dieselben Anweisungen wie diese Sitzung: ${detail}. Eine Person kann den Inhalt in die Anweisungen des Projekts in Pi übernehmen und die Datei entfernen, oder sie im obersten Ordner des Repositorys committen und pushen.`,
		branchExists: (detail: string) => `Den Branch ${detail} gibt es schon.`,
		noBase: (detail: string) => `Weder der Standard-Branch von origin noch ein lokaler war lesbar. ${detail}`,
		noBranch: (detail: string) => `Diesen Branch gibt es weder hier noch auf origin. ${detail}`,
		nowhere: (_detail: string) => "Diese Sitzung arbeitet auf keiner Maschine.",
		unreachable: (detail: string) => `Die Maschine oder der Ordner ist nicht nutzbar. ${detail}`,
		moveFailed: (detail: string) =>
			`Der Worktree ist angelegt, aber die Sitzung konnte nicht dorthin wechseln. ${detail}`,
		switchLabel: "Agenten brauchen einen eigenen Worktree",
		switchLine:
			"Agenten ändern Dateien hier nur in einem Git-Worktree, der für ihre Sitzung angelegt wurde, von einer Person oder für einen Worker des Projekt-Orchestrators. Bis dahin sind Befehle und Änderungen gesperrt.",
		hiddenLine:
			"Hier deaktiviert: Agenten können den Schalter nicht lesen, daher bleiben Befehle und Änderungen gesperrt. Zum Ausschalten hier überschreiben und ausschalten.",
		none: "Diese Sitzung hat keinen eigenen Worktree. Wo einer nötig ist, sind Befehle und Änderungen ihrer Agenten gesperrt.",
		create: "Worktree anlegen",
		createHeading: "Neuer Worktree",
		noneLeads:
			"Diese Sitzung startet Worker, jeden in einem eigenen Worktree. Sie selbst hat keinen: Wo einer nötig ist, sind Befehle und Änderungen ihrer eigenen Agenten gesperrt.",
		createNote:
			"Auf einem neuen Branch vom Standard-Branch von origin, neben dem Repository. Verschiebt diese Sitzung dorthin.",
		attach: "Übernehmen",
		attachHeading: "Vorhandener Branch",
		attachPlaceholder: "feature/anmeldung",
		attachNote: "Checkt den Branch in einem eigenen Worktree aus und verschiebt diese Sitzung dorthin.",
		personOnly: "Nur eine Person legt den Worktree einer Sitzung an.",
		keepNote:
			"Hier wird nichts von selbst gesendet, entfernt oder zusammengeführt, und Agenten können es hier nicht für dich tun.",
		toolsNote: "Agenten sehen, in welchem Worktree sie arbeiten.",
		leftover: (detail: string) =>
			`Ein früherer Versuch hat in ${detail} etwas Unfertiges hinterlassen. Es bleibt: Sieh es dir an, bevor du weitermachst.`,
		gone: (detail: string) =>
			`Der Worktree dieser Sitzung ${detail} ist nicht mehr auf der Platte. Lege ihn zurück, oder lass git ihn vergessen (README, „By hand“) und lege ihn neu an, oder übernimm einen anderen Branch.`,
		changed: (detail: string) =>
			`Der Worktree dieser Sitzung ist nicht mehr so, wie er angelegt wurde: ${detail}. Bring das von Hand in Ordnung, oder übernimm einen anderen Branch.`,
		amiss: (detail: string) => `Agenten können hier gerade nicht arbeiten: ${detail}.`,
		defaultBranch: (detail: string) => `${detail} ist der Standard-Branch: Agenten arbeiten hier nicht darauf.`,
		checkedOut: (detail: string) => `Dieser Branch ist in ${detail} ausgecheckt. Nichts wird erzwungen.`,
		badRef: (_detail: string) => "Das ist kein Branch-Name.",
		failed: (detail: string) => `git ist fehlgeschlagen. ${detail}`,
		agentsOnly: "Nur die eigenen Agenten einer Sitzung arbeiten mit ihren Workern.",
		personOnlyRole: "Nur eine Person macht eine Sitzung zum Orchestrator ihres Projekts.",
		roleHeading: "Orchestrator",
		roleLabel: "Diese Sitzung darf Worker starten",
		roleLine:
			"Ihr Agent startet dann selbst bis zu 8 weitere Sitzungen in diesem Projekt, in deinem Namen, jede in einem neuen Worktree und Branch. Jeder Worker kostet dich, was sein Modell kostet: 8 zugleich ist keine Kostengrenze. Wer dieser Sitzung schreiben darf, kann Worker starten lassen und ihre Antworten lesen. Nach dem Ausschalten laufen begonnene Worker weiter. Zusammenführen, Pushen und Entfernen bleibt bei Personen.",
		roleBy: (name: string) => `Eingeschaltet von ${name}: Die Worker entstehen in diesem Namen und auf diese Kosten.`,
		roleIdle: (why: string) => `Sie kann jetzt keine Worker starten oder erreichen: ${why}.`,
		workersHeading: "Worker",
		workerWorking: "Arbeitet",
		workerIdle: "Arbeitet nicht",
		workerFailed: "Mit einem Fehler angehalten",
		workerUnmade: "Die Sitzung wurde nicht angelegt",
		workerWaiting: "Hat die Aufgabe noch nicht bekommen",
		workerEarlier: "Aus einer früheren Rolle: Diese Sitzung erreicht ihn nicht mehr",
		startedBy: (key: string) => `Eine Orchestrator-Sitzung hat diese hier gestartet, für ihre Aufgabe ${key}.`,
		openOrchestrator: "Orchestrator-Sitzung",
		noProject: (_detail: string) => "Diese Sitzung liegt in keinem Projekt.",
		mayNotMake: (_detail: string) => "Du darfst in diesem Projekt keine Sitzungen anlegen.",
		switchOff: (_detail: string) =>
			"Der Worktrees-Schalter dieses Projekts ist nicht an. Ohne ihn hält nichts die Worker in ihren Worktrees.",
		isWorker: (_detail: string) => "Diese Sitzung ist selbst ein Worker.",
		taken: (detail: string) => `„${detail}“ ist schon der Orchestrator dieses Projekts.`,
		noRepository: (detail: string) =>
			`Diese Sitzung arbeitet in keinem Repository, das Worker nutzen könnten. ${detail}`,
		machineLost: (detail: string) => `Die Maschine oder der Ordner ist nicht nutzbar. ${detail}`,
		overtaken: (_detail: string) =>
			"Währenddessen wurde es ausgeschaltet, oder die Sitzung oder deine Rechte haben sich geändert. Es bleibt aus.",
		workersTitle: "Worktree-Worker-Werkzeuge",
		workersNote: "In einer Sitzung, die keine Person zum Orchestrator gemacht hat, bewirken sie nichts.",
		workersHidden: "Hier deaktiviert: Agenten hier und darunter bekommen keine Worker-Werkzeuge.",
		toolStart: "Worker starten",
		toolMessage: "Den eigenen Workern schreiben",
		toolRead: "Antworten und Commits der eigenen Worker lesen",
		toolList: "Die eigenen Worker auflisten",
		...lifecycleDe,
		...reviewerDe,
		...metroDe,
	},
});

/** Why no worktree was made, in words: `t` a translator of `messages` (or `messages` itself: English). */
export function refusalWords(
	t: (key: Refusal, detail: string) => string,
	{ reason, detail }: { readonly reason: Refusal; readonly detail: string },
): string {
	return t(reason, detail).trim();
}
