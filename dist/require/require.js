import { join } from "node:path";
import { GATE_CONTEXT } from "../core/status.js";
import { commandStderr } from "../lib/clis/process.js";
import { repoSlug } from "../lib/repo-context.js";
import { RULESET_NAME, requireGate, UncoveredRulesetError } from "./ruleset.js";
export async function requireChecks(ports) {
    const repo = repoSlug(await ports.readGitHubRepo());
    const dir = await ports.files.mkdtemp(join(ports.platform.tmpdir(), "lapdog-require-"));
    try {
        const id = (await ports.gh.listRulesets(repo)).find(({ name }) => name === RULESET_NAME)?.id;
        const ruleset = requireGate(id === undefined ? undefined : await ports.gh.readRuleset(repo, id));
        if (ruleset) {
            const file = join(dir, "ruleset.json");
            await ports.files.writeFile(file, JSON.stringify(ruleset));
            await ports.gh.saveRuleset(repo, file, id);
        }
        ports.print(`${repo}'s default branch ${ruleset ? "now" : "already"} requires the ${GATE_CONTEXT} status, which passes only when every Check has passed`);
    }
    catch (error) {
        if (error instanceof UncoveredRulesetError)
            throw error;
        throw new Error(`error: could not update the ${RULESET_NAME} ruleset on ${repo}: ${commandStderr(error).trim()}\nYou need admin access; private repos also need a paid GitHub plan.`);
    }
    finally {
        await ports.files.rm(dir, { recursive: true, force: true });
    }
}
