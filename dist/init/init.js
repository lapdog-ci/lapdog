import { join } from "node:path";
import { AGENT_CLIS } from "./agent-clis.js";
import { installPushGate } from "./push-gate.js";
/** Claude Code reads .claude; Codex and other agents read .agents. */
const SKILL_PATHS = [
    ".claude/skills/lapdog-ci/SKILL.md",
    ".agents/skills/lapdog-ci/SKILL.md",
];
// No quotes, backticks or $: it is pasted inside double quotes in any shell.
export const SETUP_PROMPT = "Set up lapdog in this repository by reading .agents/skills/lapdog-ci/SKILL.md and following its Set up a repo steps.";
export const INSTRUCTION_LINE = "After each commit on a PR branch, run `git push` so lapdog runs the Checks and posts Commit Statuses (or run the Checks directly with `pnpm exec lapdog-ci checks`, or `npx --no -- lapdog-ci checks` with npm; if lapdog-ci is missing, install the repo's dependencies first); see `.agents/skills/lapdog-ci/SKILL.md`.";
// AGENTS.md first: a CLAUDE.md that links to it then already has the line.
const INSTRUCTION_FILES = [
    { name: "AGENTS.md", create: true },
    // Claude Code reads only this one, which may pull AGENTS.md in with an import.
    { name: "CLAUDE.md", create: false, imports: /(^|\s)@(\.\/)?AGENTS\.md\b/ },
];
// Matched loosely, so a reworded or rewrapped line is not added a second time.
const hasInstruction = (text) => (text.includes("lapdog-ci checks") || text.includes("git push")) &&
    text.includes(".agents/skills/lapdog-ci/SKILL.md");
async function addInstruction(root, { files, print }) {
    for (const { name, create, imports } of INSTRUCTION_FILES) {
        const path = join(root, name);
        const text = await files.readFile(path, "utf8").catch((error) => {
            if (error.code === "ENOENT")
                return undefined;
            throw error;
        });
        if (text === undefined && !create)
            continue;
        if (text && (hasInstruction(text) || imports?.test(text)))
            continue;
        const eol = text?.includes("\r\n") ? "\r\n" : "\n";
        const gap = text ? (text.endsWith("\n") ? eol : eol + eol) : "";
        await files.writeText(path, `${text ?? ""}${gap}${INSTRUCTION_LINE}${eol}`);
        print(`updated ${name}`);
    }
}
async function installSkill(root, { files, git, print }) {
    const skill = await files.packagedSkill();
    for (const path of SKILL_PATHS) {
        await files.writeText(join(root, path), skill);
        const ignored = (await git.isIgnored(path, root))
            ? " (ignored by git; allow it to share it)"
            : "";
        print(`installed ${path}${ignored}`);
    }
}
/** What a person in a shell is told: a command for each agent they have. */
async function handOff(ports) {
    const found = [];
    for (const cli of AGENT_CLIS) {
        if (await ports.onPath(cli.bin))
            found.push(cli);
    }
    if (found.length === 0) {
        return `Next, paste this into your coding agent:

  ${SETUP_PROMPT}`;
    }
    const commands = found.map((cli) => `  ${cli.command(SETUP_PROMPT)}`);
    return `Next, have a coding agent write lapdog.yml. Copy one of these:

${commands.join("\n\n")}`;
}
// lapdog.yml is left to an agent: choosing Checks takes reading the repository, not rules.
export async function init(ports) {
    const root = await ports.git.repositoryRoot(ports.cwd).catch(() => {
        throw new Error("error: not a git repository; run git init first");
    });
    await installSkill(root, ports);
    await addInstruction(root, ports);
    await installPushGate(root, ports);
    // No terminal means a program is reading, even an agent nothing else recognizes.
    const agent = !ports.isTTY || (await ports.isAgent());
    ports.print(agent
        ? `\nNext, do this now:\n${SETUP_PROMPT}`
        : `\n${await handOff(ports)}`);
}
