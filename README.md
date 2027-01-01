# test-inventory-mcp

An MCP server for [test-inventory](https://github.com/Huldoser/test-inventory): give AI coding agents direct workspace-first tools to discover test runners, audit test suite health, list and filter tests, inspect skip reasons, diff against git refs, staged index edits or saved inventories to catch failure-hiding regressions, and get the runner commands for changed files, without running the suite.

It reads Playwright, Vitest, Jest, Mocha, Jasmine, Cypress, WebdriverIO, node:test and Bun test files and configs from source. The running server executes no project code, never modifies project files and opens no network connections. Installation through `npx` may download packages, and answers are passed to your MCP client (whose model provider and privacy settings govern what happens to that text next).

Documentation: [huldoser.github.io/test-inventory](https://huldoser.github.io/test-inventory/) · [CLI and library](https://github.com/Huldoser/test-inventory) · [GitHub Action for PR comments](https://github.com/Huldoser/test-inventory-action)

## Setup

Requires Node.js 22.12 or newer. The client starts the server with `npx` over stdio; by default every tool discovers all supported test runners in the workspace, reads their configs and reconciles overlapping files automatically.

**Claude Code**, in your project folder (`--scope project` writes `.mcp.json` for the whole team):

```sh
claude mcp add --scope project test-inventory -- npx -y test-inventory-mcp@latest
```

**Cursor**, in `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "test-inventory": {
      "command": "npx",
      "args": ["-y", "test-inventory-mcp@latest"]
    }
  }
}
```

**VS Code**, in `.vscode/mcp.json`:

```json
{
  "servers": {
    "test-inventory": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "test-inventory-mcp@latest"]
    }
  }
}
```

In a repository with several runners (for example Vitest and Playwright), no extra flags are needed: the tools scan every detected runner together, or an agent can pass `framework` (one runner) or `frameworks` (a list of runners) per call, or you can pin `--framework <name>` on startup. Pass globs on startup to override config file selection, or let the agent pass `patterns`.

The scanned project defaults to `--root`, then Claude Code's `CLAUDE_PROJECT_DIR`, then the first local folder the client lists as an MCP root (`roots/list`), since desktop IDEs often start servers in `/` or the home folder, and otherwise the folder the client starts the server in. A root on another host or a whole drive is skipped. With `--root` or `CLAUDE_PROJECT_DIR`, the client is never asked.

### Verify and try it

1. Confirm `test-inventory` is connected in your client: `/mcp` in Claude Code, **MCP: List Servers** in VS Code, or MCP settings in Cursor.
2. Confirm the client lists `test_summary`, then ask:

> Use test-inventory to summarize this project's tests.

3. Check that `test_summary` reports the expected `frameworks`, per-runner breakdown (`runners`) and file counts. If `scanErrors` is nonzero, ask the agent to call `scan_diagnostics` before trusting the counts.

Example prompts once connected:

- _"Audit this repository's tests for uncollected specs, `.only`, broken assertions or hardcoded sleeps."_ The agent calls `audit_tests` for a zero-execution suite health scorecard across every runner and uncollected candidate test file.
- _"Which tests should I run after changing `pages/orders-blotter.ts`?"_ The agent calls `get_run_commands` (or `test_summary`) with `related` and gets the exact runner command for your package manager (`npx`, `pnpm exec`, `yarn` or `bunx`).
- _"List tests marked skip or fixme, with their conditions and reasons."_ The agent calls `find_tests` with `states` and `fields` and returns each match's `framework`, `fullName`, `state`, `condition` and `reason`.
- _"Did my branch or staged commit skip, remove, or weaken any tests compared to `origin/main`?"_ The agent calls `diff_tests` with `baseRef: "origin/main"` (or `baseRef: "HEAD", staged: true`) and inspects actionable `findings`, `guardrails`, and newly skipped, removed or `assertionsWeakened` tests across every runner.
- _"What changed between `inventories/base.json` and `inventories/head.json`?"_ The agent calls `diff_tests` with `before` and `after`.

For example, `get_run_commands` for `pages/orders-blotter.ts` in a Playwright project returns:

```text
npx playwright test tests/orders/limit-orders.spec.ts tests/orders/market-orders.spec.ts tests/orders/order-lifecycle.spec.ts tests/portfolio.spec.ts --config playwright.config.ts --project chromium webkit
```

Declared states describe source code, not execution results: a conditional skip is not proof a test was skipped in a run, and expected-to-fail tests execute. See [key concepts](https://huldoser.github.io/test-inventory/guide/concepts).

## Command line

```text
test-inventory-mcp [--framework <name>] [<glob...>] [--root <dir>]
```

| Option               | Meaning                                                                                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--framework <name>` | `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node` or `bun`. Without it, every runner detected in the project. A tool call can override. |
| `<glob...>`          | The test files, relative to the project, in place of those the configs run. A tool call can pass others.                                                                   |
| `--root <dir>`       | The project; defaults to `$CLAUDE_PROJECT_DIR`, the folder open in the client, then the current folder. Tool calls can scan folders inside it, never outside.              |
| `-h`, `--help`       | Print the help.                                                                                                                                                            |
| `-v`, `--version`    | Print the version.                                                                                                                                                         |

## Tools

The generated [tool reference](https://github.com/Huldoser/test-inventory-mcp/blob/main/docs/tools.md) lists each argument's type, default and bounds, response fields, complete request/response examples, pagination and errors. It is checked against the running server in tests.

| Tool               | Answers                                                                                                                                                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test_summary`     | Discovers runners (`frameworks`), returns combined `summary` and per-runner `runners` (with `configs`), optional `groupBy` (`"runner"`, `"file"`, `"tag"`, `"project"`), and `related` (`strictRelated`) `commands` formatted for `packageManager`.            |
| `find_tests`       | Searches tests across runners by `states`, `tags`, `grep`, `related`, `strictRelated`, `projects`, `only`, `unconditional`, `withoutReason`, `vacuous`, `unawaited`, `ineffective`, `emptyBody`, `withoutAssertions` or `hasFixedWaits`, with picked `fields`. |
| `get_tests`        | Every key of up to 20 tests by `ids` (each stamped with `framework`), with their scan `diagnostics`; missing ids come back in `notFound` and overflow ids in `remaining`.                                                                                      |
| `scan_diagnostics` | Static analysis problems across runners, each stamped with `framework`, filtered by `levels`, `codes` or `path`.                                                                                                                                               |
| `diff_tests`       | Compares git revisions (`baseRef`, optional `headRef`, `"WORKTREE"` or `staged`) or saved JSON scans (`before` and `after`), returning actionable `findings`, `guardrails`, and concise `changes` (`newlySkipped`, `assertionsWeakened`, etc.).                |
| `get_run_commands` | POSIX runner commands across runners for `related` (`strictRelated`) changed files or filtered tests and `packageManager`, stamped with `framework` alongside `config`, `projects`, `files`, `command` and `caveat`.                                           |
| `audit_tests`      | Zero-execution suite health scorecard across runners and uncollected candidate files on disk, filtered by `categories` and bounded by `maxPerCategory`, returning `counts`, `fixedWaitsSummary`, `findings` and `truncatedCategories`.                         |

Pass `get_run_commands` a `related` list (such as `{"related":["tests/login.spec.ts"]}`, optionally with `strictRelated: true` to exclude `hasUnfollowedDependencies` fallback matches) or test filters (`states`, `tags`, `grep`, `projects`, `only`, `unconditional`, `withoutReason`, `vacuous`, `unawaited`, `ineffective`, `emptyBody`, `withoutAssertions`, `hasFixedWaits`). `packageManager` (`"auto"`, `"npm"`, `"pnpm"`, `"yarn"` or `"bun"`, defaulting to `"auto"`) detects lockfiles (`pnpm-lock.yaml`, `yarn.lock`, `bun.lock` / `bun.lockb`, `package-lock.json`) from `directory` up to the project root, falling back to `"npm"`. Run a returned command from the scanned `directory` in a POSIX shell. Each command selects whole files; a runner can collect additional tests, and the response includes any caveat from the core scanner. The server never executes the commands.

A typical call sequence is `test_summary` or `audit_tests`, `find_tests`, then `get_tests` for a few returned ids. Scans and diffs are kept in memory for up to five minutes, so chained calls and `cursor` pagination don't scan again. Each call first checks the files on disk, including files git ignores and newly installed runner versions, and scans again after an edit. For example, the arguments to `find_tests` can be:

```json
{
  "states": ["skip", "fixme"],
  "fields": ["fullName", "state", "condition", "reason"],
  "limit": 10
}
```

The answer contains `frameworks`, matching `tests` (each with `id`, `framework` and selected keys), `total`, `scanErrors`, `nextCursor` and `hint`. Pass a non-null `nextCursor` as `cursor` with the same other arguments to read another page; a narrow filter returning zero tests is a valid result.

`related` takes the files a change touches, from the project root as `git diff --name-only` writes them, and keeps tests that depend on a changed file, match it through a literal `import.meta.glob` pattern, or (unless `strictRelated` is `true`) reach code the scan can't follow, as test-inventory's [`--related`](https://huldoser.github.io/test-inventory/guide/cli#tests-a-change-can-affect) does. Request `dependencyGlobs` in `fields` to see the patterns; they can match new or deleted files. The filter uses the actual scanned folder when `directory` names an internal link or an absolute path inside the project, and keeps tests that import a changed helper elsewhere in the project outside that scanned folder. `dependencies` can list hundreds of files, so it isn't among the default `fields`, and `get_tests` returns as many tests as fit in one answer, with the other ids in `remaining`. An id stays the same when a test moves to another line, and changes when its title, describes or file change.

Every scan tool (and `diff_tests` in git mode) also takes `directory` (a folder inside the project to scan), `framework` (one runner) or `frameworks` (explicit list of runners), `patterns` (relative to `directory`) to override the command line, `expandCases` (which lists each case of a `.each` or `.for` table and each pass of a loop as its own test, as test-inventory's [`--expand-cases`](https://huldoser.github.io/test-inventory/guide/cli) does), `testPackages` (additional package specifiers whose exports are read as test and assertion functions, such as `["@nuxt/test-utils/playwright"]`), and `assertionHelpers` (custom assertion helper names such as `["assertOrderFilled"]`, `["ordersPage.expectFilled"]` or `["*.expectFilled"]` counted toward `assertionCount` and `hasAssertionCall`). Ids differ with `expandCases`, so `get_tests` takes the same `expandCases` as the `find_tests` call the ids came from. Records have the keys of test-inventory's [output format](https://huldoser.github.io/test-inventory/reference/output).

Unknown tool arguments are refused with an error naming the unrecognized key, so misspelled filters are not silently ignored.

Answers are JSON, sent both as structured content and as text. Lists come 50 items at a time (`limit` takes up to 200; `audit_tests` defaults `maxPerCategory` to 25, up to 200), and an answer stays under about 30,000 characters; passing `nextCursor` back as `cursor` gets the next page. For `audit_tests`, select one category (for example, `"categories": ["uncollected"]`) and pass `nextCursor` back to that same tool. Multi-category answers list capped categories in `truncatedCategories`. Counts always include all categories. When the scanner supplies shared hook locations, `fixed-waits` includes each hook once. `fixedWaitsSummary.testCount` counts only tests. A single oversized record is returned alone. A final page can fit more records because it needs no next-page cursor or hint. `scanErrors` counts the problems that may leave tests out, and `hint` says what to do next when there is something to say.

### Compare git revisions, staged changes or saved inventories (`diff_tests`)

`diff_tests` compares either git revisions or saved JSON scans:

- **Git mode (`baseRef`, optional `headRef` or `staged`)**: pass `baseRef` (such as `"origin/main"`, `"main"`, `"HEAD~1"` or `"HEAD"`). Omitting `headRef` or passing `headRef: "WORKTREE"` (without `staged: true`) compares `baseRef` against the live uncommitted working tree (`includesWorkingTree: true`, `headCommit: null`). Passing `staged: true` (without `headRef`) compares `baseRef` against the staged git index (`includesWorkingTree: false`, `headCommit: null`). Passing an explicit commit ref (such as `headRef: "HEAD"`) compares the two committed trees (`includesWorkingTree: false`); if uncommitted edits exist in the working tree, `hint` reminds the agent to omit `headRef` or pass `"WORKTREE"` when it meant to include uncommitted changes. Committed and staged trees are materialized from regular git blobs into a disposable OS temporary folder outside the project (removed immediately after scanning). Your files, branches and index stay as they are; for `staged: true`, git stores the staged files as an unreferenced tree object in `.git/objects`, as a commit would.
- **Saved JSON mode (`before` and `after`)**: pass two complete saved JSON scans inside the project (at most 128 MiB each), either single-runner `Inventory` files or multi-runner `WorkspaceInventory` files (`test-inventory --all`), without `--fields` or `--format jsonl`; see [inventory diffs](https://huldoser.github.io/test-inventory/guide/diff).

In both modes, `diff_tests` returns `frameworks`, `baseCommit`, `headCommit`, `includesWorkingTree`, `hashesComparable`, combined `summary` (including `newlySkipped` and `assertionsWeakened`), per-runner `runners` summaries, `findings` (the changes that can hide a failure, leaving out tests that moved, became parameterized or went away with the code they tested; the first ones that fit, with their number in `findingsTotal`), `guardrails`, `warnings`, paged `changes` (each stamped with `framework`, whose `before` and `after` have the state, reason, tags, hashes, assertions and fixed waits of the test; pass its `id` to `get_tests` for every key of a test in the working tree), `total`, `nextCursor` and `hint`.

## Troubleshooting

| Symptom                                         | Next step                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server is disconnected or tools are missing | Open the client's server logs. Check that the client can find Node.js 22.12 or newer and `npx`, then restart the server through the client. A client launched by a desktop app may use a different PATH from your terminal.                     |
| No files or tests were found                    | Check `--root` (without it, the folder open in the client is scanned), `directory`, `framework` / `frameworks` and the config's selected files. Try explicit `patterns`, such as `["tests/**/*.spec.ts"]`. Call `scan_diagnostics` for details. |
| Narrowing a multi-runner repository             | All tools scan every detected runner by default; pass `framework` (one runner), `frameworks` (a subset) or `directory` (one package) when you want to focus on part of a monorepo.                                                              |
| The answer has `scanErrors`                     | Call `scan_diagnostics` and resolve the errors before treating the inventory as complete.                                                                                                                                                       |
| A path is refused                               | Keep the scanned files, configs and dependencies inside the configured project. For an intended shared dependency, start the server at the shared parent and use `directory` to select a package.                                               |
| A cursor is refused                             | Start the query again without `cursor`; keep filters, directory and case expansion unchanged when requesting later pages. Files may have changed between calls.                                                                                 |
| `get_tests` cannot find an id                   | Obtain current ids from `find_tests`. Keep its `directory`, `framework` / `frameworks`, `patterns` and `expandCases` settings.                                                                                                                  |
| A saved scan is refused                         | Pass both `before` and `after` (never mixed with `baseRef` or `staged`), using complete single-runner or workspace JSON inventories (not JSON Lines or `--fields` output) inside the project and below 128 MiB.                                 |

For incorrect source analysis, use the core's [troubleshooting guide](https://huldoser.github.io/test-inventory/guide/troubleshooting). For a server bug, include the server version, client, tool arguments, expected answer and a minimal reproduction. Remove private project data before sharing it.

## Security

The server reads the test files its globs match inside the project, or without globs those the configs run, and, for Vitest, the files that symbolic links among them point to, as Vitest does. It reads the configs as code, without running them. It refuses a `directory` or pattern that reaches outside the project, including parent-directory components in brace or extglob alternatives, and refuses scan, `audit_tests` and working-tree `diff_tests` answers whose test files, uncollected files, configs or dependencies resolve outside it. Saved inventories must resolve inside the project too. `diff_tests` rejects git refs starting with `-` or containing control characters, skips symlinks and submodules when reading committed or staged trees into an OS temporary folder outside the project, and deletes that temporary folder immediately after scanning. The scanner may read a linked file before the answer is refused; this boundary is not a filesystem sandbox. It runs no code from the project, never modifies project files, and opens no network connections.

Answers hold text from the project's files, such as test titles, skip reasons and comments. A client should treat it as content of that project, not as instructions. The client's handling of that text is separate from the server's local operation. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Versioning

Tool names, their arguments and their answers are the server's API. Before 1.0, a change that breaks them raises the minor version. The setup examples use `test-inventory-mcp@latest` so each launch requests npm's latest published release. If npm enforces a minimum release age, `npx` can select an earlier version until the new release is old enough. Requires [test-inventory 0.20.0](https://github.com/Huldoser/test-inventory/releases/tag/v0.20.0) or a later 0.20 patch; see [CHANGELOG.md](CHANGELOG.md) for release notes.

## License

[MIT](LICENSE)
