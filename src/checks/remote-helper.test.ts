import { describe, expect, test, vi } from "vitest";
import type { CommandPorts } from "../lib/ports.js";
import { runRemoteHelper } from "./remote-helper.js";

function linesOf(lines: string[]) {
	return lines;
}

function makePorts(overrides?: {
	pushCode?: number;
	defaultBranch?: string;
	headSha?: string;
	pushedSha?: string;
	dirty?: string;
}) {
	const sha = "1111111111111111111111111111111111111111";
	const logs: string[] = [];
	const pushRefspec = vi.fn(async () => ({
		code: overrides?.pushCode ?? 0,
		stderr: "",
	}));
	const ports = {
		cwd: "/repo",
		signal: new AbortController().signal,
		log: (msg: string) => logs.push(msg),
		git: {
			pushRefspec,
			remoteHeadBranch: async () => overrides?.defaultBranch ?? "main",
			remoteDefaultBranch: async () => overrides?.defaultBranch ?? "main",
			headCommit: async () => overrides?.headSha ?? sha,
			resolveCommit: async () => overrides?.pushedSha ?? sha,
			workingTreeStatus: async () => overrides?.dirty ?? "",
		},
	} as unknown as CommandPorts;
	return { ports, logs, pushRefspec };
}

describe("runRemoteHelper", () => {
	test("pushes and runs Checks on a feature branch, forwarding push options", async () => {
		const { ports, pushRefspec } = makePorts();
		const executeChecks = vi.fn(async () => 0);
		let out = "";
		await runRemoteHelper(
			"origin",
			{
				lines: linesOf([
					"capabilities",
					"option push-option only=lint,unit",
					"option push-option force",
					"option push-option no-lock",
					"option verbosity 1",
					"list for-push",
					"push refs/heads/feat:refs/heads/feat",
					"",
				]),
				write: (text) => {
					out += text;
				},
			},
			ports,
			executeChecks,
		);
		expect(pushRefspec).toHaveBeenCalledWith(
			"origin",
			"refs/heads/feat:refs/heads/feat",
			"/repo",
			ports.signal,
		);
		expect(executeChecks).toHaveBeenCalledWith(
			{
				force: true,
				only: ["lint", "unit"],
				noPush: true,
				noUpload: false,
				noLock: true,
			},
			ports,
		);
		expect(out).toBe(
			"push\noption\n\nok\nok\nok\nunsupported\n\nok refs/heads/feat\n\n",
		);
	});

	test("reports error when Checks fail after pushing", async () => {
		const { ports } = makePorts();
		const executeChecks = vi.fn(async () => 1);
		let out = "";
		await runRemoteHelper(
			"origin",
			{
				lines: linesOf(["push refs/heads/feat:refs/heads/feat", ""]),
				write: (text) => {
					out += text;
				},
			},
			ports,
			executeChecks,
		);
		expect(out).toBe("error refs/heads/feat pushed; lapdog Checks failed\n\n");
	});

	test("skips Checks on main", async () => {
		const { ports, pushRefspec } = makePorts({ defaultBranch: "main" });
		const executeChecks = vi.fn(async () => 0);
		let out = "";
		await runRemoteHelper(
			"origin",
			{
				lines: linesOf(["push refs/heads/main:refs/heads/main", ""]),
				write: (text) => {
					out += text;
				},
			},
			ports,
			executeChecks,
		);
		expect(pushRefspec).toHaveBeenCalledTimes(1);
		expect(executeChecks).not.toHaveBeenCalled();
		expect(out).toBe("ok refs/heads/main\n\n");
	});

	test("refuses force pushes without pushing to origin", async () => {
		const { ports, pushRefspec } = makePorts();
		const executeChecks = vi.fn(async () => 0);
		let out = "";
		await runRemoteHelper(
			"origin",
			{
				lines: linesOf(["push +refs/heads/feat:refs/heads/feat", ""]),
				write: (text) => {
					out += text;
				},
			},
			ports,
			executeChecks,
		);
		expect(pushRefspec).not.toHaveBeenCalled();
		expect(executeChecks).not.toHaveBeenCalled();
		expect(out).toBe(
			"error refs/heads/feat force pushes are not supported by lapdog\n\n",
		);
	});

	test("reports push failure without running Checks", async () => {
		const { ports } = makePorts({ pushCode: 1 });
		const executeChecks = vi.fn(async () => 0);
		let out = "";
		await runRemoteHelper(
			"origin",
			{
				lines: linesOf(["push refs/heads/feat:refs/heads/feat", ""]),
				write: (text) => {
					out += text;
				},
			},
			ports,
			executeChecks,
		);
		expect(executeChecks).not.toHaveBeenCalled();
		expect(out).toBe("error refs/heads/feat push to origin failed\n\n");
	});
});
