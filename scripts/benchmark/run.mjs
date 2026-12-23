// biome-ignore lint/style/noRestrictedImports: This standalone benchmark times external commands.
import { execFileSync, spawn } from "node:child_process";
import {
	closeSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import {
	arch,
	availableParallelism,
	cpus,
	platform,
	release,
	tmpdir,
	totalmem,
} from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const [provider, cache, sha, destination] = process.argv.slice(2);
const checks = ["lint", "typecheck", "unit", "build"];
const nodeVersion = "v22.23.5";
const pnpmVersion = "10.15.0";

function capture(command, args) {
	return execFileSync(command, args, { cwd: root, encoding: "utf8" }).trim();
}

function validate() {
	if (
		!(
			["github", "blacksmith", "laptop"].includes(provider) &&
			["cold", "warm"].includes(cache) &&
			/^[a-f0-9]{40}$/.test(sha ?? "") &&
			destination
		)
	) {
		throw new Error(
			"Usage: node scripts/benchmark/run.mjs PROVIDER CACHE SHA OUTPUT",
		);
	}
	if (capture("git", ["rev-parse", "HEAD"]) !== sha) {
		throw new Error("HEAD does not match the benchmark SHA.");
	}
	if (capture("git", ["status", "--porcelain"])) {
		throw new Error("Use a clean checkout.");
	}
	for (const directory of ["dist", "node_modules", ".vitest"]) {
		if (existsSync(join(root, directory))) {
			throw new Error(`Use a fresh checkout without ${directory}.`);
		}
	}
	if (
		process.version !== nodeVersion ||
		capture("pnpm", ["--version"]) !== pnpmVersion
	) {
		throw new Error(`Use Node ${nodeVersion} and pnpm ${pnpmVersion}.`);
	}
}

async function record(
	results,
	name,
	command,
	args,
	{ cwd = root, env = process.env } = {},
) {
	const log = join(results.output, `${name}.log`);
	const fd = openSync(log, "wx");
	const startedAt = new Date().toISOString();
	const start = performance.now();
	const { status, signal, error } = await new Promise((complete) => {
		const child = spawn(command, args, { cwd, env, stdio: ["ignore", fd, fd] });
		closeSync(fd);
		child.once("error", (error) =>
			complete({ status: null, signal: null, error }),
		);
		child.once("close", (status, signal) => complete({ status, signal }));
	});
	const elapsedMs = Math.round(performance.now() - start);
	results.steps[name] = {
		startedAt,
		elapsedMs,
		status,
		signal,
		error: error?.message,
	};
	process.stdout.write(readFileSync(log, "utf8"));
	if (status !== 0) throw new Error(`${name} failed. See ${log}`);
	return log;
}

async function run() {
	validate();
	const output = resolve(destination);
	if (output === resolve(root) || output.startsWith(root)) {
		throw new Error("Keep the output directory outside the checkout.");
	}
	const laptop = provider === "laptop";
	// Leave roughly 2 GiB per concurrent check for the TypeScript and Vitest processes.
	const jobs = Math.max(
		1,
		Math.min(
			laptop ? checks.length : 2,
			availableParallelism(),
			Math.floor(totalmem() / (2 * 1024 ** 3)),
		),
	);
	const cli = process.env.LAPDOG_BENCHMARK_CLI ?? "lapdog-ci";
	const cliVersion = laptop ? capture(cli, ["--version"]) : undefined;
	const benchmarkRepository = process.env.GITHUB_REPOSITORY;
	const runId = process.env.GITHUB_RUN_ID;
	const results = {
		provider,
		cache,
		sha,
		output,
		jobs,
		cliVersion,
		nodeVersion,
		pnpmVersion,
		runner: {
			os: platform(),
			release: release(),
			arch: arch(),
			cpu: cpus()[0]?.model,
			logicalCpus: availableParallelism(),
			memoryBytes: totalmem(),
			image: process.env.ImageOS,
			imageVersion: process.env.ImageVersion,
		},
		github: runId && {
			repository: benchmarkRepository,
			runId,
			attempt: process.env.GITHUB_RUN_ATTEMPT,
		},
		steps: {},
	};
	mkdirSync(output);
	const temp = mkdtempSync(join(tmpdir(), "lapdog-benchmark-"));
	const store = join(temp, "store");
	const install = ["install", "--frozen-lockfile", "--store-dir", store];
	const env = { ...process.env, HUSKY: "0", CI: "true" };
	try {
		if (cache === "warm") {
			const prime = join(temp, "prime");
			mkdirSync(prime);
			for (const name of ["package.json", "pnpm-lock.yaml"]) {
				copyFileSync(join(root, name), join(prime, name));
			}
			await record(results, "prime", "pnpm", install, { cwd: prime, env });
		}
		results.workloadStartedAt = new Date().toISOString();
		const start = performance.now();
		try {
			// Offline warm installs enforce complete store coverage. The measured checkout
			// always starts without installed dependencies or build output.
			await record(
				results,
				"install",
				"pnpm",
				cache === "warm" ? [...install, "--offline"] : install,
				{ env },
			);
			if (laptop) {
				const log = await record(
					results,
					"checks",
					cli,
					[
						"checks",
						"--force",
						"--no-push",
						"--no-upload",
						"--jobs",
						String(jobs),
						"--lock",
						join(temp, "checks.lock"),
						"--only",
						checks.join(","),
					],
					{ env },
				);
				const summary = readFileSync(log, "utf8");
				for (const check of checks) {
					if (!new RegExp(`^${check}\\s+passed\\s+\\d+s$`, "m").test(summary)) {
						throw new Error(
							`No fresh passing result for ${check}. Use a PR with a src/ change.`,
						);
					}
				}
			} else {
				const pending = [...checks];
				const workers = Array.from({ length: jobs }, async () => {
					for (let check = pending.shift(); check; check = pending.shift()) {
						await record(
							results,
							check,
							"pnpm",
							[check === "unit" ? "test" : check],
							{ env },
						);
					}
				});
				const failed = (await Promise.allSettled(workers)).find(
					(worker) => worker.status === "rejected",
				);
				if (failed) throw failed.reason;
			}
			results.outcome = "passed";
		} finally {
			results.workloadElapsedMs = Math.round(performance.now() - start);
			results.workloadFinishedAt = new Date().toISOString();
		}
	} catch (error) {
		results.outcome = "failed";
		results.error = error.message;
		throw error;
	} finally {
		writeFileSync(
			join(output, "sample.json"),
			`${JSON.stringify(results, null, 2)}\n`,
		);
		rmSync(temp, { recursive: true, force: true });
	}
}

await run();
