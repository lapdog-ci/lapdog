# PR check benchmark data

Collected December 23, 2026. The benchmark used the Lapdog CLI workload from
[public source revision d86cd58](https://github.com/lapdog-ci/lapdog-ci/tree/d86cd5848cbf84154514546891097f0cf71a628d).
The source, lockfile and check commands match the benchmark mirror's revision
`ebe1acc31f0aa4058f58941ea8273fbdf0fb17b4`. That revision adds the benchmark
harness and a tag-based trigger for running it in a private mirror. To
reproduce the workload, use the pinned public source and the current
[benchmark harness and run instructions](../README.md).

- [Hosted samples](hosted.json) records the original run IDs, runner details,
  job timestamps, and step timings. It contains five successful runs for each
  provider and cache condition. Two initial pilots failed staging workflow
  formatting and were excluded. Two successful pilots were also excluded.
- [Laptop samples](laptop.json) contains the operator-provided measurements
  from an Aspire AG15-51P in Balanced power mode. The column names describe
  each row. There are five successful runs per cache condition.

For hosted samples, queue time is workflow creation to job start. Job time is
job start to completion. Install-plus-check time is the measured workload
duration in both data files. Sort the five values for each condition and
report the middle value and the two endpoints.

List prices checked on December 23, 2026 were
[$0.006/minute for GitHub's two-core Linux runner](https://docs.github.com/en/billing/reference/actions-runner-pricing)
and [$0.004/minute for Blacksmith's 2-vCPU x86 runner](https://www.blacksmith.sh/pricing).
GitHub estimates round each job up to the next full minute. Blacksmith
estimates prorate the published rate using observed job seconds. Account
billing records were unavailable. The laptop consumed no hosted runner minutes.
