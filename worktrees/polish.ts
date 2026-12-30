// Polish words shared by the Worktree pane and Metro.

export const chipPolish = {
	chipNoFolder: "Nie wybrano folderu",
	chipFolderUnknown: "Folder nieznany",
	chipChosen: (folder: string) => `Dla tej rozmowy wybrano folder „${folder}”.`,
	chipAssigned: (branch: string) =>
		`Treefirst przypisał gałąź „${branch}”. Wskaźnik nie sprawdza katalogu roboczego ani stanu repozytorium Git.`,
	chipLoading: "Wczytuję przypisanie w Treefirst…",
	chipUnknown: "Nie wiadomo",
	chipAssignmentUnknown: "Nie wiadomo, czy Treefirst przypisał tu kopię roboczą.",
	chipNone: "Bez kopii",
	chipUnassigned: "Treefirst nie przypisał tu kopii roboczej.",
	chipElsewhere: "Kopie robocze przypisane tej sesji przez Treefirst są w innych folderach.",
	chipOpen: "Otwórz panel kopii roboczej głównej rozmowy.",
};

/** Polish counts three ways: 1 plik, 2 pliki, 5 plików (and 12 plików, 22 pliki). */
export const pl = (count: number, one: string, few: string, many: string): string => {
	const [tens, last] = [count % 100, count % 10];
	return `${count} ${count === 1 ? one : last >= 2 && last <= 4 && (tens < 12 || tens > 14) ? few : many}`;
};
