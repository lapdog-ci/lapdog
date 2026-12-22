import { describe, expect, test } from "vitest";
import {
	decidePushCheck,
	formatPushReply,
	parseHelperLine,
	parsePushOption,
	parsePushRefspec,
} from "./remote-helper-protocol.js";

describe("parseHelperLine", () => {
	test.each([
		["", { kind: "blank" }],
		["capabilities", { kind: "capabilities" }],
		["list", { kind: "list" }],
		["list for-push", { kind: "list" }],
		[
			"push refs/heads/feat:refs/heads/feat",
			{ kind: "push", spec: "refs/heads/feat:refs/heads/feat" },
		],
		[
			"option push-option only=lint,unit",
			{ kind: "option", name: "push-option", value: "only=lint,unit" },
		],
		["option verbosity 1", { kind: "option", name: "verbosity", value: "1" }],
		["option bare", { kind: "option", name: "bare", value: "" }],
		["something-else", { kind: "unknown", line: "something-else" }],
	])("parses %j", (line, expected) => {
		expect(parseHelperLine(line)).toEqual(expected);
	});
});

describe("parsePushOption", () => {
	test.each([
		["force", { kind: "force" }],
		["no-upload", { kind: "no-upload" }],
		["no-lock", { kind: "no-lock" }],
		["only=lint", { kind: "only", names: ["lint"] }],
		["only=lint, unit ", { kind: "only", names: ["lint", "unit"] }],
		["only=", { kind: "unsupported" }],
		["only= , ", { kind: "unsupported" }],
		["unknown=1", { kind: "unsupported" }],
	])("parses %j", (value, expected) => {
		expect(parsePushOption(value)).toEqual(expected);
	});
});

describe("parsePushRefspec", () => {
	test.each([
		[
			"refs/heads/feat:refs/heads/feat",
			{ force: false, src: "refs/heads/feat", dst: "refs/heads/feat" },
		],
		[
			"+refs/heads/feat:refs/heads/feat",
			{ force: true, src: "refs/heads/feat", dst: "refs/heads/feat" },
		],
		[":refs/heads/feat", { force: false, src: "", dst: "refs/heads/feat" }],
		[
			"refs/heads/feat",
			{ force: false, src: "refs/heads/feat", dst: "refs/heads/feat" },
		],
	])("parses %j", (spec, expected) => {
		expect(parsePushRefspec(spec)).toEqual(expected);
	});
});

describe("decidePushCheck", () => {
	const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
	const otherSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

	test("runs Checks on a clean feature branch at HEAD", () => {
		expect(
			decidePushCheck({
				refspec: parsePushRefspec("refs/heads/feat:refs/heads/feat"),
				defaultBranch: "main",
				headSha: sha,
				pushedSha: sha,
				dirty: false,
			}),
		).toEqual({ action: "run" });
	});

	test("refuses force pushes", () => {
		expect(
			decidePushCheck({
				refspec: parsePushRefspec("+refs/heads/feat:refs/heads/feat"),
				defaultBranch: "main",
				headSha: sha,
				pushedSha: sha,
				dirty: false,
			}),
		).toEqual({
			action: "refuse",
			reason: "force pushes are not supported by lapdog",
		});
	});

	test("skips deletions", () => {
		expect(
			decidePushCheck({
				refspec: parsePushRefspec(":refs/heads/feat"),
				defaultBranch: "main",
				headSha: sha,
				dirty: false,
			}),
		).toEqual({ action: "skip", reason: "deletion" });
	});

	test("skips tags and non-branch refs", () => {
		expect(
			decidePushCheck({
				refspec: parsePushRefspec("refs/tags/v1.0.0:refs/tags/v1.0.0"),
				defaultBranch: "main",
				headSha: sha,
				pushedSha: sha,
				dirty: false,
			}),
		).toEqual({ action: "skip", reason: "non-branch" });
	});

	test("skips the default branch", () => {
		expect(
			decidePushCheck({
				refspec: parsePushRefspec("refs/heads/main:refs/heads/main"),
				defaultBranch: "main",
				headSha: sha,
				pushedSha: sha,
				dirty: false,
			}),
		).toEqual({ action: "skip", reason: "default-branch" });
	});

	test("skips when pushed commit is not HEAD", () => {
		const decision = decidePushCheck({
			refspec: parsePushRefspec("refs/heads/other:refs/heads/other"),
			defaultBranch: "main",
			headSha: sha,
			pushedSha: otherSha,
			dirty: false,
		});
		expect(decision.action).toBe("skip");
		if (decision.action === "skip") {
			expect(decision.reason).toBe("not-head");
			expect(decision.message).toContain("not this worktree's HEAD");
		}
	});

	test("skips when working tree is dirty", () => {
		const decision = decidePushCheck({
			refspec: parsePushRefspec("refs/heads/feat:refs/heads/feat"),
			defaultBranch: "main",
			headSha: sha,
			pushedSha: sha,
			dirty: true,
		});
		expect(decision.action).toBe("skip");
		if (decision.action === "skip") {
			expect(decision.reason).toBe("dirty-tree");
			expect(decision.message).toContain("uncommitted changes");
		}
	});
});

describe("push reply formatting", () => {
	test("formats ok and error replies", () => {
		expect(formatPushReply("refs/heads/feat", { ok: true })).toBe(
			"ok refs/heads/feat",
		);
		expect(
			formatPushReply("refs/heads/feat", {
				ok: false,
				message: "pushed; lapdog Checks failed",
			}),
		).toBe("error refs/heads/feat pushed; lapdog Checks failed");
	});
});
