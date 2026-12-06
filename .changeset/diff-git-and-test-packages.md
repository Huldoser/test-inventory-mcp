---
'test-inventory-mcp': minor
---

Added `diff_git` to compare tests against a git ref (`baseRef`, and optional `headRef` or working tree) without saving JSON inventories first, catching newly skipped, removed and weakened assertions (`assertionsWeakened`). Added `testPackages` to every scan tool and updated the `test-inventory` dependency to `^0.14.0` (exposing `assertionCount`, `weakAssertionCount` and `vacuousAssertionCount` on test records).
