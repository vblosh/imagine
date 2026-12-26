# Imagine

Local-first photo organizer. Preserve manual tags, face decisions and rejections during automation.
Catalog removal and disk deletion require separate choices. Test only with disposable data.
After a lost response, refresh before retrying. Report unknown and unattempted edits separately.

## Test-driven development

Use the [TDD skill](.agents/skills/test-driven-development/SKILL.md) before writing code.
Write a test first and observe it fail for the intended reason before implementing.
For a bug, reproduce it in a failing regression test first. Never delete, skip or weaken
tests to get a pass. If a test seems wrong, stop and tell the user. Untested code is
allowed only when the user explicitly requests an experiment.

## Reference implementations

- [Catalog](src/core/catalog.cpp) — shared CLI/API logic, transactions and file recovery.
- [Media loading](web/media-fetch.js) — prevent stale responses after navigation.
- [Bulk removal](web/bulk-removal.js) — reconcile partial writes.
- [Duplicate review](tests/ui/test_deduplicate.py) — multi-step UI tests.

[Architecture](docs/dev/architecture.md) · [Schema](docs/dev/database_schema.md) · [Product](docs/dev/product-principles.md) · [Security](docs/dev/security.md) · [Design](docs/dev/design-system.md) · [Conventions](docs/dev/code-conventions.md)

## Windows CUDA build

Prefer CUDA when the GPU SDK is installed. Follow the
[runtime guide](docs/face-analysis-runtime.md) for CUDA and cuDNN requirements.
Extract [ONNX Runtime 1.30.0](https://github.com/microsoft/onnxruntime/releases/tag/v1.30.0)
(`onnxruntime-win-x64-gpu_cuda12-1.30.0.zip`) into `C:\SDK`. Stop Imagine, then
run from the repo root in Visual Studio Developer PowerShell (x64).

```powershell
$env:PATH = "C:\SDK\cuda12\bin;$env:PATH"
cmake -S . -B build -G Ninja -DIMAGINE_ENABLE_FACE_ANALYSIS=ON `
  -DORT_ROOT=C:/SDK/onnxruntime-win-x64-gpu_cuda12-1.30.0
cmake --build build --target imagine imagine_tests
Test-Path .\build\onnxruntime_providers_cuda.dll
```

Expect `True`. To verify GPU inference, set `$env:IMAGINE_FACE_DEVICE = 'cuda'`
and `$env:IMAGINE_CLIP_DEVICE = 'cuda'` before launching Imagine in the same shell.
Run a face scan and a semantic search on disposable data. Face mode `auto` allows CPU fallback.

## Before every handoff, including docs

Run the full suite from the repo root in PowerShell. Report failures, skips and blockers separately.

```powershell
cmake --build build --target imagine imagine_tests
.\build\imagine_tests.exe
.\.venv\Scripts\python.exe -m pytest tests -n 2 --dist loadfile -q
npm.cmd test
```

Bare pytest misses maintenance tests. Pushing to `develop` alone skips [CI](.github/workflows/ci.yml).
See [build setup](README.md#quick-start) and [testing](docs/dev/testing.md).

## Vocabulary

- **Catalog** = library database. **Media item** = registered photo, video or audio. **Original** = source file.
- **Loupe** = fullscreen viewer. **Inspector** = right metadata panel. **Keeper** = retained duplicate.
- **Provenance** = assignment source. **People, Places, Events** = special tag categories. **Smart Tags** = AI-assigned tags.
