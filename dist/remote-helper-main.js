import process from "node:process";
import { createInterface } from "node:readline";
import { runRemoteHelper } from "./checks/remote-helper.js";
import { runChecks } from "./checks/run.js";
import { errorMessage, killInFlightCommands, waitForInFlightCommands, } from "./lib/clis/process.js";
import { acquireLock } from "./lib/lock.js";
import { realPorts } from "./lib/ports.js";
const SHUTDOWN_MS = 10_000;
const EARLY_SHUTDOWN_MS = 3_000;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
export async function main() {
    // Git sets GIT_DIR (often relative ".git") and GIT_PREFIX when invoking
    // remote helpers. Clear them so git and Checks discover the repo from cwd.
    delete process.env.GIT_DIR;
    delete process.env.GIT_PREFIX;
    const realRemote = process.argv[3] || "origin";
    const controller = new AbortController();
    let cleanup;
    const ports = realPorts(controller.signal, (handler) => {
        cleanup = handler;
    }, { output: "stderr" });
    let stopped;
    let timer;
    function forceExit() {
        killInFlightCommands();
        process.exit(130);
    }
    function interrupt() {
        if (controller.signal.aborted)
            forceExit();
        controller.abort();
        if (cleanup) {
            timer = setTimeout(forceExit, SHUTDOWN_MS);
            stopped = cleanup(ports.now().getTime() + SHUTDOWN_MS).catch((error) => {
                ports.log(errorMessage(error));
            });
            return;
        }
        stopped = waitForInFlightCommands(killInFlightCommands(), EARLY_SHUTDOWN_MS).then(forceExit);
    }
    for (const signal of SIGNALS)
        process.on(signal, interrupt);
    const lines = createInterface({
        input: process.stdin,
        crlfDelay: Number.POSITIVE_INFINITY,
    });
    try {
        await runRemoteHelper(realRemote, {
            lines,
            write: (text) => {
                process.stdout.write(text);
            },
        }, ports, async (options, p) => {
            const release = await acquireLock({ noLock: options.noLock }, p.signal, p.log, p.now);
            try {
                p.signal.throwIfAborted();
                return await runChecks(options, p);
            }
            finally {
                await release?.();
            }
        });
    }
    finally {
        lines.close();
        try {
            await stopped;
        }
        finally {
            clearTimeout(timer);
            if (controller.signal.aborted)
                process.exitCode = 130;
            for (const signal of SIGNALS)
                process.off(signal, interrupt);
        }
    }
}
