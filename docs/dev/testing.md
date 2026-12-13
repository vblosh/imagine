# Testing changes in Imagine

Choose the smallest test that observes the behavior, then exercise the integration boundary where a regression could escape it. A browser test with intercepted responses checks client handling. It cannot establish that the database transaction committed.

## Run locally

From the repository root, configure the build using the [build instructions](../../README.md#quick-start). For a configured single-configuration build, the following commands mirror the [CI targets and runners](../../.github/workflows/ci.yml).

```sh
cmake --build build --target imagine imagine_tests
./build/imagine_tests --gtest_filter=ServerTest.ApiTokenAuthentication
./build/imagine_tests
```

For browser tests, use a project Python environment. Install the [test dependencies](../../tests/ui/requirements.txt) and matching Chromium once per environment, then run a focused test before the full suite.

```sh
python -m pip install -r tests/ui/requirements.txt
python -m playwright install chromium
python -m pytest tests/ui/test_deduplicate.py::test_deduplicate_resolve_partial_failure -q
python -m pytest tests/ui -n 2 --dist loadfile -v
```

On Windows the executables have the `.exe` suffix. For a multi-configuration generator, build with the intended configuration, run its test executable and set `IMAGINE_TEST_BIN` to the corresponding absolute path to the Imagine executable. The [fixture](../../tests/ui/conftest.py) defaults to the build directory. Check which binary is running after a backend change.

## Pick coverage by risk

| Change | First check | Integration or failure case |
| --- | --- | --- |
| Schema or data ownership | [Database tests](../../tests/db_test.cpp) | Upgrade a populated fixture and verify manual links survive clearing a derived source. |
| HTTP or files | [Server tests](../../tests/server_test.cpp) | Exercise authorization, malformed requests and path boundaries. Verify rejected operations leave files intact. |
| Automated organization | [Event suggestions](../../tests/event_suggestions_test.cpp) | Mix assigned and eligible photos. Confirm the eligible subset can still be grouped. |
| Browser interaction | [Navigation and filters](../../tests/ui/test_navigation_and_filters.py), [duplicate review](../../tests/ui/test_deduplicate.py) | Change views while a response is pending. Exercise retries and partial success. |
| Localization or layout | [Language tests](../../tests/ui/test_i18n.py), [design checks](design-system.md) | Switch languages, resize around 480px and 768px, use keyboard focus and reload saved preferences. |
| AI and job state | [Smart Tags tests](../../tests/ui/test_smart_tags.py), [face validation](../face-analysis-validation.md) | Separate missing-model and simulated job states from real inference, numerical parity and resource measurements. |

## Isolate state and wait for the right event

[conftest.py](../../tests/ui/conftest.py) prepares session templates and clones a temporary environment for each test. Choose `empty_server` for first-run behavior, `server` for the seeded catalog, or `media_server` for photo, video and audio coverage. The harness clears selected environment overrides, starts a backend and waits for readiness. Use disposable files for destructive tests. Never aim them at a personal catalog or mutate a shared template.

Server readiness, page navigation and the first completed media load are separate events. In [the Smart Tags inspector test](../../tests/ui/test_smart_tags.py), initial loading must finish before testing the marker. Otherwise a late initial render can replace the selected card. Wait for the relevant response or observable UI state. For a race regression, deliberately control response order and assert the final state.

## Report what ran

Record the command, selected binary, fixture, pass/fail/skip counts and relevant browser or model provider. Distinguish a build failure, a server startup or browser launch failure and a failed application assertion. If inference used mocked responses or a visual check was skipped, say so. CI's [workflow](../../.github/workflows/ci.yml) identifies the reports and failure artifacts to inspect.
