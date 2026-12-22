import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { CommandPorts } from "../lib/ports.js";
import { INSTRUCTION_LINE, init, SETUP_PROMPT } from "./init.js";
import {
	GUARD_START,
	mergePrePushHook,
	resolveHooksDir,
	SHIM_SCRIPT,
} from "./push-gate.js";

async function run(options: {
	isTTY: boolean;
	agent?: boolean;
	installed?: string[];
	repo?: Map<string, string>;
	hooksPath?: string;
}) {
	const repo = options.repo ?? new Map<string, string>();
	const gitConfig = new Map<string, string>();
	let out = "";
	await init({
		cwd: "/repo",
		isTTY: options.isTTY,
		isAgent: async () => options.agent ?? false,
		onPath: async (bin: string) => options.installed?.includes(bin) ?? false,
		print: (line: string) => {
			out += `${line}\n`;
		},
		platform: {
			homedir: () => "/home/tester",
		},
		git: {
			repositoryRoot: async () => "/repo",
			isIgnored: async () => false,
			setLocalConfig: (key: string, value: string) => {
				gitConfig.set(key, value);
				return Promise.resolve();
			},
			getConfig: async (key: string) =>
				key === "core.hooksPath" ? options.hooksPath : gitConfig.get(key),
			commonDir: async () => "/repo/.git",
		},
		files: {
			packagedSkill: async () => "skill",
			readFile: (path: string) =>
				repo.has(path)
					? Promise.resolve(repo.get(path))
					: Promise.reject(
							Object.assign(new Error("missing"), { code: "ENOENT" }),
						),
			writeText: (path: string, text: string) =>
				Promise.resolve(repo.set(path, text)),
			writeExecutable: (path: string, text: string) =>
				Promise.resolve(repo.set(path, text)),
		},
	} as unknown as CommandPorts);
	return { out, repo, gitConfig };
}

describe("init", () => {
	test("gives a person a command for each installed agent CLI", async () => {
		const { out } = await run({ isTTY: true, installed: ["gemini", "claude"] });
		expect(out).toContain(`claude "${SETUP_PROMPT}"`);
		expect(out).toContain(`gemini -i "${SETUP_PROMPT}"`);
		expect(out).not.toContain("codex");
	});

	test("gives a person the prompt to paste when no agent CLI is found", async () => {
		const { out } = await run({ isTTY: true });
		expect(out).toContain("paste this");
	});

	test.each([{ isTTY: false }, { isTTY: true, agent: true }])(
		"instructs an agent directly: %o",
		async (options) => {
			const { out } = await run({ ...options, installed: ["claude"] });
			expect(out).toContain(`do this now:\n${SETUP_PROMPT}`);
			expect(out).not.toContain('claude "');
		},
	);

	test("configures push gate git settings, shim, and pre-push guard", async () => {
		const { repo, gitConfig } = await run({ isTTY: false });
		expect(gitConfig.get("remote.lapdog.url")).toBe("lapdog::origin");
		expect(gitConfig.get("remote.lapdog.skipFetchAll")).toBe("true");
		expect(gitConfig.get("remote.pushDefault")).toBe("lapdog");
		expect(repo.get("/home/tester/.local/bin/git-remote-lapdog")).toBe(
			SHIM_SCRIPT,
		);
		expect(repo.get("/repo/.git/hooks/pre-push")).toContain(GUARD_START);
	});
});

describe("push gate hooks", () => {
	test("resolves default hooks dir, husky v9, relative, and global core.hooksPath", () => {
		expect(resolveHooksDir("/repo", ".git", undefined, "/home/u")).toBe(
			"/repo/.git/hooks",
		);
		expect(resolveHooksDir("/repo", ".git", ".husky/_", "/home/u")).toBe(
			"/repo/.husky",
		);
		expect(resolveHooksDir("/repo", ".git", ".lefthook", "/home/u")).toBe(
			"/repo/.lefthook",
		);
		expect(resolveHooksDir("/repo", ".git", "~/global-hooks", "/home/u")).toBe(
			"/home/u/global-hooks",
		);
	});

	test("merges pre-push guard without clobbering existing hook and stays idempotent", () => {
		const first = mergePrePushHook("#!/bin/sh\necho existing\n");
		expect(first.changed).toBe(true);
		expect(first.content.startsWith("#!/bin/sh\n")).toBe(true);
		expect(first.content).toContain(GUARD_START);
		expect(first.content).toContain("echo existing");

		const second = mergePrePushHook(first.content);
		expect(second.changed).toBe(false);
		expect(second.content).toBe(first.content);
	});
});

describe("init agent instructions", () => {
	const agents = join("/repo", "AGENTS.md");
	const claude = join("/repo", "CLAUDE.md");
	const initIn = async (start: Record<string, string>) => {
		const repo = new Map(Object.entries(start));
		const { out } = await run({ isTTY: true, repo });
		const updated = out.match(/^updated .*$/gm) ?? [];
		return { repo, updated };
	};

	test("creates AGENTS.md and leaves a missing CLAUDE.md alone", async () => {
		const { repo, updated } = await initIn({});
		expect(repo.get(agents)).toBe(`${INSTRUCTION_LINE}\n`);
		expect(repo.has(claude)).toBe(false);
		expect(updated).toEqual(["updated AGENTS.md"]);
	});

	test.each([
		["# Rules\n", `# Rules\n\n${INSTRUCTION_LINE}\n`],
		["# Rules", `# Rules\n\n${INSTRUCTION_LINE}\n`],
		["# Rules\r\n", `# Rules\r\n\r\n${INSTRUCTION_LINE}\r\n`],
	])("appends to %j after a blank line", async (before, after) => {
		const { repo, updated } = await initIn({
			[agents]: before,
			[claude]: before,
		});
		expect(repo.get(agents)).toBe(after);
		expect(repo.get(claude)).toBe(after);
		expect(updated).toEqual(["updated AGENTS.md", "updated CLAUDE.md"]);
	});

	test("changes nothing on a rerun", async () => {
		const first = await initIn({ [claude]: "# Claude\n" });
		const second = await initIn(Object.fromEntries(first.repo));
		expect(second.repo).toEqual(first.repo);
		expect(second.updated).toEqual([]);
	});

	test("keeps a line the user reworded", async () => {
		const text =
			"Run `lapdog-ci checks`\nafter commits: .agents/skills/lapdog-ci/SKILL.md\n";
		const { repo, updated } = await initIn({ [agents]: text });
		expect(repo.get(agents)).toBe(text);
		expect(updated).toEqual([]);
	});

	test.each(["@AGENTS.md\n", "Rules: @./AGENTS.md\n"])(
		"leaves a CLAUDE.md that imports AGENTS.md: %j",
		async (text) => {
			const { repo, updated } = await initIn({ [claude]: text });
			expect(repo.get(claude)).toBe(text);
			expect(updated).toEqual(["updated AGENTS.md"]);
		},
	);

	test("appends to a CLAUDE.md that only mentions AGENTS.md", async () => {
		const { repo } = await initIn({ [claude]: "See `@AGENTS.md`.\n" });
		expect(repo.get(claude)).toContain(INSTRUCTION_LINE);
	});
});
