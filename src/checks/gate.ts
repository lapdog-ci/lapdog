import {
	GATE_CONTEXT,
	type StatusPost,
	statusContext,
} from "../core/status.js";

/**
 * A Run knows only its own Store, so a green gate also needs GitHub to show
 * every Check green: another clone or an overlapping Run may have failed one.
 */
export function confirmGate(
	gate: StatusPost,
	names: readonly string[],
	posted: ReadonlyMap<string, string>,
): StatusPost {
	if (gate.state !== "success") return gate;
	const states = names.map((name) => posted.get(statusContext(name)));
	const failed = states.filter((state) => state === "failure").length;
	const unconfirmed = states.filter((state) => state !== "success").length;
	if (unconfirmed === 0) return gate;
	return {
		context: GATE_CONTEXT,
		state: failed > 0 ? "failure" : "pending",
		description: `${unconfirmed} of ${names.length} not green on GitHub; --force reruns`,
	};
}

export async function postGate(
	gate: StatusPost,
	names: readonly string[],
	ports: {
		read(): Promise<ReadonlyMap<string, string>>;
		post(post: StatusPost): Promise<boolean>;
		log(message: string): void;
	},
): Promise<boolean> {
	try {
		if (gate.state !== "success") return await ports.post(gate);
		const confirmed = confirmGate(gate, names, await ports.read());
		if (confirmed !== gate) ports.log(`lapdog: ${confirmed.description}`);
		if (!(await ports.post(confirmed))) return false;
		if (confirmed !== gate) return false;
		// Read again: a status may have changed while the gate was being posted.
		const after = confirmGate(gate, names, await ports.read());
		if (after === gate) return true;
		ports.log(`lapdog: ${after.description}`);
		await ports.post(after);
		return false;
	} catch {
		ports.log("error: could not read Commit Statuses from GitHub");
		await ports.post({
			context: GATE_CONTEXT,
			state: "pending",
			description: "could not confirm the Check statuses",
		});
		return false;
	}
}
