---
'test-inventory-mcp': minor
---

- Add `assertionHelpers` scan argument across all scan tools and `diff_git` so custom assertion helpers (bare names, exact member chains, or `*.method` wildcards) count toward `assertionCount` and `hasAssertionCall`.
- Delegate `diff_git` git tree materialization to `test-inventory`'s `diffGit()` and require `test-inventory` `^0.15.0`.
