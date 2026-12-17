---
name: test-driven-development
description: Use before writing code in Imagine for features, bug fixes, behavior changes and refactoring across C++, Python tools and the web UI.
---

# Test-driven development in Imagine

Based on [obra/superpowers TDD](https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md).

## Choose the boundary

Use disposable catalogs and originals only. Match neighboring tests and name the observable outcome.

| Area | Test location and naming |
| --- | --- |
| C++ core, CLI logic, database, import, media, AI and HTTP | tests/*_test.cpp with TEST or TEST_F. See catalog_test.cpp, db_test.cpp, importer_test.cpp, media_test.cpp, clip_test.cpp, faces_engine_test.cpp and server_test.cpp. Check CMake registration for new files. |
| Python maintenance tools | tests/test_catalog_maintenance_tools.py and tests/test_update_gps_places.py with test_* functions |
| Web behavior, layout, translations and end-to-end flows | tests/ui/test_*.py with Playwright test_* functions. Use tests/ui/conftest.py fixtures empty_server, server or media_server. Wait for observable state. Verify persistence separately when intercepting HTTP. |
| Web dependency cycles, translation parity and lint | package.json scripts check:cycles, check:i18n and lint. These static checks cannot establish behavioral coverage. |

## Run one test

From the repository root in PowerShell, choose the relevant example and substitute the exact case name. Rebuild after native edits, including before UI tests that depend on them. Check IMAGINE_TEST_BIN if set.

~~~powershell
cmake --build build --target imagine imagine_tests
.\build\imagine_tests.exe --gtest_filter=ServerTest.ApiTokenAuthentication
.\.venv\Scripts\python.exe -m pytest tests/test_catalog_maintenance_tools.py::test_orientation_repair_skips_unreadable_files_and_invalidates_analysis -v
.\.venv\Scripts\python.exe -m pytest tests/ui/test_deduplicate.py::test_deduplicate_resolve_partial_failure -v
~~~

## Red, green, refactor

1. Write one example before implementation. For a bug, trigger the reported conditions on unchanged code and assert the correct result. Predict the actual and expected values.
2. Run that example. Confirm the exact GoogleTest RUN line or pytest node ID and a failure at the intended assertion with the predicted mismatch. Inspect $LASTEXITCODE immediately. Build, import, fixture and browser errors cannot demonstrate the bug. Fix setup and rerun. If already green, check selection and reproduction before proceeding.
3. Only after observing that failure, make the smallest implementation change. Repeat the same command with the same assertion. Require exit zero and one executed pass. Use --gtest_list_tests or pytest --collect-only to diagnose selection, then actually run the test. Zero executed tests, skips and deselection never count as a pass.
4. Refactor while green and rerun the case and neighboring tests. Repeat for each behavior. Never remove, skip or weaken tests to get green. If a test seems wrong, stop and tell the user. Only an experiment explicitly requested by the user permits untested code.

## Run everything before every handoff, including docs

~~~powershell
cmake --build build --target imagine imagine_tests
.\build\imagine_tests.exe
.\.venv\Scripts\python.exe -m pytest tests -n 2 --dist loadfile -q
npm.cmd test
~~~

Check each exit code and final totals. A failed build invalidates results from stale binaries. Confirm positive executed counts in both runners, including maintenance coverage via the explicit tests path. Verify all three npm stages ran. Report the focused failure and pass, suite counts, failures, skips and blockers separately. See [testing](../../../docs/dev/testing.md).
