export type HelperCommand =
	| { kind: "capabilities" }
	| { kind: "list" }
	| { kind: "option"; name: string; value: string }
	| { kind: "push"; spec: string }
	| { kind: "blank" }
	| { kind: "unknown"; line: string };

export type PushOption =
	| { kind: "only"; names: string[] }
	| { kind: "force" }
	| { kind: "no-upload" }
	| { kind: "no-lock" }
	| { kind: "unsupported" };

export type PushRefspec = {
	force: boolean;
	src: string;
	dst: string;
};

export type PushCheckDecision =
	| { action: "run" }
	| { action: "refuse"; reason: string }
	| { action: "skip"; reason: string; message?: string };

export function parseHelperLine(line: string): HelperCommand {
	if (line === "") return { kind: "blank" };
	if (line === "capabilities") return { kind: "capabilities" };
	if (line === "list" || line === "list for-push") return { kind: "list" };
	if (line.startsWith("push ")) {
		return { kind: "push", spec: line.slice("push ".length) };
	}
	if (line.startsWith("option ")) {
		const rest = line.slice("option ".length);
		const space = rest.indexOf(" ");
		if (space === -1) return { kind: "option", name: rest, value: "" };
		return {
			kind: "option",
			name: rest.slice(0, space),
			value: rest.slice(space + 1),
		};
	}
	return { kind: "unknown", line };
}

export function parsePushOption(value: string): PushOption {
	if (value === "force") return { kind: "force" };
	if (value === "no-upload") return { kind: "no-upload" };
	if (value === "no-lock") return { kind: "no-lock" };
	if (value.startsWith("only=")) {
		const names = value
			.slice("only=".length)
			.split(",")
			.map((name) => name.trim())
			.filter((name) => name.length > 0);
		if (names.length > 0) return { kind: "only", names };
	}
	return { kind: "unsupported" };
}

export function parsePushRefspec(spec: string): PushRefspec {
	const force = spec.startsWith("+");
	const body = force ? spec.slice(1) : spec;
	const colon = body.indexOf(":");
	if (colon === -1) return { force, src: body, dst: body };
	return {
		force,
		src: body.slice(0, colon),
		dst: body.slice(colon + 1),
	};
}

export function decidePushCheck(input: {
	refspec: PushRefspec;
	defaultBranch?: string;
	headSha?: string;
	pushedSha?: string;
	dirty: boolean;
}): PushCheckDecision {
	const { refspec, defaultBranch, headSha, pushedSha, dirty } = input;
	if (refspec.force) {
		return {
			action: "refuse",
			reason: "force pushes are not supported by lapdog",
		};
	}
	if (refspec.src.length === 0) {
		return { action: "skip", reason: "deletion" };
	}
	if (!refspec.dst.startsWith("refs/heads/")) {
		return { action: "skip", reason: "non-branch" };
	}
	if (defaultBranch && refspec.dst === `refs/heads/${defaultBranch}`) {
		return { action: "skip", reason: "default-branch" };
	}
	if (!(pushedSha && headSha) || pushedSha !== headSha) {
		return {
			action: "skip",
			reason: "not-head",
			message: `lapdog: pushed ${refspec.src} is not this worktree's HEAD; not running Checks`,
		};
	}
	if (dirty) {
		return {
			action: "skip",
			reason: "dirty-tree",
			message:
				"lapdog: working tree has uncommitted changes; not running Checks",
		};
	}
	return { action: "run" };
}

export function formatPushReply(
	dst: string,
	result: { ok: true } | { ok: false; message: string },
): string {
	return result.ok ? `ok ${dst}` : `error ${dst} ${result.message}`;
}
