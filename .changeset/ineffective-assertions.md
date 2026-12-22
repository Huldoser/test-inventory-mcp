---
'test-inventory-mcp': minor
---

Use test-inventory 0.20. `find_tests`, `get_tests` and `test_summary` have its new `specificAssertions` and `ineffectiveAssertionCount`, and the tests in `diff_tests` changes also have `unawaitedAssertionCount` and `ineffectiveAssertionCount`, which can be why a test counts as `assertionsWeakened`. That kind now finds a single deleted assertion, and no longer reports assertions that were merged or moved to another test.

Scans of large repositories no longer run out of memory, as they could with test-inventory 0.19.
