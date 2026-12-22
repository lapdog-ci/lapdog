import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { BIN, git, makeRepo, readIfPresent } from "./cli-helpers.js";

const HELPER_BIN = join(process.cwd(), "bin/git-remote-lapdog.js");

async function setupPushGateRepo(
	config = "checks:\n  - name: unit\n    command: echo unit-ok\n",
) {
	const repo = await makeRepo(config, "main");
	const shimDir = mkdtempSync(join(tmpdir(), "lapdog-shim-"));
	onTestFinished(() => {
		rmSync(repo.dir, { recursive: true, force: true });
		rmSync(repo.remote, { recursive: true, force: true });
		rmSync(repo.fakeBin, { recursive: true, force: true });
		rmSync(shimDir, { recursive: true, force: true });
	});

	// Push initial main and set refs/remotes/origin/HEAD before enabling the gate.
	git(["push", "-u", "origin", "main"], repo.dir);
	git(["remote", "set-head", "origin", "main"], repo.dir);

	const initResult = spawnSync(process.execPath, [BIN, "init"], {
		cwd: repo.dir,
		env: { ...process.env, LAPDOG_SHIM_DIR: shimDir },
		encoding: "utf8",
	});
	expect(initResult.status, initResult.stderr).toBe(0);

	// Commit the files init added on main so the tree is clean before branching.
	git(["add", "."], repo.dir);
	git(["commit", "-qm", "init lapdog"], repo.dir);
	git(["push", "origin", "main"], repo.dir, { LAPDOG_ALLOW_ORIGIN_PUSH: "1" });

	const env = (extra: NodeJS.ProcessEnv = {}) => ({
		...process.env,
		PATH: `${shimDir}:${repo.fakeBin}:${process.env.PATH}`,
		LAPDOG_REMOTE_HELPER: HELPER_BIN,
		LAPDOG_LOCK: repo.lock,
		...extra,
	});

	const push = (
		args: string[] = [],
		cwd = repo.dir,
		extraEnv: NodeJS.ProcessEnv = {},
	) =>
		spawnSync("git", ["push", ...args], {
			cwd,
			env: env(extraEnv),
			encoding: "utf8",
			timeout: 15_000,
		});

	return { repo, shimDir, env, push };
}

test("Checks pass: plain git push exits 0, commit lands on origin, and statuses post", async () => {
	const { repo, push } = await setupPushGateRepo();
	const postLog = join(repo.fakeBin, "posts.log");
	git(["switch", "-c", "feat/pass"], repo.dir);
	writeFileSync(join(repo.dir, "a.txt"), "hello\n");
	git(["add", "a.txt"], repo.dir);
	git(["commit", "-qm", "add a"], repo.dir);
	const sha = git(["rev-parse", "HEAD"], repo.dir);

	const result = push([], repo.dir, { GH_POST_LOG: postLog });
	expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
	expect(git(["rev-parse", "refs/heads/feat/pass"], repo.remote)).toBe(sha);
	const posts = await readIfPresent(postLog);
	expect(posts).toContain(`statuses/${sha}`);
	expect(posts).toContain("state=success");
});

test("Check fails: plain git push exits 1, commit is still on origin, and failure is printed", async () => {
	const { repo, push } = await setupPushGateRepo(
		"checks:\n  - name: unit\n    command: echo boom-failure && exit 1\n",
	);
	git(["switch", "-c", "feat/fail"], repo.dir);
	writeFileSync(join(repo.dir, "b.txt"), "broken\n");
	git(["add", "b.txt"], repo.dir);
	git(["commit", "-qm", "break unit"], repo.dir);
	const sha = git(["rev-parse", "HEAD"], repo.dir);

	const result = push();
	expect(result.status).toBe(1);
	expect(git(["rev-parse", "refs/heads/feat/fail"], repo.remote)).toBe(sha);
	expect(result.stderr).toContain("boom-failure");
	expect(result.stderr).toContain("lapdog Checks failed");
});

test("pushing main runs no Checks and exits 0", async () => {
	const { repo, push } = await setupPushGateRepo(
		"checks:\n  - name: unit\n    command: exit 1\n",
	);
	const postLog = join(repo.fakeBin, "posts.log");
	writeFileSync(join(repo.dir, "main.txt"), "main change\n");
	git(["add", "main.txt"], repo.dir);
	git(["commit", "-qm", "main commit"], repo.dir);
	const sha = git(["rev-parse", "HEAD"], repo.dir);

	const result = push([], repo.dir, { GH_POST_LOG: postLog });
	expect(result.status, result.stderr).toBe(0);
	expect(git(["rev-parse", "refs/heads/main"], repo.remote)).toBe(sha);
	expect(await readIfPresent(postLog)).toBe("");
});

test("works from a linked worktree", async () => {
	const { repo, push } = await setupPushGateRepo();
	const wt = mkdtempSync(join(tmpdir(), "lapdog-wt-"));
	onTestFinished(() => rmSync(wt, { recursive: true, force: true }));
	git(["worktree", "add", "-b", "feat/wt", wt], repo.dir);

	writeFileSync(join(wt, "wt.txt"), "from worktree\n");
	git(["add", "wt.txt"], wt);
	git(["commit", "-qm", "worktree commit"], wt);
	const sha = git(["rev-parse", "HEAD"], wt);

	const result = push([], wt);
	expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
	expect(git(["rev-parse", "refs/heads/feat/wt"], repo.remote)).toBe(sha);
});

test("git push origin on a feature branch is refused with the right command", async () => {
	const { repo, push } = await setupPushGateRepo();
	git(["switch", "-c", "feat/direct"], repo.dir);
	writeFileSync(join(repo.dir, "c.txt"), "direct\n");
	git(["add", "c.txt"], repo.dir);
	git(["commit", "-qm", "direct push"], repo.dir);

	const result = push(["origin", "feat/direct"]);
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("git push");
	expect(result.stderr).toContain("git push lapdog");
});

test("pre-push guard works when core.hooksPath is set", async () => {
	const repo = await makeRepo(
		"checks:\n  - name: unit\n    command: echo ok\n",
		"main",
	);
	const shimDir = mkdtempSync(join(tmpdir(), "lapdog-shim-"));
	const customHooks = mkdtempSync(join(tmpdir(), "lapdog-hooks-"));
	onTestFinished(() => {
		rmSync(repo.dir, { recursive: true, force: true });
		rmSync(repo.remote, { recursive: true, force: true });
		rmSync(repo.fakeBin, { recursive: true, force: true });
		rmSync(shimDir, { recursive: true, force: true });
		rmSync(customHooks, { recursive: true, force: true });
	});

	git(["push", "-u", "origin", "main"], repo.dir);
	git(["remote", "set-head", "origin", "main"], repo.dir);
	git(["config", "--local", "core.hooksPath", customHooks], repo.dir);

	const initResult = spawnSync(process.execPath, [BIN, "init"], {
		cwd: repo.dir,
		env: { ...process.env, LAPDOG_SHIM_DIR: shimDir },
		encoding: "utf8",
	});
	expect(initResult.status, initResult.stderr).toBe(0);

	git(["switch", "-c", "feat/hooks-path"], repo.dir);
	writeFileSync(join(repo.dir, "h.txt"), "hooks\n");
	git(["add", "."], repo.dir);
	git(["commit", "-qm", "hooks test"], repo.dir);

	const result = spawnSync("git", ["push", "origin", "feat/hooks-path"], {
		cwd: repo.dir,
		encoding: "utf8",
	});
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("git push");
});

test("force push is refused and push options rerun a single Check", async () => {
	const { repo, push } = await setupPushGateRepo(
		"checks:\n  - name: lint\n    command: echo lint-ran\n  - name: unit\n    command: echo unit-ran\n",
	);
	git(["switch", "-c", "feat/opts"], repo.dir);
	writeFileSync(join(repo.dir, "d.txt"), "opts\n");
	git(["add", "d.txt"], repo.dir);
	git(["commit", "-qm", "opts commit"], repo.dir);

	const forced = push(["-f"]);
	expect(forced.status).toBe(1);
	expect(forced.stderr).toContain("force pushes are not supported");

	const first = push();
	expect(first.status, first.stderr).toBe(0);

	const postLog = join(repo.fakeBin, "rerun-posts.log");
	const rerun = push(["-o", "only=lint", "-o", "force"], repo.dir, {
		GH_POST_LOG: postLog,
	});
	expect(rerun.status, rerun.stderr).toBe(0);
	const posts = await readIfPresent(postLog);
	expect(posts).toContain("context=lapdog/lint");
	expect(posts).not.toContain("context=lapdog/unit");
	expect(
		execFileSync("git", ["rev-parse", "refs/heads/feat/opts"], {
			cwd: repo.remote,
			encoding: "utf8",
		}).trim(),
	).toBe(git(["rev-parse", "HEAD"], repo.dir));
});
