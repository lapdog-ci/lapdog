import { describe, expect, test } from "vitest";
import type { CheckOutcome } from "../core/outcomes.js";
import { gateStatus } from "../core/status.js";
import { requireGate } from "./ruleset.js";

const passed = { status: "passed", durationMs: 1000 } as const;
const failed = { status: "failed", durationMs: 1000, exitCode: 1 } as const;

describe("gateStatus", () => {
	test.each<[string, string[], [string, CheckOutcome][], string]>([
		["no Checks", [], [], "failure"],
		[
			"all passed or skipped",
			["a", "b"],
			[
				["a", passed],
				["b", { status: "path-skipped" }],
			],
			"success",
		],
		[
			"one failed",
			["a", "b"],
			[
				["a", passed],
				["b", failed],
			],
			"failure",
		],
		["one never run", ["a", "b"], [["a", passed]], "pending"],
		["only a removed Check passed", ["a"], [["old", passed]], "pending"],
	])("%s", (_, names, outcomes, state) => {
		expect(gateStatus(names, new Map(outcomes)).state).toBe(state);
	});
});

describe("requireGate", () => {
	test("creates a rule for the gate, then has nothing to change", () => {
		const created = requireGate();
		expect(created?.rules[0]?.parameters?.required_status_checks).toEqual([
			{ context: "lapdog" },
		]);
		expect(requireGate(created)).toBeUndefined();
	});

	test("keeps other rules and required statuses", () => {
		const updated = requireGate({
			enforcement: "disabled",
			conditions: { ref_name: { include: ["~ALL"], exclude: [] } },
			rules: [
				{ type: "deletion" },
				{
					type: "required_status_checks",
					parameters: { required_status_checks: [{ context: "ci" }] },
				},
			],
		});
		expect(updated?.enforcement).toBe("active");
		expect(updated?.rules.map(({ type }) => type)).toEqual([
			"deletion",
			"required_status_checks",
		]);
		expect(updated?.rules[1]?.parameters?.required_status_checks).toEqual([
			{ context: "ci" },
			{ context: "lapdog" },
		]);
	});

	test("refuses a ruleset that does not cover the default branch", () => {
		const elsewhere = {
			...requireGate(),
			conditions: {
				ref_name: { include: ["refs/heads/release/*"], exclude: [] },
			},
		};
		expect(() => requireGate(elsewhere)).toThrow("may not cover");
	});
});
