// The names a worktree gets, and what a person or an agent may name: data alone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	baseName,
	below,
	branchOf,
	folderOfBranch,
	joinPath,
	namedBranch,
	parentOf,
	slugOf,
	worktreesFolderOf,
} from "../names.ts";

describe("a worktree's names", () => {
	it("takes a session's slug from its id's end: short, safe in a path and a ref", () => {
		assert.equal(slugOf("0193f0a2-7c1e-7d3a-9b1c-5E6F7A8B9C0D"), "7a8b9c0d");
		assert.equal(slugOf("../;x"), "x");
		assert.equal(slugOf("--"), "session");
		assert.equal(branchOf("7a8b9c0d"), "pi/7a8b9c0d");
	});

	it("puts worktrees beside the repository", () => {
		assert.equal(worktreesFolderOf("/home/ann/shop"), "/home/ann/shop.worktrees");
		assert.equal(worktreesFolderOf("/shop/"), "/shop.worktrees");
		assert.equal(worktreesFolderOf("C:/shop"), "C:/shop.worktrees");
	});

	it("makes one folder name of a branch", () => {
		assert.equal(folderOfBranch("feature/login"), "feature-login");
		assert.equal(folderOfBranch("fix/$(rm -rf)`x`"), "fix-rm-rfx");
		assert.equal(folderOfBranch("../../etc"), "etc");
		assert.equal(folderOfBranch("日本"), "branch");
		assert.equal(folderOfBranch("a".repeat(300)).length, 100);
	});

	it("reads paths as git prints them", () => {
		assert.equal(baseName("/a/b/"), "b");
		assert.equal(parentOf("/a/b"), "/a");
		assert.equal(parentOf("/a"), "/");
		assert.equal(joinPath("/a/", "/b/", "", "c"), "/a/b/c");
		assert.equal(below("/a/b", "/a/b/c/d"), "c/d");
		assert.equal(below("/a/b", "/a/b"), "");
		assert.equal(below("/a/b", "/a/bc"), undefined);
	});
});

describe("what a person names", () => {
	it("is a branch, trimmed", () => {
		assert.equal(namedBranch(" feature/login "), "feature/login");
		assert.equal(namedBranch("refs/heads/feature/login"), "feature/login");
	});

	it("is no option, space, control character or pull request", () => {
		for (const text of ["", "  ", "-f", "--upload-pack=x", "refs/heads/-f", "a b", "a\nb", "a\u0000b", "#12", "12"])
			assert.equal(namedBranch(text), undefined, JSON.stringify(text));
	});
});
