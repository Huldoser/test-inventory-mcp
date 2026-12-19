---
'test-inventory-mcp': minor
---

Consolidate the server into six unified workspace-first tools (`test_summary`, `find_tests`, `get_tests`, `scan_diagnostics`, `diff_tests` and `get_run_commands`) that auto-discover every runner in a repository by default (or narrow via `framework` / `frameworks`), cut the `tools/list` payload by ~75% with compact structural output schemas, add a short-TTL in-memory scan and git-diff cache invalidated immediately on file or git-status changes, verify full working-tree symlink containment during git diffs, mark `--root` as optional in `server.json`, and require `test-inventory` `^0.19.0`.
