---
'test-inventory-mcp': minor
---

Add `audit_tests`, a health report of the whole suite without running it: test files no config runs, `.only`, assertions that can't fail or aren't awaited, empty tests and tests without assertions, disabled tests, fixed waits and scan errors.

`find_tests` and `get_run_commands` take the filters `vacuous`, `unawaited`, `ineffective`, `emptyBody`, `withoutAssertions` and `hasFixedWaits`, and with `test_summary` also `strictRelated`, which leaves out tests kept only because they reach code the scan can't follow.

Commands from `get_run_commands` and `test_summary` now start with the package manager whose lockfile the project has, such as `pnpm exec`, instead of always `npx`. Pass `packageManager` to choose one.

`diff_tests` compares with the staged files when `staged` is true, and returns `findings`, the changes that can hide a failure, with their number in `findingsTotal`. The `before` and `after` of a change now have only the keys a review needs instead of the full test record, so a page holds many more changes; `get_tests` returns the full record. When only guardrails changed, `hint` says so.

Without `--root` or `CLAUDE_PROJECT_DIR`, the server scans the folder open in the client, when the client lists its roots.

Scans and diffs are reused for up to five minutes instead of ten seconds. Each call still checks the files first, now also those git ignores and the installed runner versions, so an edit shows in the next answer.
