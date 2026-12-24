import {
	type CheckOutcome,
	checkCompleted,
	checkFailed,
	describeCheck,
} from "./outcomes.js";

export type StatusPost = {
	context: string;
	state: "pending" | "success" | "failure" | "error";
	description: string;
	targetUrl?: string;
};

export const DEFAULT_STATUS_URL = "https://lapdog.globalunderdog.com/status";

export const STATUS_PREFIX = "lapdog/";

export function statusContext(name: string): string {
	return STATUS_PREFIX + name;
}

export function pendingStatus(name: string): StatusPost {
	return {
		context: statusContext(name),
		state: "pending",
		description: "running…",
	};
}

export function interruptedStatus(name: string): StatusPost {
	return {
		context: statusContext(name),
		state: "error",
		description: "interrupted",
	};
}

export function passedStatus(name: string, seconds: number): StatusPost {
	return {
		context: statusContext(name),
		state: "success",
		description: `passed in ${seconds}s`,
	};
}

export function failedStatus(
	name: string,
	seconds: number,
	reason: string,
): StatusPost {
	return {
		context: statusContext(name),
		state: "failure",
		description: `failed in ${seconds}s (${reason})`,
	};
}

export function checkStatus(name: string, outcome: CheckOutcome): StatusPost {
	if (outcome.status === "timed-out" && !outcome.incomplete)
		return failedStatus(name, Math.round(outcome.durationMs / 1000), "timeout");
	const state =
		outcome.status === "passed" || outcome.status === "path-skipped"
			? "success"
			: checkCompleted(outcome)
				? "failure"
				: "error";
	return {
		context: statusContext(name),
		state,
		description: describeCheck(outcome),
	};
}

// The one context a branch rule requires: Check names change, this doesn't.
export const GATE_CONTEXT = "lapdog";

/** Green only when there is at least one Check and every one has passed. */
export function gateStatus(
	names: readonly string[],
	latest: ReadonlyMap<string, CheckOutcome>,
): StatusPost {
	const post = (
		state: StatusPost["state"],
		description: string,
	): StatusPost => ({ context: GATE_CONTEXT, state, description });
	const total = `${names.length} Check${names.length === 1 ? "" : "s"}`;
	if (names.length === 0) return post("failure", "no Checks to run");
	const outcomes = names.map((name) => latest.get(name));
	const failed = outcomes.filter(
		(outcome) => outcome && checkCompleted(outcome) && checkFailed(outcome),
	).length;
	if (failed > 0) return post("failure", `${failed} of ${total} failed`);
	const unfinished = outcomes.filter(
		(outcome) => !outcome || checkFailed(outcome),
	).length;
	if (unfinished > 0)
		return post("pending", `${unfinished} of ${total} not run`);
	return post("success", `all ${total} passed`);
}
