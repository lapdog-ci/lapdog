import { describe, expect, test } from "vitest";
import type { StatusPost } from "../core/status.js";
import { confirmGate, postGate } from "./gate.js";

const green: StatusPost = {
	context: "lapdog",
	state: "success",
	description: "all 2 Checks passed",
};
const posted = (a: string, b?: string) =>
	new Map([["lapdog/a", a], ...(b ? [["lapdog/b", b] as const] : [])]);

describe("confirmGate", () => {
	test.each([
		["both green", posted("success", "success"), "success"],
		["one failed on GitHub", posted("success", "failure"), "failure"],
		["one still running", posted("success", "pending"), "pending"],
		["one never posted", posted("success"), "pending"],
	])("%s", (_name, statuses, state) => {
		expect(confirmGate(green, ["a", "b"], statuses).state).toBe(state);
	});
});

describe("postGate", () => {
	test("takes back a green gate when a Check fails while it is posted", async () => {
		const reads = [posted("success"), posted("failure")];
		const states: string[] = [];
		await postGate(green, ["a"], {
			read: () => Promise.resolve(reads.shift() ?? posted("failure")),
			post: (post) => {
				states.push(post.state);
				return Promise.resolve(true);
			},
			log: () => undefined,
		});
		expect(states).toEqual(["success", "failure"]);
	});
});
