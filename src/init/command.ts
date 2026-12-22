import type { Command } from "commander";
import { invoke } from "../lib/invoke.js";

export function configureInit(command: Command): void {
	command
		.description("Set up lapdog in this repository")
		.addHelpText(
			"after",
			`
Installs the lapdog skill for Claude Code, Codex, and other coding agents,
adds one line to AGENTS.md (and CLAUDE.md, if needed), and configures the
git push gate (remote.pushDefault=lapdog, the git-remote-lapdog shim, and the
pre-push guard). An agent then writes lapdog.yml: in a terminal, init prints a
command for each agent CLI it finds.

Example:
  lapdog-ci init`,
		)
		.action(() =>
			invoke(async (ports) => {
				const { init } = await import("./init.js");
				await init(ports);
			}),
		);
}
