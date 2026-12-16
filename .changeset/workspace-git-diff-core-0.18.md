---
'test-inventory-mcp': minor
---

Require `test-inventory` `^0.18.0` and add the `diff_workspace_git` tool to compare every discovered test runner (or an explicit `frameworks` list) against a git ref (`baseRef`) and either the working tree or `headRef` in one call, returning combined and per-runner diff summaries alongside paged changes.
