import { errorMessage } from "../lib/clis/process.js";
import type { CommandPorts } from "../lib/ports.js";
import type { Options as CheckOptions } from "./preflight.js";
import {
	decidePushCheck,
	formatPushReply,
	parseHelperLine,
	parsePushOption,
	parsePushRefspec,
} from "./remote-helper-protocol.js";
import { runChecks } from "./run.js";

export type HelperIO = {
	lines: AsyncIterable<string> | Iterable<string>;
	write: (text: string) => void;
};

export type HelperRunChecks = (
	options: CheckOptions & { noLock?: boolean },
	ports: CommandPorts,
) => Promise<number | undefined>;

type BatchOptions = {
	force: boolean;
	noUpload: boolean;
	noLock: boolean;
	only?: string[];
};

async function resolveDefaultBranch(
	realRemote: string,
	ports: CommandPorts,
): Promise<string | undefined> {
	const local = await ports.git.remoteHeadBranch(realRemote, ports.cwd);
	if (local) return local;
	return ports.git.remoteDefaultBranch(ports.cwd).catch(() => "main");
}

function applyOption(
	name: string,
	value: string,
	options: BatchOptions,
): boolean {
	if (name !== "push-option") return false;
	const option = parsePushOption(value);
	if (option.kind === "force") options.force = true;
	else if (option.kind === "no-upload") options.noUpload = true;
	else if (option.kind === "no-lock") options.noLock = true;
	else if (option.kind === "only") options.only = option.names;
	else return false;
	return true;
}

async function handlePushSpec(
	realRemote: string,
	spec: string,
	options: BatchOptions,
	ports: CommandPorts,
	executeChecks: HelperRunChecks,
): Promise<string> {
	const refspec = parsePushRefspec(spec);
	if (refspec.force) {
		return formatPushReply(refspec.dst, {
			ok: false,
			message: "force pushes are not supported by lapdog",
		});
	}

	const pushed = await ports.git.pushRefspec(
		realRemote,
		spec,
		ports.cwd,
		ports.signal,
	);
	if (pushed.code !== 0) {
		return formatPushReply(refspec.dst, {
			ok: false,
			message: `push to ${realRemote} failed`,
		});
	}

	const defaultBranch = await resolveDefaultBranch(realRemote, ports);
	const [headSha, pushedSha, dirtyStatus] = await Promise.all([
		ports.git.headCommit(ports.cwd).catch(() => undefined),
		refspec.src.length > 0
			? ports.git.resolveCommit(ports.cwd, refspec.src).catch(() => undefined)
			: Promise.resolve(undefined),
		ports.git.workingTreeStatus(ports.cwd).catch(() => ""),
	]);
	const decision = decidePushCheck({
		refspec,
		defaultBranch,
		headSha,
		pushedSha,
		dirty: dirtyStatus.length > 0,
	});

	if (decision.action === "skip") {
		if (decision.message) ports.log(decision.message);
		return formatPushReply(refspec.dst, { ok: true });
	}
	if (decision.action === "refuse") {
		return formatPushReply(refspec.dst, {
			ok: false,
			message: decision.reason,
		});
	}

	try {
		const exitCode = await executeChecks({ ...options, noPush: true }, ports);
		return (exitCode ?? 0) === 0
			? formatPushReply(refspec.dst, { ok: true })
			: formatPushReply(refspec.dst, {
					ok: false,
					message: "pushed; lapdog Checks failed",
				});
	} catch (error) {
		ports.log(errorMessage(error));
		return formatPushReply(refspec.dst, {
			ok: false,
			message: "pushed; lapdog Checks failed",
		});
	}
}

export async function runRemoteHelper(
	realRemote: string,
	io: HelperIO,
	ports: CommandPorts,
	executeChecks: HelperRunChecks = (options, p) => runChecks(options, p),
): Promise<void> {
	let pushes: string[] = [];
	const options: BatchOptions = {
		force: false,
		noUpload: false,
		noLock: false,
	};

	for await (const rawLine of io.lines) {
		const command = parseHelperLine(rawLine);
		if (command.kind === "capabilities") {
			io.write("push\noption\n\n");
		} else if (command.kind === "list") {
			// Report no remote refs so Git always asks us to push, allowing
			// re-pushes of an already-pushed commit to rerun Checks.
			io.write("\n");
		} else if (command.kind === "option") {
			const accepted = applyOption(command.name, command.value, options);
			io.write(accepted ? "ok\n" : "unsupported\n");
		} else if (command.kind === "push") {
			pushes.push(command.spec);
		} else if (command.kind === "blank") {
			if (pushes.length === 0) return;
			for (const spec of pushes) {
				const reply = await handlePushSpec(
					realRemote,
					spec,
					options,
					ports,
					executeChecks,
				);
				io.write(`${reply}\n`);
			}
			io.write("\n");
			pushes = [];
		}
	}
}
