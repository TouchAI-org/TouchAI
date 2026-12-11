# CI map

Read this before adding a workflow, moving a check, or changing what a merge costs.
`docs/agents/delivery.md` says what a green change must prove; this page says where that
proof runs and what it costs.

## The two budgets

- **A pull request waits for its slowest required job.** Adding a required job that runs
  in parallel is free; making a required job depend on another adds the two together.
- **A merge costs whatever was not gated out.** Every check that runs after merge already
  ran on the merge queue entry, so it is paid for twice.

Both budgets are why the tiers below exist: cheap checks gate expensive ones, and nothing
runs twice without a reason written next to it.

## Tiers

| Tier | Workflow | Trigger | Runs | Publishes a required context |
| --- | --- | --- | --- | --- |
| 0 Shared | `.github/actions/classify` | called by tier 1 | One classifier for every gate | — |
| 1 Fast | `ci.yml` (`changes`, `workflow-lint`, `release-notes-check`, `conventional-commits`, `dependency-review`, `frontend-quality`) | PR, merge queue, push main | Prose routing, workflow lint, commit policy, type/lint/format | `CI Required` |
| 2 Workspace | `ci.yml` (`frontend-test-shards`, `frontend-tests`, `site-build`, `ci-tests`) | PR, merge queue | Unit shards and coverage, site build, workflow contract tests | `CI Required` |
| 2 Visual | `visual-components.yml` | PR, merge queue | Playwright component baselines | `Component Visual Tests` |
| 2 Security | `security.yml` | PR, push main, weekly | CodeQL (JS/TS, Rust), dependency audits | no |
| 3 Platform | `ci.yml` (`rust-checks`, `rust-platform`) | PR, merge queue | Clippy, coverage, `cargo check` on Windows and macOS | `CI Required` |
| 3 End-to-end | `e2e-smoke.yml` | PR, merge queue, dispatch | One build, three WebView2 shards, one report | `E2E Required` |
| 4 Post-merge | `ci.yml` (`build-windows`), `pages.yml` | push main | Windows installer, site deploy | no |
| 5 Release | `release-please.yml`, `release.yml`, `velopack-build.yml` | push main, dispatch, schedule | Release PR, nightly/stable assets, update feeds | no |
| 6 Bots | `community.yml`, `first-interaction.yml`, `thanks-on-merge.yml`, `pr-template-check.yml` | issue and PR events | Labels, welcome, stale, template | `Validate PR template` |
| On request | `approve-visuals.yml`, `ui-preview.yml` | comment, label | Baseline regeneration, recorded previews | no |

## What runs for which change

| Changed | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
| --- | --- | --- | --- | --- |
| Prose only | commit policy, release notes validation | — | — | — |
| Desktop frontend | all | unit shards; visual baselines when a component, style, view, Storybook or font-helper path moved | Rust checks (`desktop-ci`); E2E (`desktop-e2e`); platform checks only when Rust moved. The two `desktop_changed` outputs are not equivalent: `tooling/architecture/` runs Rust checks without running E2E. | installer (`build-windows`, main push only) |
| Rust | all | — | clippy, coverage, platform checks, E2E | installer |
| Site | all | site build | — | site deploy |
| Lockfile or package config | all | unit shards, visual baselines | E2E | site deploy (`pages.yml` watches the root manifests and lockfile) |
| Workflow files | all | workflow contract tests; `ci.yml` also selects the desktop and site sets, so the frontend shards and the site build run | Rust Checks and Rust Platform checks when `ci.yml` moved | — |

Routing is decided in `tooling/ci/classify.mjs`. A workflow names the outputs it needs
(`docs,desktop-ci,rust,site,release-notes,ui`) and the composite action runs the same
predicates for every caller. Do not copy the patterns into a workflow: the four copies
that existed before this file drifted, and one of them had already stopped re-running the
Rust checks when a compiled-in `product.json` changed.

## Adding a workflow

1. Decide its tier. If it can wait for a tier 1 result, it belongs in `ci.yml` as a job;
   workflows cannot depend on each other, and a separate file loses that scheduling.
2. If it publishes a required context, end it with a single `*-required` aggregate job
   that validates every dependency's result and runs on `always()`. A skipped job reports
   `skipped`, which branch protection does not treat as a failure.
3. Give every job a `timeout-minutes`; the runner default is six hours.
4. Add it to the table above. `tests/ci/workflows/ci-map.test.ts` fails when a workflow
   file exists that this page does not list.

## Budgets

| Tier | Review target | Hard limit |
| --- | --- | --- |
| Tier 1 | 3 min | 5–20 min per job (`frontend-quality` allows 20) |
| Tier 2 | 10 min | 20–30 min per job |
| Tier 3 | 15 min | Rust Checks 60, Rust Platform 45, E2E Build 60, E2E Shard 30 |
| Release | — | 120 min per platform |

The target is what review watches. The hard limit is a `timeout-minutes` sized to fail a
hung runner, not to enforce the target: shared runners are too noisy for a wall-clock
gate, and a gate that flaps gets muted. Do not lower a limit to match this table.

Runner minutes are the number that is actually enforced: a job with no reason to be
required does not run. After merge, `ci.yml` repeats only the workflow lint and
release-notes validation. `e2e-smoke.yml` still starts on `main`, but stops after its
classification gate: build, shards and report are skipped, and `e2e-required` reports
success without requiring them. `visual-components.yml` does not run at all.
`security.yml` still scans on the push, deliberately: the result feeds the security tab,
and the weekly run is the full sweep.
