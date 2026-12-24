# Run the PR check benchmark

Use one PR head and base for all samples. The branch must contain this harness
and a change under `src/` so Lapdog runs the build check. Keep the same
`lapdog.yml` commands for lint, typecheck, unit tests and build. Hosted runners
schedule up to two checks concurrently for the two-core comparison. Lapdog can
run all four concurrently on a laptop if its CPU and RAM allow it. Both cap
concurrency at about one check per 2 GiB of RAM, with at least one check slot.
Each sample records how many slots it used. The results compare how the same
check workload runs with each machine's available resources.
Use a benchmark fork or mirror where you can dispatch workflows and post
commit statuses. Enable Actions on its default branch and keep the benchmark
branch fixed throughout the experiment.

## Hosted runners

Dispatch [PR check benchmark](../../.github/workflows/benchmark.yml) once per
sample. Run five samples per runner and cache condition, alternating providers
and waiting for each run to finish before dispatching the next.

```bash
gh workflow run benchmark.yml --repo OWNER/REPO --ref BENCHMARK_BRANCH \
  -f sha=FULL_PR_SHA -f provider=github -f cache=cold
```

Use `provider=blacksmith` after the Blacksmith app is enabled for the repo.
Use `cache=warm` for warm samples. The workflow requests Ubuntu 24.04 on both
providers. Confirm the GitHub runner reports two logical CPUs before using it
in the two-core comparison. Standard GitHub Linux runners in public repos can
have a different allocation. An authorized private mirror can run the public
source on the two-core tier. Publish the shareable evidence from that mirror
with the public source revision.

Download each sample and capture the workflow, job timestamps and logs before
the run artifacts expire. Keep failed attempts with their run IDs.

```bash
gh run download RUN_ID --repo OWNER/REPO --dir samples/RUN_ID
gh api repos/OWNER/REPO/actions/runs/RUN_ID > run-RUN_ID.json
gh api repos/OWNER/REPO/actions/runs/RUN_ID/attempts/ATTEMPT/jobs > jobs-RUN_ID.json
gh run view RUN_ID --repo OWNER/REPO --attempt ATTEMPT --log > run-RUN_ID.log
```

## Laptop

Use Node 22.23.5, pnpm 10.15.0, Git, an authenticated GitHub CLI with
permission to post statuses, and a separately installed or built `lapdog-ci`.
Record the exact CLI release or source SHA and keep it fixed across samples.
For a build outside the sample checkout, set `LAPDOG_BENCHMARK_CLI` to the
absolute path to its executable `bin/lapdog.js`. Use a fresh clone for every
sample and run on the named, already-pushed PR branch. Run Lapdog signed out
to use its local result store. The run still posts GitHub Commit Statuses.

```bash
git clone --branch BENCHMARK_BRANCH https://github.com/OWNER/REPO.git sample-01
cd sample-01
node scripts/benchmark/run.mjs laptop cold FULL_PR_SHA ../laptop-cold-01
```

Repeat with `warm`, changing the checkout and output directory each time, until
you have five samples of each. Record the laptop model, OS version, power mode,
background workload, and network conditions. The script rejects a skipped check
even if the CLI exits successfully.

## Read the results

`sample.json` records the commit, hardware, tool versions, timestamped steps,
exit results, and elapsed workload time. A cold sample installs into an empty
pnpm store. A warm sample primes a separate store before timing and installs
offline into a fresh checkout. Both include dependency installation in the
workload. Lapdog's process time includes preflight and posting statuses.

Use the measured workload time for the install-plus-check comparison. For
hosted runs, report queue time from workflow creation to job start, execution
time from job start to job completion, and total time from workflow creation to
job completion. The hosted job time includes setup, cache priming for warm
samples, and artifact upload. Publish that breakdown separately from the
workload timing. Laptop samples have no hosted queue and use a private lock for
each run. Keep cache priming outside the workload totals on all three platforms.

Report median and min–max by provider and cache condition. Keep billed time and
actual charges separate from paid-rate estimates. Check vendor rates and
rounding rules on the day of publication and link the sources. Review logs for
local paths and account details before publishing, and retain the sample IDs
and evidence behind each published value.
