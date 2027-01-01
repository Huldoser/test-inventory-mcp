# MCP tool reference

Generated from the server's tool schemas and real calls. Regenerate with `npm run docs:tools`; `npm run docs:check` checks drift.

These examples scan a disposable copy of the made-up trading app. A login test is marked skip in the working tree after the initial commit. No project code is executed.

The request examples show the tool name and arguments, without a JSON-RPC envelope. Responses show the complete structuredContent object; the server also returns the same JSON as text. Paths are relative to the configured project.

- [test_summary](#test_summary)
- [find_tests](#find_tests)
- [get_tests](#get_tests)
- [scan_diagnostics](#scan_diagnostics)
- [diff_tests](#diff_tests)
- [get_run_commands](#get_run_commands)
- [audit_tests](#audit_tests)

## Shared behavior

- All seven tools are workspace-first by default: when `--framework` was not pinned at startup and neither `framework` nor `frameworks` is passed, each call discovers every supported runner in `directory` and reconciles overlapping files.
- Scans and diffs are kept in memory for up to five minutes, so pagination and chained tool calls do not scan again. Each call first checks the files on disk, including those git ignores, and scans again after an edit.
- Input objects reject unknown keys. Keep the other arguments unchanged when passing nextCursor back as cursor.
- A null nextCursor ends pagination. get_tests uses remaining ids instead of a cursor when a response is full.
- directory and related paths are relative to the configured server root. patterns and diagnostic path are relative to directory; narrowing directory does not change the base of related.
- For conditional counts, use test_summary with the same filters and read summary.conditionalCount. When counting records, request isConditional explicitly and retrieve every page.
- No matches is a successful empty result. scanErrors counts errors that may leave tests out; call scan_diagnostics before trusting completeness.
- A declared conditional state is not a run result. Expected failures execute. Related tests are candidates, not proof that other tests are safe to omit.

## test_summary

Available since MCP 0.1.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Discovers runners and counts tests by state, tag and annotation across the workspace without running tests. Returns combined `summary`, per-runner `runners` (version, summary, configs, scanErrors), optional paged `groups` (`groupBy`: "runner", "file", "tag", "project"), and POSIX `commands` when `related` is passed (`[]` otherwise).

### Arguments

| Field              | Type     | Required | Description                                                                                                                                                                          |
| ------------------ | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `directory`        | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                     |
| `framework`        | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                    |
| `frameworks`       | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`. |
| `patterns`         | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                             |
| `expandCases`      | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                 |
| `testPackages`     | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                   |
| `assertionHelpers` | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                          |
| `states`           | string[] | No       | Match any of these test states. Minimum items: 1. Each item: Values: `active`, `skip`, `fixme`, `todo`, `expectedToFail`, `notLoaded`.                                               |
| `tags`             | string[] | No       | Match any of these tags (e.g. ["@smoke"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                           |
| `grep`             | string   | No       | Case-insensitive regex on `fullName`. Minimum length: 1.                                                                                                                             |
| `related`          | string[] | No       | Changed paths relative to project root (`git diff --name-only`). Each item: Minimum length: 1.                                                                                       |
| `strictRelated`    | boolean  | No       | Exclude `hasUnfollowedDependencies` fallback matches from `related`.                                                                                                                 |
| `packageManager`   | string   | No       | What runs the runner. Default "auto": by the nearest lockfile up to root, else "npm". Values: `auto`, `npm`, `pnpm`, `yarn`, `bun`.                                                  |
| `groupBy`          | string   | No       | Group matching counts by runner, file, tag or project. Values: `runner`, `file`, `tag`, `project`.                                                                                   |
| `limit`            | integer  | No       | Max items per page. Default: `50`. Minimum: 1. Maximum: 200.                                                                                                                         |
| `cursor`           | string   | No       | `nextCursor` from previous page. Minimum length: 1.                                                                                                                                  |

### Response fields

| Field        | Type                | Required | Description                                                                 |
| ------------ | ------------------- | -------- | --------------------------------------------------------------------------- |
| `frameworks` | Framework[]         | Yes      | Scanned runners in canonical order.                                         |
| `summary`    | Summary             | Yes      | Combined counts over matching tests across scanned runners.                 |
| `runners`    | RunnerSummary[]     | Yes      | Per-runner version, summary, configs and error count in `frameworks` order. |
| `groups`     | Group[] or null     | Yes      | One page of grouped counts when `groupBy` is set; null otherwise.           |
| `total`      | integer or null     | Yes      | Total groups across all pages when `groupBy` is set; null otherwise.        |
| `nextCursor` | string or null      | Yes      | Cursor for next page, or null on last page.                                 |
| `commands`   | StampedRunCommand[] | Yes      | POSIX runner commands when `related` is passed; `[]` otherwise.             |
| `scanErrors` | integer             | Yes      | Error-level scan diagnostics; tests may be missing when nonzero.            |
| `hint`       | string or null      | Yes      | Next-step guidance when applicable.                                         |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "test_summary",
  "arguments": {
    "states": ["skip", "fixme"],
    "groupBy": "file",
    "limit": 2
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "summary": {
    "fileCount": 11,
    "suiteCount": 5,
    "testCount": 8,
    "activeCount": 0,
    "skipCount": 4,
    "fixmeCount": 4,
    "todoCount": 0,
    "expectedToFailCount": 0,
    "notLoadedCount": 0,
    "onlyCount": 0,
    "conditionalCount": 6,
    "parallelCount": 0,
    "serialCount": 0,
    "parameterizedCount": 0,
    "inLoopCount": 0,
    "inConditionCount": 0,
    "inFunctionCount": 0,
    "typeTestCount": 0,
    "benchmarkCount": 0,
    "diagnosticCount": 0,
    "tagCounts": {
      "@orders": 1,
      "@smoke": 2
    },
    "annotationCounts": {
      "issue": 1
    }
  },
  "runners": [
    {
      "framework": "playwright",
      "frameworkVersion": "1.63.0",
      "summary": {
        "fileCount": 11,
        "suiteCount": 5,
        "testCount": 8,
        "activeCount": 0,
        "skipCount": 4,
        "fixmeCount": 4,
        "todoCount": 0,
        "expectedToFailCount": 0,
        "notLoadedCount": 0,
        "onlyCount": 0,
        "conditionalCount": 6,
        "parallelCount": 0,
        "serialCount": 0,
        "parameterizedCount": 0,
        "inLoopCount": 0,
        "inConditionCount": 0,
        "inFunctionCount": 0,
        "typeTestCount": 0,
        "benchmarkCount": 0,
        "diagnosticCount": 0,
        "tagCounts": {
          "@orders": 1,
          "@smoke": 2
        },
        "annotationCounts": {
          "issue": 1
        }
      },
      "configs": [
        {
          "relativeFilePath": "playwright.config.ts",
          "extends": [],
          "projects": [
            {
              "name": "chromium",
              "testDir": "tests",
              "dependencies": [],
              "recording": {
                "trace": {
                  "value": "on-first-retry",
                  "source": null
                },
                "video": null,
                "screenshot": null
              }
            },
            {
              "name": "webkit",
              "testDir": "tests",
              "dependencies": [],
              "recording": {
                "trace": {
                  "value": "on-first-retry",
                  "source": null
                },
                "video": null,
                "screenshot": null
              }
            },
            {
              "name": "mobile-smoke",
              "testDir": "tests",
              "dependencies": [],
              "recording": {
                "trace": {
                  "value": "on-first-retry",
                  "source": null
                },
                "video": null,
                "screenshot": null
              }
            }
          ]
        }
      ],
      "scanErrors": 0
    }
  ],
  "commands": [],
  "scanErrors": 0,
  "groups": [
    {
      "key": "tests/alerts.spec.ts",
      "testCount": 3,
      "activeCount": 0,
      "skipCount": 3,
      "fixmeCount": 0,
      "todoCount": 0,
      "expectedToFailCount": 0,
      "notLoadedCount": 0
    },
    {
      "key": "tests/login.spec.ts",
      "testCount": 2,
      "activeCount": 0,
      "skipCount": 1,
      "fixmeCount": 1,
      "todoCount": 0,
      "expectedToFailCount": 0,
      "notLoadedCount": 0
    }
  ],
  "total": 4,
  "nextCursor": "eyJvZmZzZXQiOjIsImRpZ2VzdCI6IjUzZTdkYWM0ZTkxZjk2OGQifQ",
  "hint": "Showing 2 of 4. Pass nextCursor as `cursor` for more, or narrow the filters."
}
```

## find_tests

Available since MCP 0.1.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Searches and filters tests across workspace runners without running them. Each item includes `id`, `framework` and requested `fields` (default: fullName, relativeFilePath, lineStart, state, reason, condition, tags). Filters combine with AND; array values match with OR. Pass returned `id`s to get_tests for complete records.

### Arguments

| Field               | Type     | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | -------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `directory`         | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `framework`         | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `frameworks`        | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `patterns`          | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `expandCases`       | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `testPackages`      | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `assertionHelpers`  | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `states`            | string[] | No       | Match any of these test states. Minimum items: 1. Each item: Values: `active`, `skip`, `fixme`, `todo`, `expectedToFail`, `notLoaded`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tags`              | string[] | No       | Match any of these tags (e.g. ["@smoke"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `grep`              | string   | No       | Case-insensitive regex on `fullName`. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `related`           | string[] | No       | Changed paths relative to project root (`git diff --name-only`). Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `strictRelated`     | boolean  | No       | Exclude `hasUnfollowedDependencies` fallback matches from `related`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `projects`          | string[] | No       | Match any of these config project names. Minimum items: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `only`              | boolean  | No       | Keep `.only`-focused tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `unconditional`     | boolean  | No       | Keep tests with unconditional state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `withoutReason`     | boolean  | No       | Keep non-active tests (except notLoaded) lacking a reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `vacuous`           | boolean  | No       | Keep tests whose `vacuousAssertionCount` is above 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `unawaited`         | boolean  | No       | Keep tests whose `unawaitedAssertionCount` is above 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ineffective`       | boolean  | No       | Keep tests whose `ineffectiveAssertionCount` is above 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `emptyBody`         | boolean  | No       | Keep tests with an empty body (`hasEmptyBody`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `withoutAssertions` | boolean  | No       | Keep active non-type/benchmark non-empty tests without recognized assertions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `hasFixedWaits`     | boolean  | No       | Keep tests with fixed waits of a known or a computed length.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `fields`            | string[] | No       | TestRecord keys besides `id` and `framework`. Default: fullName, relativeFilePath, lineStart, state, reason, condition, tags. Minimum items: 1. Each item: Values: `fixedWaits`, `id`, `bodyHash`, `dependencyHash`, `dependencies`, `hasUnfollowedDependencies`, `dependencyGlobs`, `unfollowedDependencies`, `suiteId`, `parentTestId`, `suitePath`, `relativeFilePath`, `fileName`, `lineStart`, `lineEnd`, `columnStart`, `columnEnd`, `declaredAt`, `title`, `titleWithoutTags`, `hasDynamicTitle`, `fullName`, `isTypeTest`, `state`, `isActive`, `isSkipped`, `isFixme`, `isTodo`, `isExpectedToFail`, `isNotLoaded`, `isOnly`, `isConditional`, `condition`, `reason`, `hasDynamicReason`, `stateSource`, `stateLine`, `isParallel`, `isSerial`, `tags`, `annotations`, `comments`, `locks`, `meta`, `hooks`, `timeout`, `isSlow`, `slowCondition`, `retries`, `retryDelay`, `retryCondition`, `repeats`, `timeoutSource`, `retriesSource`, `repeatsSource`, `timeoutConfigText`, `retriesConfigText`, `repeatsConfigText`, `fixtures`, `hasAssertionCall`, `assertionCount`, `weakAssertionCount`, `vacuousAssertionCount`, `unawaitedAssertionCount`, `ineffectiveAssertionCount`, `specificAssertions`, `expectCount`, `expectedAssertions`, `expectsAssertions`, `hasEmptyBody`, `steps`, `isBenchmark`, `isParameterized`, `caseCount`, `caseIndex`, `isInLoop`, `isInCondition`, `isInFunction`, `projects`. |
| `limit`             | integer  | No       | Max items per page. Default: `50`. Minimum: 1. Maximum: 200.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cursor`            | string   | No       | `nextCursor` from previous page. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### Response fields

| Field        | Type           | Required | Description                                                                          |
| ------------ | -------------- | -------- | ------------------------------------------------------------------------------------ |
| `frameworks` | Framework[]    | Yes      | Scanned runners in canonical order.                                                  |
| `total`      | integer        | Yes      | Total matching items across pages.                                                   |
| `nextCursor` | string or null | Yes      | Cursor for next page, or null on last page.                                          |
| `tests`      | PickedTest[]   | Yes      | One page of matching tests stamped with `framework`, in runner, file and line order. |
| `scanErrors` | integer        | Yes      | Error-level scan diagnostics; tests may be missing when nonzero.                     |
| `hint`       | string or null | Yes      | Next-step guidance when applicable.                                                  |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "find_tests",
  "arguments": {
    "states": ["skip", "fixme"],
    "fields": ["fullName", "state", "condition", "reason"],
    "limit": 2
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "total": 8,
  "tests": [
    {
      "id": "006bcf2289191aef",
      "framework": "playwright",
      "fullName": "price alerts > notifies when the price crosses above the alert",
      "state": "skip",
      "condition": "isMarketClosed()",
      "reason": "Alerts only trigger while the market is open"
    },
    {
      "id": "4ef5fcb2d36793f3",
      "framework": "playwright",
      "fullName": "price alerts > does not notify for a price that was never reached",
      "state": "skip",
      "condition": "isMarketClosed()",
      "reason": "Alerts only trigger while the market is open"
    }
  ],
  "nextCursor": "eyJvZmZzZXQiOjIsImRpZ2VzdCI6IjM1ZTVhNWNlZTJjY2Y3ZDEifQ",
  "scanErrors": 0,
  "hint": "Showing 2 of 8. Pass nextCursor as `cursor` for more, or narrow the filters."
}
```

## get_tests

Available since MCP 0.1.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Fetches complete `TestRecord` objects (stamped with `framework`) and their `diagnostics` for up to 20 `ids` across the workspace without running tests. Missing ids return in `notFound`; oversized responses defer overflow ids to `remaining`. Pass the same `expandCases` value used in find_tests.

### Arguments

| Field              | Type     | Required | Description                                                                                                                                                                          |
| ------------------ | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `directory`        | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                     |
| `framework`        | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                    |
| `frameworks`       | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`. |
| `patterns`         | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                             |
| `expandCases`      | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                 |
| `testPackages`     | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                   |
| `assertionHelpers` | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                          |
| `ids`              | string[] | Yes      | Test ids from find_tests (max 20). Minimum items: 1. Maximum items: 20. Each item: Minimum length: 1.                                                                                |

### Response fields

| Field         | Type                | Required | Description                                                                      |
| ------------- | ------------------- | -------- | -------------------------------------------------------------------------------- |
| `frameworks`  | Framework[]         | Yes      | Scanned runners in canonical order.                                              |
| `tests`       | StampedTestRecord[] | Yes      | Found test records stamped with `framework`, in `ids` order.                     |
| `diagnostics` | StampedDiagnostic[] | Yes      | Scan diagnostics associated with the returned tests.                             |
| `notFound`    | string[]            | Yes      | Requested ids absent from this scan.                                             |
| `remaining`   | string[]            | Yes      | Found ids deferred to keep the response under the size limit; request them next. |
| `scanErrors`  | integer             | Yes      | Error-level scan diagnostics; tests may be missing when nonzero.                 |
| `hint`        | string or null      | Yes      | Next-step guidance when applicable.                                              |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "get_tests",
  "arguments": {
    "ids": ["dbb8916ae393be67"]
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "tests": [
    {
      "framework": "playwright",
      "id": "dbb8916ae393be67",
      "bodyHash": "3bd267efc7ff4ded",
      "dependencyHash": "982829b5171266bc",
      "dependencies": [
        "fixtures/index.ts",
        "pages/login-page.ts",
        "playwright.config.ts",
        "test-data/accounts.ts",
        "tests/login.spec.ts"
      ],
      "hasUnfollowedDependencies": false,
      "dependencyGlobs": [],
      "unfollowedDependencies": [],
      "suiteId": "d9caec00cd2537da",
      "parentTestId": null,
      "suitePath": ["login"],
      "relativeFilePath": "tests/login.spec.ts",
      "fileName": "login.spec.ts",
      "lineStart": 25,
      "lineEnd": 29,
      "columnStart": 3,
      "columnEnd": 5,
      "declaredAt": null,
      "title": "asks for a one-time code on a new device",
      "titleWithoutTags": "asks for a one-time code on a new device",
      "hasDynamicTitle": false,
      "fullName": "login > asks for a one-time code on a new device",
      "isTypeTest": false,
      "state": "fixme",
      "isActive": false,
      "isSkipped": false,
      "isFixme": true,
      "isTodo": false,
      "isExpectedToFail": false,
      "isNotLoaded": false,
      "isOnly": false,
      "isConditional": false,
      "condition": null,
      "reason": null,
      "hasDynamicReason": false,
      "stateSource": "test",
      "stateLine": 25,
      "isParallel": false,
      "isSerial": false,
      "tags": ["@smoke"],
      "annotations": [],
      "comments": ["FIXME: TRD-301 the one-time code screen is behind a feature flag on staging"],
      "locks": [],
      "meta": null,
      "hooks": {
        "beforeAll": 0,
        "beforeEach": 1,
        "afterEach": 0,
        "afterAll": 0,
        "aroundEach": 0,
        "aroundAll": 0
      },
      "fixedWaits": {
        "perTestMs": 0,
        "sharedHookMs": 0,
        "hasNonLiteral": false,
        "hasVariableCount": false,
        "traversalLimited": false
      },
      "timeout": null,
      "isSlow": false,
      "slowCondition": null,
      "retries": null,
      "retryDelay": null,
      "retryCondition": null,
      "repeats": null,
      "timeoutSource": null,
      "retriesSource": "config",
      "repeatsSource": null,
      "timeoutConfigText": null,
      "retriesConfigText": "process.env.CI ? 2 : 0",
      "repeatsConfigText": null,
      "fixtures": ["loginPage", "context"],
      "hasAssertionCall": null,
      "assertionCount": 1,
      "weakAssertionCount": 0,
      "vacuousAssertionCount": 0,
      "unawaitedAssertionCount": 0,
      "ineffectiveAssertionCount": 0,
      "specificAssertions": ["toBeVisible:646ca7d1"],
      "expectCount": 1,
      "expectedAssertions": null,
      "expectsAssertions": false,
      "hasEmptyBody": false,
      "steps": [],
      "isBenchmark": false,
      "isParameterized": false,
      "caseCount": null,
      "caseIndex": null,
      "isInLoop": false,
      "isInCondition": false,
      "isInFunction": false,
      "projects": ["chromium", "webkit", "mobile-smoke"]
    }
  ],
  "diagnostics": [],
  "notFound": [],
  "remaining": [],
  "scanErrors": 0,
  "hint": null
}
```

## scan_diagnostics

Available since MCP 0.1.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Lists static analysis diagnostics across workspace runners, each stamped with `framework`. Level "error" means missing tests or runner-fatal issues (parse/import errors, undefined tags, forbidden `.only`); level "warning" means dynamic or approximate metadata. Filter by `levels`, `codes` or `path`.

### Arguments

| Field              | Type     | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `directory`        | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `framework`        | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `frameworks`       | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `patterns`         | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `expandCases`      | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `testPackages`     | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `assertionHelpers` | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `levels`           | string[] | No       | Filter by diagnostic levels. Minimum items: 1. Each item: Values: `error`, `warning`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `codes`            | string[] | No       | Filter by diagnostic codes. Minimum items: 1. Each item: Values: `unresolved-test-import`, `parse-error`, `read-error`, `framework-mismatch`, `unresolved-tag`, `unresolved-annotation`, `unresolved-cases`, `unresolved-iterator`, `cases-not-expanded`, `test-in-loop`, `dynamic-title`, `duplicate-title`, `duplicate-id`, `internal-error`, `invalid-hook`, `invalid-chain`, `skip-without-body`, `test-without-body`, `describe-not-called`, `async-describe`, `describe-throws`, `nested-test`, `tag-without-at`, `removed-api`, `invalid-fixture-argument`, `only-in-skipped-describe`, `config-may-change-state`, `undefined-tag`, `symlink-ignored`, `invalid-import`, `globals-not-enabled`, `unknown-framework-version`, `unsupported-framework-version`, `local-test-object`, `state-in-helper`, `unresolved-option`, `dynamic-reason`, `no-files-matched`, `unsupported-file`, `approximate-framework-version`, `test-in-function`, `empty-title`, `bench-outside-benchmark-file`, `config-value-unknown`, `file-not-run`, `forbidden-only`, `dependency-not-followed`. |
| `path`             | string   | No       | File or folder prefix relative to `directory`. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `limit`            | integer  | No       | Max items per page. Default: `50`. Minimum: 1. Maximum: 200.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cursor`           | string   | No       | `nextCursor` from previous page. Minimum length: 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

### Response fields

| Field         | Type                | Required | Description                                                                 |
| ------------- | ------------------- | -------- | --------------------------------------------------------------------------- |
| `frameworks`  | Framework[]         | Yes      | Scanned runners in canonical order.                                         |
| `total`       | integer             | Yes      | Total matching items across pages.                                          |
| `nextCursor`  | string or null      | Yes      | Cursor for next page, or null on last page.                                 |
| `diagnostics` | StampedDiagnostic[] | Yes      | One page of diagnostics stamped with `framework`, in runner and file order. |
| `hint`        | string or null      | Yes      | Next-step guidance when applicable.                                         |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "scan_diagnostics",
  "arguments": {
    "levels": ["error"],
    "limit": 2
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "total": 0,
  "diagnostics": [],
  "nextCursor": null,
  "hint": null
}
```

## diff_tests

Available since MCP 0.19.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Compares tests across git revisions (`baseRef`, optional `headRef` or `staged: true`) or two saved JSON scans (`before`, `after` — single-runner or workspace) without running tests. Omitting `headRef` or passing "WORKTREE" compares `baseRef` against the live uncommitted working tree (`includesWorkingTree: true`). `findings` are the changes that can hide a failure; `changes` pages every added, removed, renamed, moved, `newlySkipped` and `assertionsWeakened` test with the fields a review needs (get_tests has the rest). `assertionsWeakened` means the test checks less than before; merging assertions or moving them to another test is not reported.

### Arguments

| Field              | Type     | Required | Description                                                                                                                                                                          |
| ------------------ | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `baseRef`          | string   | No       | Base git ref (branch, tag or commit SHA). Minimum length: 1.                                                                                                                         |
| `headRef`          | string   | No       | Head git ref, or "WORKTREE" (or omit) to include uncommitted working-tree edits. Minimum length: 1.                                                                                  |
| `staged`           | boolean  | No       | Compare `baseRef` against staged git index changes; do not combine with `headRef`.                                                                                                   |
| `before`           | string   | No       | Old saved JSON scan relative to root (max 128 MiB). Minimum length: 1.                                                                                                               |
| `after`            | string   | No       | New saved JSON scan relative to root (max 128 MiB). Minimum length: 1.                                                                                                               |
| `directory`        | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                     |
| `framework`        | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                    |
| `frameworks`       | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`. |
| `patterns`         | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                             |
| `expandCases`      | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                 |
| `testPackages`     | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                   |
| `assertionHelpers` | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                          |
| `limit`            | integer  | No       | Max items per page. Default: `50`. Minimum: 1. Maximum: 200.                                                                                                                         |
| `cursor`           | string   | No       | `nextCursor` from previous page. Minimum length: 1.                                                                                                                                  |

### Response fields

| Field                 | Type                | Required | Description                                                                                                 |
| --------------------- | ------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `frameworks`          | Framework[]         | Yes      | Canonical list of runners present in either side of the comparison.                                         |
| `baseCommit`          | string or null      | Yes      | Resolved 40-character git SHA of `baseRef`, or null for saved JSON files.                                   |
| `headCommit`          | string or null      | Yes      | Resolved 40-character git SHA of `headRef`, or null for the working tree, staged index or saved JSON files. |
| `includesWorkingTree` | boolean             | Yes      | True when the head side scanned the live working tree (`headRef` omitted or "WORKTREE").                    |
| `beforeToolVersion`   | string              | Yes      | test-inventory version of the base scan.                                                                    |
| `afterToolVersion`    | string              | Yes      | test-inventory version of the head scan.                                                                    |
| `hashesComparable`    | boolean             | Yes      | Whether body/dependency hashes and rename/weakened-assertion checks are comparable.                         |
| `summary`             | DiffSummary         | Yes      | Combined change category counts across compared runners.                                                    |
| `runners`             | DiffRunner[]        | Yes      | Per-runner diff summary, change count and warnings in `frameworks` order.                                   |
| `findings`            | DiffFinding[]       | Yes      | Changes that can hide a failure, tests first; the same on every page.                                       |
| `findingsTotal`       | integer             | Yes      | Total findings; more than `findings` holds when they would not fit.                                         |
| `guardrails`          | GuardrailChange[]   | Yes      | Config, script, workflow and uncollected-file guardrail weakenings.                                         |
| `warnings`            | string[]            | Yes      | Comparison warnings (such as tool version mismatch or scan errors).                                         |
| `changes`             | StampedTestChange[] | Yes      | One page of concise test changes stamped with `framework`.                                                  |
| `total`               | integer             | Yes      | Total matching items across pages.                                                                          |
| `nextCursor`          | string or null      | Yes      | Cursor for next page, or null on last page.                                                                 |
| `hint`                | string or null      | Yes      | Next-step guidance when applicable.                                                                         |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "diff_tests",
  "arguments": {
    "baseRef": "HEAD",
    "limit": 1
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "baseCommit": "0ed07286c40f0d2a33804dabfb8a79cbe4c102b2",
  "headCommit": null,
  "includesWorkingTree": true,
  "beforeToolVersion": "0.21.0",
  "afterToolVersion": "0.21.0",
  "hashesComparable": true,
  "summary": {
    "added": 0,
    "removed": 0,
    "moved": 0,
    "renamed": 0,
    "bodyChanged": 0,
    "dependenciesChanged": 1,
    "newlySkipped": 1,
    "reEnabled": 0,
    "stateChanged": 1,
    "tagsChanged": 0,
    "assertionsWeakened": 0,
    "metadataChanged": 1,
    "changed": 1,
    "unchanged": 30
  },
  "runners": [
    {
      "framework": "playwright",
      "summary": {
        "added": 0,
        "removed": 0,
        "moved": 0,
        "renamed": 0,
        "bodyChanged": 0,
        "dependenciesChanged": 1,
        "newlySkipped": 1,
        "reEnabled": 0,
        "stateChanged": 1,
        "tagsChanged": 0,
        "assertionsWeakened": 0,
        "metadataChanged": 1,
        "changed": 1,
        "unchanged": 30
      },
      "changeCount": 1,
      "warnings": []
    }
  ],
  "findings": [
    {
      "category": "newly-skipped",
      "relativeFilePath": "tests/login.spec.ts",
      "lineStart": 9,
      "fullName": "login > signs in with email and password",
      "message": "The test no longer runs (skip)."
    }
  ],
  "findingsTotal": 1,
  "guardrails": [],
  "warnings": [],
  "changes": [
    {
      "framework": "playwright",
      "kinds": ["dependenciesChanged", "newlySkipped", "stateChanged", "metadataChanged"],
      "changedFields": ["dependencyHash", "isActive", "isSkipped", "state", "stateSource"],
      "match": "id",
      "before": {
        "id": "c5e380de5d1489e7",
        "fullName": "login > signs in with email and password",
        "relativeFilePath": "tests/login.spec.ts",
        "lineStart": 9,
        "state": "active",
        "reason": null,
        "condition": null,
        "tags": ["@smoke"],
        "bodyHash": "7e88c071a1b22e35",
        "dependencyHash": "948943edbe581cfb",
        "hasAssertionCall": null,
        "assertionCount": 1,
        "weakAssertionCount": 0,
        "vacuousAssertionCount": 0,
        "unawaitedAssertionCount": 0,
        "ineffectiveAssertionCount": 0,
        "specificAssertions": ["toHaveURL:4806e069"],
        "fixedWaits": {
          "perTestMs": 0,
          "sharedHookMs": 0,
          "hasNonLiteral": false,
          "hasVariableCount": false,
          "traversalLimited": false
        }
      },
      "after": {
        "id": "c5e380de5d1489e7",
        "fullName": "login > signs in with email and password",
        "relativeFilePath": "tests/login.spec.ts",
        "lineStart": 9,
        "state": "skip",
        "reason": null,
        "condition": null,
        "tags": ["@smoke"],
        "bodyHash": "7e88c071a1b22e35",
        "dependencyHash": "65b734c5fc7df153",
        "hasAssertionCall": null,
        "assertionCount": 1,
        "weakAssertionCount": 0,
        "vacuousAssertionCount": 0,
        "unawaitedAssertionCount": 0,
        "ineffectiveAssertionCount": 0,
        "specificAssertions": ["toHaveURL:4806e069"],
        "fixedWaits": {
          "perTestMs": 0,
          "sharedHookMs": 0,
          "hasNonLiteral": false,
          "hasVariableCount": false,
          "traversalLimited": false
        }
      }
    }
  ],
  "total": 1,
  "nextCursor": null,
  "hint": null
}
```

## get_run_commands

Available since MCP 0.12.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Returns POSIX shell runner commands across workspace runners for `related` changed files or filtered tests without executing anything. Run each command from the scanned `directory`. Each entry is stamped with `framework` and lists `config`, `projects`, `files`, `command` and any runner `caveat`.

### Arguments

| Field               | Type     | Required | Description                                                                                                                                                                          |
| ------------------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `directory`         | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                     |
| `framework`         | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                    |
| `frameworks`        | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`. |
| `patterns`          | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                             |
| `expandCases`       | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                 |
| `testPackages`      | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                   |
| `assertionHelpers`  | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                          |
| `states`            | string[] | No       | Match any of these test states. Minimum items: 1. Each item: Values: `active`, `skip`, `fixme`, `todo`, `expectedToFail`, `notLoaded`.                                               |
| `tags`              | string[] | No       | Match any of these tags (e.g. ["@smoke"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                           |
| `grep`              | string   | No       | Case-insensitive regex on `fullName`. Minimum length: 1.                                                                                                                             |
| `related`           | string[] | No       | Changed files relative to project root (as `git diff --name-only` outputs). Minimum items: 1. Each item: Minimum length: 1.                                                          |
| `strictRelated`     | boolean  | No       | Exclude `hasUnfollowedDependencies` fallback matches from `related`.                                                                                                                 |
| `projects`          | string[] | No       | Match any of these config project names. Minimum items: 1.                                                                                                                           |
| `only`              | boolean  | No       | Keep `.only`-focused tests.                                                                                                                                                          |
| `unconditional`     | boolean  | No       | Keep tests with unconditional state.                                                                                                                                                 |
| `withoutReason`     | boolean  | No       | Keep non-active tests (except notLoaded) lacking a reason.                                                                                                                           |
| `vacuous`           | boolean  | No       | Keep tests whose `vacuousAssertionCount` is above 0.                                                                                                                                 |
| `unawaited`         | boolean  | No       | Keep tests whose `unawaitedAssertionCount` is above 0.                                                                                                                               |
| `ineffective`       | boolean  | No       | Keep tests whose `ineffectiveAssertionCount` is above 0.                                                                                                                             |
| `emptyBody`         | boolean  | No       | Keep tests with an empty body (`hasEmptyBody`).                                                                                                                                      |
| `withoutAssertions` | boolean  | No       | Keep active non-type/benchmark non-empty tests without recognized assertions.                                                                                                        |
| `hasFixedWaits`     | boolean  | No       | Keep tests with fixed waits of a known or a computed length.                                                                                                                         |
| `packageManager`    | string   | No       | What runs the runner. Default "auto": by the nearest lockfile up to root, else "npm". Values: `auto`, `npm`, `pnpm`, `yarn`, `bun`.                                                  |
| `limit`             | integer  | No       | Max items per page. Default: `50`. Minimum: 1. Maximum: 200.                                                                                                                         |
| `cursor`            | string   | No       | `nextCursor` from previous page. Minimum length: 1.                                                                                                                                  |

### Response fields

| Field        | Type                | Required | Description                                                                               |
| ------------ | ------------------- | -------- | ----------------------------------------------------------------------------------------- |
| `frameworks` | Framework[]         | Yes      | Scanned runners in canonical order.                                                       |
| `total`      | integer             | Yes      | Total matching items across pages.                                                        |
| `nextCursor` | string or null      | Yes      | Cursor for next page, or null on last page.                                               |
| `commands`   | StampedRunCommand[] | Yes      | One page of runner commands stamped with `framework`, grouped by config and testing type. |
| `scanErrors` | integer             | Yes      | Error-level scan diagnostics; tests may be missing when nonzero.                          |
| `hint`       | string or null      | Yes      | Next-step guidance when applicable.                                                       |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "get_run_commands",
  "arguments": {
    "related": ["tests/login.spec.ts"]
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "commands": [
    {
      "framework": "playwright",
      "config": "playwright.config.ts",
      "projects": ["chromium", "mobile-smoke", "webkit"],
      "files": ["tests/login.spec.ts"],
      "command": "npx playwright test tests/login.spec.ts --config playwright.config.ts --project chromium mobile-smoke webkit",
      "caveat": null
    }
  ],
  "total": 1,
  "nextCursor": null,
  "scanErrors": 0,
  "hint": null
}
```

## audit_tests

Available since MCP 0.21.0. Arguments added later have their own compatibility requirements; see [versioning](../README.md#versioning).

Runs a zero-execution test suite health scorecard across workspace runners and uncollected candidate test files on disk without running tests. Reports category `counts`, `fixedWaitsSummary` and bounded `findings` for uncollected/unknown files, `.only`, vacuous/unawaited/ineffective assertions, empty or assertionless active tests, disabled tests, fixed waits and scan errors.

### Arguments

| Field              | Type     | Required | Description                                                                                                                                                                                                                                                                                       |
| ------------------ | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `directory`        | string   | No       | Subdirectory relative to root. Default: root. Minimum length: 1.                                                                                                                                                                                                                                  |
| `framework`        | string   | No       | Single runner; omit to discover all runners. Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                                                                 |
| `frameworks`       | string[] | No       | Explicit runners; do not combine with `framework`. Minimum items: 1. Each item: Values: `playwright`, `vitest`, `jest`, `mocha`, `jasmine`, `cypress`, `webdriverio`, `node`, `bun`.                                                                                                              |
| `patterns`         | string[] | No       | Test file globs relative to `directory`. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                          |
| `expandCases`      | boolean  | No       | Expand `.each`/`.for` and loops into per-case records (changes ids).                                                                                                                                                                                                                              |
| `testPackages`     | string[] | No       | Extra packages exporting test/assertion functions. Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                                |
| `assertionHelpers` | string[] | No       | Custom assertion helper names (e.g. ["assertOrderFilled"]). Minimum items: 1. Each item: Minimum length: 1.                                                                                                                                                                                       |
| `categories`       | string[] | No       | Include findings only for these categories (`counts` always covers all categories). Minimum items: 1. Each item: Values: `uncollected`, `unknown`, `focused`, `unawaited`, `vacuous`, `ineffective`, `empty`, `no-assertions`, `skipped`, `skipped-without-reason`, `fixed-waits`, `scan-errors`. |
| `cursor`           | string   | No       | Pass nextCursor with exactly one selected category. Minimum length: 1.                                                                                                                                                                                                                            |
| `maxPerCategory`   | integer  | No       | Max findings returned per category (bounded by response size limit). Default: `25`. Minimum: 1. Maximum: 200.                                                                                                                                                                                     |

### Response fields

| Field                 | Type                   | Required | Description                                                                       |
| --------------------- | ---------------------- | -------- | --------------------------------------------------------------------------------- |
| `frameworks`          | Framework[]            | Yes      | Scanned runners in canonical order.                                               |
| `summary`             | Summary                | Yes      | Combined counts over scanned tests across workspace runners.                      |
| `counts`              | AuditCounts            | Yes      | Total findings per audit category across the workspace.                           |
| `fixedWaitsSummary`   | AuditFixedWaitsSummary | Yes      | Totals of hardcoded per-test and shared-hook wait durations across the workspace. |
| `findings`            | AuditFindings          | Yes      | Bounded findings per category (`[]` for unselected or zero-count categories).     |
| `nextCursor`          | string or null         | Yes      | Cursor for next page, or null on last page.                                       |
| `truncatedCategories` | AuditCategory[]        | Yes      | Selected categories whose `findings` list was capped.                             |
| `scanErrors`          | integer                | Yes      | Error-level scan diagnostics; tests may be missing when nonzero.                  |
| `hint`                | string or null         | Yes      | Next-step guidance when applicable.                                               |

Nested test records use the [core output format](https://huldoser.github.io/test-inventory/reference/output).

### Complete example

```json
{
  "name": "audit_tests",
  "arguments": {
    "maxPerCategory": 2
  }
}
```

Response:

```json
{
  "frameworks": ["playwright"],
  "summary": {
    "fileCount": 11,
    "suiteCount": 12,
    "testCount": 31,
    "activeCount": 22,
    "skipCount": 4,
    "fixmeCount": 4,
    "todoCount": 0,
    "expectedToFailCount": 1,
    "notLoadedCount": 0,
    "onlyCount": 0,
    "conditionalCount": 6,
    "parallelCount": 7,
    "serialCount": 3,
    "parameterizedCount": 0,
    "inLoopCount": 1,
    "inConditionCount": 0,
    "inFunctionCount": 0,
    "typeTestCount": 0,
    "benchmarkCount": 0,
    "diagnosticCount": 1,
    "tagCounts": {
      "@backtest": 3,
      "@orders": 12,
      "@risk": 3,
      "@smoke": 10
    },
    "annotationCounts": {
      "issue": 3
    }
  },
  "counts": {
    "uncollected": 0,
    "unknown": 0,
    "focused": 0,
    "unawaited": 0,
    "vacuous": 0,
    "ineffective": 0,
    "empty": 0,
    "no-assertions": 0,
    "skipped": 8,
    "skipped-without-reason": 1,
    "fixed-waits": 0,
    "scan-errors": 0
  },
  "fixedWaitsSummary": {
    "testCount": 0,
    "totalPerTestMs": 0,
    "totalSharedHookMs": 0
  },
  "findings": {
    "uncollected": [],
    "unknown": [],
    "focused": [],
    "unawaited": [],
    "vacuous": [],
    "ineffective": [],
    "empty": [],
    "no-assertions": [],
    "skipped": [
      {
        "framework": "playwright",
        "id": "006bcf2289191aef",
        "relativeFilePath": "tests/alerts.spec.ts",
        "lineStart": 11,
        "fullName": "price alerts > notifies when the price crosses above the alert",
        "detail": "Alerts only trigger while the market is open"
      },
      {
        "framework": "playwright",
        "id": "4ef5fcb2d36793f3",
        "relativeFilePath": "tests/alerts.spec.ts",
        "lineStart": 16,
        "fullName": "price alerts > does not notify for a price that was never reached",
        "detail": "Alerts only trigger while the market is open"
      }
    ],
    "skipped-without-reason": [
      {
        "framework": "playwright",
        "id": "c5e380de5d1489e7",
        "relativeFilePath": "tests/login.spec.ts",
        "lineStart": 9,
        "fullName": "login > signs in with email and password",
        "detail": "skip"
      }
    ],
    "fixed-waits": [],
    "scan-errors": []
  },
  "truncatedCategories": ["skipped"],
  "nextCursor": null,
  "scanErrors": 0,
  "hint": "Showing at most 2 findings per category (truncated: skipped). Select one category and follow nextCursor in audit_tests to see every finding."
}
```

## No matches and recovery

A valid query with no matches is not an error. For find_tests with an exact title pattern absent from the fixture:

```json
{
  "frameworks": ["playwright"],
  "total": 0,
  "tests": [],
  "nextCursor": null,
  "scanErrors": 0,
  "hint": "No test matches; the scan found 31 tests in 11 files."
}
```

An invalid argument is a tool error. For find_tests with limit 201, the response has isError: true and this corrective content:

```json
[
  {
    "type": "text",
    "text": "Input validation error: Invalid arguments for tool find_tests: limit: Too big: expected number to be <=200"
  }
]
```

Use a limit from 1 to 200 and retry. A stale or changed cursor requires starting again without cursor. For scan errors, inspect scan_diagnostics and fix the named file, import or config; a zero error count still cannot prove static analysis discovered every runtime-generated test.

See [troubleshooting](../README.md#troubleshooting) for project roots, missing ids, refused paths and saved inventory requirements.
