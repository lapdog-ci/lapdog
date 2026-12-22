import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { expect, it, vi } from "vitest";
import { runChecks } from "./checks/run.js";
import { CLIStore } from "./lib/cli-store.js";
import { upsertComment } from "./lib/clis/gh.js";
import { LocalStore } from "./lib/local-store.js";
import { realPorts } from "./lib/ports.js";
import { runScreens } from "./screens/run.js";

vi.mock("playwright", () => ({
	chromium: {
		executablePath: () => "chromium",
		launch: async () => ({
			version: () => "test",
			close: async () => undefined,
		}),
	},
}));

vi.mock("./screens/capture.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("./screens/capture.js")>()),
	buildStorybook: async () => "storybook-static",
	renderSentinel: async () => Buffer.alloc(0),
	captureStories: async (_browser: unknown, _build: string, dir: string) => {
		await mkdir(dir, { recursive: true });
		await writeFile(
			join(dir, "button.png"),
			PNG.sync.write(new PNG({ width: 1, height: 1 })),
		);
		return [{ id: "button", title: "Button", name: "Default" }];
	},
}));

vi.mock("./lib/clis/gh.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("./lib/clis/gh.js")>()),
	checkAuth: async () => undefined,
	findPullRequest: async () => 103,
	uploadPngAttachments: vi.fn(),
	upsertComment: vi.fn(async () => "https://github.com/example/app/pull/103"),
}));

it("a Screens dry run cannot add image-free story headings to a later Checks comment", async () => {
	const root = await mkdtemp(join(tmpdir(), "lapdog-dry-run-test-"));
	const out = join(root, "report");
	const base = "a".repeat(40);
	const head = "b".repeat(40);
	const branch = "feature/button";
	const local = new LocalStore({ gitDir: join(root, ".git"), branch });
	const store = new CLIStore({
		local,
		cloud: local,
		isLoggedIn: async () => false,
	});
	const ports = realPorts(new AbortController().signal, () => undefined);
	try {
		await writeFile(
			join(root, "lapdog.yml"),
			"checks:\n  - name: unit\n    command: echo ok\n",
		);
		vi.spyOn(ports.files, "readFile").mockImplementation((path, options) =>
			path instanceof URL && path.pathname.endsWith("/capture.js")
				? Promise.resolve("mock capture code")
				: readFile(path, options),
		);
		Object.assign(ports, {
			repoContext: async ({ github }: { github?: boolean }) => ({
				root,
				head,
				branch,
				defaultBranch: "main",
				repo: github ? { owner: "example", name: "app" } : undefined,
			}),
			createCLIStore: vi.fn(async () => store),
			push: async () => undefined,
			postStatus: async () => true,
			gh: {
				...ports.gh,
				readStatuses: async () => new Map([["lapdog/unit", "success"]]),
			},
			changedFiles: async () => [".storybook/main.ts"],
			log: vi.fn(),
			print: vi.fn(),
			timestampedLog: () => vi.fn(),
		});
		ports.platform.homedir = () => root;
		ports.git = {
			...ports.git,
			commonDir: async () => ".git",
			resolveCommit: async () => base,
			diffPaths: async () => [".storybook/main.ts"],
			hasTrackedPath: async (_repo, sha) => sha === head,
			workingTreeStatus: async () => "",
		};

		await runScreens(
			{
				head: "HEAD",
				base,
				dryRun: true,
				out,
				cache: false,
				storybookConfig: ".storybook",
				storybookOutput: "storybook-static",
				installCommand: "",
				buildCommand: "",
				storySelector: "#storybook-root",
				watch: [],
			},
			ports,
		);
		const report = await readFile(join(out, "comment.md"), "utf8");
		expect(report).toContain("Button — Default (Added)");
		expect(report).toContain("button-after.png");

		expect(await runChecks({ force: false, noPush: false }, ports)).toBe(0);
		expect(upsertComment).toHaveBeenCalledExactlyOnceWith(
			{ owner: "example", name: "app" },
			103,
			expect.stringContaining("lapdog/unit"),
			expect.any(String),
		);
		const [, , body] = vi.mocked(upsertComment).mock.calls[0];
		expect(body).not.toContain("Button — Default (Added)");
		expect(body).not.toContain("lapdog/screens/");
		expect(ports.createCLIStore).toHaveBeenCalledTimes(1);
	} finally {
		await local.close();
		await rm(root, { recursive: true, force: true });
	}
});
