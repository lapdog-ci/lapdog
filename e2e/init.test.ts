import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

const bin = join(process.cwd(), "bin/lapdog.js");

test("init installs the skill, push gate, writes no config, and instructs a caller with no terminal", () => {
	const root = mkdtempSync(join(tmpdir(), "lapdog-init-"));
	const shimDir = mkdtempSync(join(tmpdir(), "lapdog-shim-"));
	onTestFinished(() => {
		rmSync(root, { recursive: true, force: true });
		rmSync(shimDir, { recursive: true, force: true });
	});
	execFileSync("git", ["init", "-q"], { cwd: root });

	const init = () =>
		spawnSync(process.execPath, [bin, "init"], {
			cwd: root,
			env: { ...process.env, LAPDOG_SHIM_DIR: shimDir },
			encoding: "utf8",
		});
	const result = init();

	expect(result.status, result.stderr).toBe(0);
	expect(result.stdout).toContain("Next, do this now:");
	expect(existsSync(join(root, "lapdog.yml"))).toBe(false);
	const skill = readFileSync("skills/lapdog-ci/SKILL.md", "utf8");
	for (const dir of [".claude", ".agents"]) {
		expect(
			readFileSync(join(root, dir, "skills/lapdog-ci/SKILL.md"), "utf8"),
		).toBe(skill);
	}
	const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
	expect(agents).toContain("git push");
	expect(
		execFileSync("git", ["config", "--local", "--get", "remote.lapdog.url"], {
			cwd: root,
			encoding: "utf8",
		}).trim(),
	).toBe("lapdog::origin");
	expect(
		execFileSync("git", ["config", "--local", "--get", "remote.pushDefault"], {
			cwd: root,
			encoding: "utf8",
		}).trim(),
	).toBe("lapdog");
	expect(existsSync(join(shimDir, "git-remote-lapdog"))).toBe(true);
	expect(existsSync(join(root, ".git/hooks/pre-push"))).toBe(true);
	expect(init().stdout).not.toContain("updated");
	expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(agents);
});
