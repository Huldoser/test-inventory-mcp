# test-inventory-mcp

## 0.21.0

### Minor Changes

- [#108](https://github.com/Huldoser/test-inventory-mcp/pull/108) [`a8122ad`](https://github.com/Huldoser/test-inventory-mcp/commit/a8122ad90507755efbf63d1e46d64b906aa0a0be) - Add `audit_tests`, a health report of the whole suite without running it: test files no config runs, `.only`, assertions that can't fail or aren't awaited, empty tests and tests without assertions, disabled tests, fixed waits and scan errors.

  `find_tests` and `get_run_commands` take the filters `vacuous`, `unawaited`, `ineffective`, `emptyBody`, `withoutAssertions` and `hasFixedWaits`, and with `test_summary` also `strictRelated`, which leaves out tests kept only because they reach code the scan can't follow.

  Commands from `get_run_commands` and `test_summary` now start with the package manager whose lockfile the project has, such as `pnpm exec`, instead of always `npx`. Pass `packageManager` to choose one.

  `diff_tests` compares with the staged files when `staged` is true, and returns `findings`, the changes that can hide a failure, with their number in `findingsTotal`. The `before` and `after` of a change now have only the keys a review needs instead of the full test record, so a page holds many more changes; `get_tests` returns the full record. When only guardrails changed, `hint` says so.

  Without `--root` or `CLAUDE_PROJECT_DIR`, the server scans the folder open in the client, when the client lists its roots.

  Scans and diffs are reused for up to five minutes instead of ten seconds. Each call still checks the files first, now also those git ignores and the installed runner versions, so an edit shows in the next answer.

### Patch Changes

- [#109](https://github.com/Huldoser/test-inventory-mcp/pull/109) [`a5de1a5`](https://github.com/Huldoser/test-inventory-mcp/commit/a5de1a5c1d51e01cf088984b97a186c17ada51db) - Update `@modelcontextprotocol/server` to `^2.6.0`.

- [#110](https://github.com/Huldoser/test-inventory-mcp/pull/110) [`b21b7c0`](https://github.com/Huldoser/test-inventory-mcp/commit/b21b7c0359acd0b062974fce13e73c3cefe0109d) - Require `test-inventory` `^0.21.0`.

## 0.20.0

### Minor Changes

- [#101](https://github.com/Huldoser/test-inventory-mcp/pull/101) [`5d9b9c5`](https://github.com/Huldoser/test-inventory-mcp/commit/5d9b9c579566ff4b9a9f73bb91eac4e8c8ad297d) - Use test-inventory 0.20. `find_tests`, `get_tests` and `test_summary` have its new `specificAssertions` and `ineffectiveAssertionCount`, and the tests in `diff_tests` changes also have `unawaitedAssertionCount` and `ineffectiveAssertionCount`, which can be why a test counts as `assertionsWeakened`. That kind now finds a single deleted assertion, and no longer reports assertions that were merged or moved to another test.

  Scans of large repositories no longer run out of memory, as they could with test-inventory 0.19.

## 0.19.0

### Minor Changes

- [#98](https://github.com/Huldoser/test-inventory-mcp/pull/98) [`f6ef6fe`](https://github.com/Huldoser/test-inventory-mcp/commit/f6ef6fefda604bf9ddb871646be0d29b5e165403) - Consolidate the server into six unified workspace-first tools (`test_summary`, `find_tests`, `get_tests`, `scan_diagnostics`, `diff_tests` and `get_run_commands`) that auto-discover every runner in a repository by default (or narrow via `framework` / `frameworks`), cut the `tools/list` payload by ~75% with compact structural output schemas, add a short-TTL in-memory scan and git-diff cache invalidated immediately on file or git-status changes, verify full working-tree symlink containment during git diffs, mark `--root` as optional in `server.json`, and require `test-inventory` `^0.19.0`.

## 0.18.0

### Minor Changes

- [#95](https://github.com/Huldoser/test-inventory-mcp/pull/95) [`2893a92`](https://github.com/Huldoser/test-inventory-mcp/commit/2893a92edda1fc0a198a864622116b19c8ae3e02) - Require `test-inventory` `^0.18.0` and add the `diff_workspace_git` tool to compare every discovered test runner (or an explicit `frameworks` list) against a git ref (`baseRef`) and either the working tree or `headRef` in one call, returning combined and per-runner diff summaries alongside paged changes.

## 0.17.0

### Minor Changes

- [#93](https://github.com/Huldoser/test-inventory-mcp/pull/93) [`f32ff0c`](https://github.com/Huldoser/test-inventory-mcp/commit/f32ff0c9918d4186ca8ff8692b3248ab574ccd8a) - Add `discover_runners` and `workspace_summary` tools powered by `test-inventory` 0.17.0's `discoverRunners()` and `scanWorkspace()` for multi-runner workspaces, including reconciled combined counts, per-runner breakdowns, and cross-runner `related` run commands.

## 0.16.1

### Patch Changes

- [#90](https://github.com/Huldoser/test-inventory-mcp/pull/90) [`071b16f`](https://github.com/Huldoser/test-inventory-mcp/commit/071b16f9ef5bdd2a5f9c313a031192fa915fd669) - Require `test-inventory` `^0.17.0` for Playwright 1.66 conditional retries, Cypress 16.5 `.mts`/`.cts` config auto-discovery, Node.js `--experimental-test-tag-filter` script parsing, and `oxc-parser` 0.162.0.

- [#89](https://github.com/Huldoser/test-inventory-mcp/pull/89) [`7d1cb46`](https://github.com/Huldoser/test-inventory-mcp/commit/7d1cb460037461ef9896805324e2f712935e3f99) - Update `@modelcontextprotocol/server` to `^2.5.0`.

## 0.16.0

### Minor Changes

- [#85](https://github.com/Huldoser/test-inventory-mcp/pull/85) [`fdc8ac6`](https://github.com/Huldoser/test-inventory-mcp/commit/fdc8ac6cff924d511fe831e1bd6b1f7596ed7dda) - Require `test-inventory` `^0.16.0`, exposing `unawaitedAssertionCount` and cross-runner `fixedWaits` across all 9 runners in tool schemas and responses.

## 0.15.0

### Minor Changes

- [#83](https://github.com/Huldoser/test-inventory-mcp/pull/83) [`e653f70`](https://github.com/Huldoser/test-inventory-mcp/commit/e653f70753586396574087eead513a056c099858) - - Add `assertionHelpers` scan argument across all scan tools and `diff_git` so custom assertion helpers (bare names, exact member chains, or `*.method` wildcards) count toward `assertionCount` and `hasAssertionCall`.
  - Delegate `diff_git` git tree materialization to `test-inventory`'s `diffGit()` and require `test-inventory` `^0.15.0`.

## 0.14.0

### Minor Changes

- [#79](https://github.com/Huldoser/test-inventory-mcp/pull/79) [`112146d`](https://github.com/Huldoser/test-inventory-mcp/commit/112146dfc539e537635be840d6e5e353031b3914) - Added `diff_git` to compare tests against a git ref (`baseRef`, and optional `headRef` or working tree) without saving JSON inventories first, catching newly skipped, removed and weakened assertions (`assertionsWeakened`). Added `testPackages` to every scan tool and updated the `test-inventory` dependency to `^0.14.0` (exposing `assertionCount`, `weakAssertionCount` and `vacuousAssertionCount` on test records).

## 0.13.1

### Patch Changes

- [#77](https://github.com/Huldoser/test-inventory-mcp/pull/77) [`123b2c4`](https://github.com/Huldoser/test-inventory-mcp/commit/123b2c4a00c554da42cb8a5e79e339a66366399c) - Require test-inventory 0.13.2 so tool results reflect Mocha's case-sensitive scan globs, WebdriverIO 10.2 exclusions, and fixes for dot folders in Bun, Jasmine and Playwright projects.

## 0.13.0

### Minor Changes

- [#70](https://github.com/Huldoser/test-inventory-mcp/pull/70) [`92a75e4`](https://github.com/Huldoser/test-inventory-mcp/commit/92a75e435df98196cf295fb7521a9313d927d228) - Use test-inventory 0.13.0. Test records in answers now include `hasAssertionCall` and Playwright `fixedWaits`, configs include Playwright `recording` settings, and the tool schemas list the `unresolved-iterator` diagnostic.

- [#69](https://github.com/Huldoser/test-inventory-mcp/pull/69) [`e7c4bb5`](https://github.com/Huldoser/test-inventory-mcp/commit/e7c4bb5eb07b31a446fffaf64e53c61f526993c9) - Add an optional unconditional filter to find_tests for tests whose effective state has no condition.

## 0.12.2

### Patch Changes

- [#67](https://github.com/Huldoser/test-inventory-mcp/pull/67) [`1f01f08`](https://github.com/Huldoser/test-inventory-mcp/commit/1f01f0837c3cc041d6ea61a3b40d6934439d930e) - Simplify server setup, add example prompts and shorten the npm package description.

## 0.12.1

### Patch Changes

- [#64](https://github.com/Huldoser/test-inventory-mcp/pull/64) [`dafae54`](https://github.com/Huldoser/test-inventory-mcp/commit/dafae546bb2ca0e4680e026eb59f2dff677f27d7) - Use test-inventory 0.12.2 for Mocha file selection, Jasmine registrations, Vitest suite modes and Jest and Bun table titles.
  The MCP tool schemas now list `invalid-hook` for rejected Jasmine hook declarations.

## 0.12.0

### Minor Changes

- [#60](https://github.com/Huldoser/test-inventory-mcp/pull/60) [`82209a7`](https://github.com/Huldoser/test-inventory-mcp/commit/82209a7ece6ba3b4247f43d1c026cc5c64c80a31) - Add `get_run_commands` to return runner commands for changed files, including the config, projects, files and runner caveats.

### Patch Changes

- [#62](https://github.com/Huldoser/test-inventory-mcp/pull/62) [`615fee6`](https://github.com/Huldoser/test-inventory-mcp/commit/615fee6e8f08d71998e1490d3a190b7eb3545b5d) - Use test-inventory 0.12.1 for configless Playwright scripts, re-exported Vitest tests and TypeScript parsing fixes.

## 0.11.0

### Minor Changes

- [#58](https://github.com/Huldoser/test-inventory-mcp/pull/58) [`20c623b`](https://github.com/Huldoser/test-inventory-mcp/commit/20c623b64d1ae361c1211e230f59f07aa47e2486) - Use test-inventory 0.12.0 to match changed paths against literal Vite module globs and resolve Vitest projects from their configured root. Request `dependencyGlobs` to see the patterns behind a match.

## 0.10.1

### Patch Changes

- [#56](https://github.com/Huldoser/test-inventory-mcp/pull/56) [`e0f1d9b`](https://github.com/Huldoser/test-inventory-mcp/commit/e0f1d9bec17a2711498e245547dfab1447ca7f20) - Require test-inventory 0.11.1 for parser fixes, imported table counts and diff reporting when a conditional skip becomes unconditional or vice versa.

## 0.10.0

### Minor Changes

- [#50](https://github.com/Huldoser/test-inventory-mcp/pull/50) [`d13401b`](https://github.com/Huldoser/test-inventory-mcp/commit/d13401b552b50e469d58b6a6ddd94b4cc2bedb9b) - Require test-inventory 0.11.0 or a later 0.11 patch. Test records have `unfollowedDependencies`, the file and line of each place a test reaches code the scan can't follow, which `fields` can ask for; scans read Playwright 1.31 to 1.41, Vitest 1 and 2, Jest 27 and 28, Jasmine 3, Cypress 10 to 12 and WebdriverIO 7 and 8, and list tests in helpers, re-exported test objects and config factories that 0.10 missed or misread.

## 0.9.3

### Patch Changes

- [#47](https://github.com/Huldoser/test-inventory-mcp/pull/47) [`159e7b1`](https://github.com/Huldoser/test-inventory-mcp/commit/159e7b1b731a1ea043776585a62a816c0ffe35f3) - Require test-inventory 0.10.4, which counts configs that package.json scripts pass to the runner and no longer reports files a collected test imports as not run, so the scan tools stop reporting those tests as never run.

## 0.9.2

### Patch Changes

- [#45](https://github.com/Huldoser/test-inventory-mcp/pull/45) [`ff04416`](https://github.com/Huldoser/test-inventory-mcp/commit/ff0441641a2db0fc1dbb901fcb4b8e0bad5ca852) - Require test-inventory 0.10.3 or a later 0.10 patch so MCP scans include the Node and Jest declaration fixes, avoid false Playwright load failures, and keep tests when a local require function is called without arguments. Registry publication now waits briefly when npm's exact-version read endpoint has not caught up, while other verification failures still stop publication.

## 0.9.1

### Patch Changes

- [#40](https://github.com/Huldoser/test-inventory-mcp/pull/40) [`5560a57`](https://github.com/Huldoser/test-inventory-mcp/commit/5560a579ee0436e7d6346e176ecc193a8977e5bf) - Clarify that withoutReason includes expected failures and does not establish whether a test executes. Document all
  five tools, add setup verification and troubleshooting, and distinguish server-local operation from installation,
  client data handling and filesystem isolation.

- [#41](https://github.com/Huldoser/test-inventory-mcp/pull/41) [`2837d6c`](https://github.com/Huldoser/test-inventory-mcp/commit/2837d6c3b89c2009d5335eeab4f77e00ed89e3ad) - Generate the five-tool reference from server schemas and real fixture calls, with complete results, pagination,
  empty matches and corrective errors. Check the generated reference and documented workflows in the test suite.

- [#42](https://github.com/Huldoser/test-inventory-mcp/pull/42) [`bd89da4`](https://github.com/Huldoser/test-inventory-mcp/commit/bd89da4970b014ef5b4203e5c5eb8a746efd3157) - Require test-inventory 0.10.2 so MCP scans receive the named node:test context, subtest parent link, linked-folder,
  concurrency, missing Jest preset and malformed TOML fixes. Regenerate the tool reference with the released core.
  Refresh the tool output-schema descriptions for config selection, active state and inherited retries.

## 0.9.0

### Minor Changes

- [#36](https://github.com/Huldoser/test-inventory-mcp/pull/36) [`204339e`](https://github.com/Huldoser/test-inventory-mcp/commit/204339e25feb6cc05f32d39f485724e7b85786f2) - Reject unknown tool arguments instead of silently ignoring misspelled filters. Report saved-inventory I/O failures with corrective messages rather than resolved host paths, and preserve cancellation reasons during file operations.

  Tool input schemas now set additionalProperties to false. Clients must send only declared arguments; previously unknown keys were accepted and ignored.

### Patch Changes

- [#35](https://github.com/Huldoser/test-inventory-mcp/pull/35) [`9d6f384`](https://github.com/Huldoser/test-inventory-mcp/commit/9d6f384d5113fad1d8960a4c81bd599762393b2b) - Keep affected tests when related paths are filtered for a directory reached through an internal link or an absolute project path.
  Keep dependencies on changed helpers elsewhere in the project when scanning a subdirectory. Refuse parent-directory components in brace and extglob alternatives.

  Return a complete final page when dropping its cursor and paging hint lets the answer fit the size limit.

- [#37](https://github.com/Huldoser/test-inventory-mcp/pull/37) [`b5a81f3`](https://github.com/Huldoser/test-inventory-mcp/commit/b5a81f3a56c58c5d0d64fb1ebd2664fc9330ef61) - Require test-inventory ^0.10.1 so MCP scans include the released fixes for named describe callbacks, suite parent links, Playwright modifier aliases and config alias dependencies. Saved inventory diffs also ignore annotation and step line moves.

## 0.8.0

### Minor Changes

- [#33](https://github.com/Huldoser/test-inventory-mcp/pull/33) [`b7e05ef`](https://github.com/Huldoser/test-inventory-mcp/commit/b7e05efba204ba11687481f7d4567810b512c24b) - Add diff_inventories to compare complete saved JSON scans inside the project. It pages changes with their original
  records and matching evidence, counts change categories, and warns about incomparable hashes or incomplete scans.
  Saved files must resolve inside the project and be regular files no larger than 128 MiB.

  Require test-inventory 0.10.0 for the diff API and its config, dependency, focus and failure-scope fixes.

### Patch Changes

- [#33](https://github.com/Huldoser/test-inventory-mcp/pull/33) [`b7e05ef`](https://github.com/Huldoser/test-inventory-mcp/commit/b7e05efba204ba11687481f7d4567810b512c24b) - Reject a cursor that points before or beyond the remaining results, rather than repeating or silently omitting tests.

- [#33](https://github.com/Huldoser/test-inventory-mcp/pull/33) [`b7e05ef`](https://github.com/Huldoser/test-inventory-mcp/commit/b7e05efba204ba11687481f7d4567810b512c24b) - Allow subdirectories and saved inventories when the configured project root is a filesystem root, including a
  Windows drive root. The old prefix check incorrectly classified its children as outside the project.

- [#33](https://github.com/Huldoser/test-inventory-mcp/pull/33) [`b7e05ef`](https://github.com/Huldoser/test-inventory-mcp/commit/b7e05efba204ba11687481f7d4567810b512c24b) - Refuse scan answers when test files, configs or dependencies resolve outside the project, including through symbolic
  links. Start the server at the shared parent when both locations belong to the intended project. Scanning may read a
  linked file before this answer check; the boundary is not a filesystem sandbox.

## 0.7.1

### Patch Changes

- [#30](https://github.com/Huldoser/test-inventory-mcp/pull/30) [`1a503e3`](https://github.com/Huldoser/test-inventory-mcp/commit/1a503e307a613557e1e8f1f0dca775f9d7eb2050) - A pattern that reaches outside the project through a backslash escape, as `.\./secret/*.test.ts`, is refused on every
  system. On Linux and macOS the glob reads `\.` as `.`, so the check, which looked for `..` between slashes and
  backslashes, let it through, and the answer listed tests from outside the project.

- [#31](https://github.com/Huldoser/test-inventory-mcp/pull/31) [`de056b0`](https://github.com/Huldoser/test-inventory-mcp/commit/de056b0b6f205ac0f6ce5a9416c07bc730f050c4) - The server requires test-inventory 0.9.1, so its answers have that release's fixes: tests written as
  `(process.env.CI ? it.skip : it)(...)` are listed, `.mocharc.yml`, `bunfig.toml`, Cypress and WebdriverIO spec patterns,
  Jest's `moduleNameMapper` and Vite's `'@': '/src'` alias are read as the runners read them, Playwright 1.65's
  `test.skip('reason')` gives the reason, and node:test and Bun skip states follow their describes. A `bunfig.toml` in a
  scanned project can no longer change what later calls of a running server read.

## 0.7.0

### Minor Changes

- [#27](https://github.com/Huldoser/test-inventory-mcp/pull/27) [`ad1c66d`](https://github.com/Huldoser/test-inventory-mcp/commit/ad1c66d529e43640af7befc0573bd20869c54473) - Reads Mocha, Jasmine, Cypress, WebdriverIO, node:test and Bun projects too, with test-inventory 0.9.0: `--framework`
  and every tool's `framework` take `mocha`, `jasmine`, `cypress`, `webdriverio`, `node` and `bun`. A tool call the client
  cancels stops its scan between files.

## 0.6.0

### Minor Changes

- [#22](https://github.com/Huldoser/test-inventory-mcp/pull/22) [`fad31c9`](https://github.com/Huldoser/test-inventory-mcp/commit/fad31c91e3bc3150cdb4e440795abf0940a7cee8) - Requires test-inventory 0.8.0 and reads Jest 29 and 30 projects: `framework` and `--framework` take `jest`. Without a
  framework from the start command or the call, a call scans with the runner the project in `directory` uses; in a
  project with several, the error names them and asks for `framework`. Globs on the command line no longer need
  `--framework`.

## 0.5.0

### Minor Changes

- [#19](https://github.com/Huldoser/test-inventory-mcp/pull/19) [`a641650`](https://github.com/Huldoser/test-inventory-mcp/commit/a64165056c2eabe41460dcb6683a6818ffa50c69) - Requires test-inventory 0.7.0, so a server npx starts installs again and works out values imported from project files
  and counts loops over known values. Every tool takes a new `expandCases` argument, which lists each case of a `.each`
  or `.for` table and each pass of a loop as its own test, with the name the runner gives it and `caseIndex`; `get_tests`
  takes it too, as the ids of expanded tests differ. Answers have test-inventory 0.7.0's new `caseIndex` key and
  `cases-not-expanded` diagnostic.

## 0.4.1

### Patch Changes

- [#17](https://github.com/Huldoser/test-inventory-mcp/pull/17) [`f5a02f9`](https://github.com/Huldoser/test-inventory-mcp/commit/f5a02f925d9e923391cff3b002d0b3a3e8976c9b) - Requires test-inventory 0.6.1, with its 21 fixes: test states from Vitest tags, `skipIf`/`runIf` and `retry` options,
  barrel files and path aliases in `dependencies` and `related`, project names and `default: false` projects from the
  configs, and files nested too deeply for the parser, which crashed the server. A server started with `npx` takes them
  on its next start.

## 0.4.0

### Minor Changes

- [#15](https://github.com/Huldoser/test-inventory-mcp/pull/15) [`f72f735`](https://github.com/Huldoser/test-inventory-mcp/commit/f72f735352a50903e294575cd6fd66d6d7442a8c) - Scans now use test-inventory 0.6.0, which gives every test a `dependencyHash` of everything it runs in the project,
  the `dependencies` that went into it, and `hasUnfollowedDependencies`. `find_tests` and `test_summary` take `related`,
  the files a change touches, from the project root as `git diff --name-only` writes them, and keep the tests a change to
  one of them can affect. `find_tests` can pick the new keys in `fields`, and `scan_diagnostics` knows the new
  `dependency-not-followed` code. Since `dependencies` can list hundreds of files, `get_tests` returns as many tests as
  fit in one answer and the other ids in the new `remaining` key. The instructions and tool descriptions name the new
  question, which tests a change can affect.

## 0.3.0

### Minor Changes

- [#12](https://github.com/Huldoser/test-inventory-mcp/pull/12) [`9cbd6d5`](https://github.com/Huldoser/test-inventory-mcp/commit/9cbd6d59bee4700fd2cafed922eafd012ea5093e) - The server no longer needs globs: started with `--framework` alone, or called with `framework` and no `patterns`, it
  scans the test files the project's configs run; before, `--framework` without globs was a usage error.
  `find_tests` takes `projects`, to keep the tests one of the named projects runs, after each project's `grep`. `test_summary` returns `configs`, the config files the scanned files use with their
  projects, and counts the tests of each project with `groupBy: "project"`. The instructions and tool descriptions name
  what test-inventory 0.5.0 reads from the configs.

- [#12](https://github.com/Huldoser/test-inventory-mcp/pull/12) [`9cbd6d5`](https://github.com/Huldoser/test-inventory-mcp/commit/9cbd6d59bee4700fd2cafed922eafd012ea5093e) - Scans now use test-inventory 0.5.0, which reads the config each test file uses. Test records get `projects`, the
  projects that run each test, and the run settings the config gives, with `timeoutSource`, `retriesSource` and
  `repeatsSource` saying where each comes from and `timeoutConfigText`, `retriesConfigText` and `repeatsConfigText`
  quoting a value the config sets under a condition, as `process.env.CI ? 2 : 0`. `find_tests` can pick these keys in
  `fields`, and `scan_diagnostics` knows the new codes: `forbidden-only` for a `.only` the config's `forbidOnly` fails,
  `undefined-tag` for a Vitest tag the config doesn't define, `file-not-run`, and `config-value-unknown`.

## 0.2.0

### Minor Changes

- [#9](https://github.com/Huldoser/test-inventory-mcp/pull/9) [`83dbe23`](https://github.com/Huldoser/test-inventory-mcp/commit/83dbe2338e221d2b1f8506264f85b50088618815) - Uses test-inventory 0.4.0. `get_tests` returns, and `fields` in `find_tests` picks, what it reads from each test's
  body and the code around it: `hooks` that run around the test, its run settings (`timeout`, `isSlow`, `slowCondition`,
  `retries`, `retryDelay`, `retryCondition`, `repeats`), the `fixtures` it takes, its assertions (`expectCount`,
  `expectedAssertions`, `expectsAssertions`), `hasEmptyBody`, Playwright's `steps` and `isBenchmark`. The summary of
  `test_summary` has a `benchmarkCount`, and `scan_diagnostics` filters by the new codes `empty-title` and
  `bench-outside-benchmark-file`. The server instructions and the description of `get_tests` name the new data.

## 0.1.0

### Minor Changes

- [#2](https://github.com/Huldoser/test-inventory-mcp/pull/2) [`ad3027a`](https://github.com/Huldoser/test-inventory-mcp/commit/ad3027ac922fa63a135e70c4035bc817625b08bf) - An MCP server for test-inventory, with four read-only tools: `test_summary` counts tests by state, tag or file,
  `find_tests` lists the tests that match filters, `get_tests` returns every key of tests by id, and `scan_diagnostics`
  lists the problems the scan found. It serves both the 2026-07-28 revision of MCP and 2025 clients over stdio.
