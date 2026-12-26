# Implementation conventions

Use [architecture](architecture.md) to choose the owner of a change and [testing](testing.md) to select regression checks. These conventions cover decisions that static style checks cannot make.

## C++ boundaries

- Follow [common error types](../../include/imagine/common/error.hpp). Use `Status` for operations with no return payload and `Result<T>` when the caller needs a value. Check success before extracting it. Preserve the underlying error when propagating failure so the [router](../../src/server/api_router.cpp) can distinguish a conflict from malformed input.
- Reuse [domain types](../../include/imagine/common/types.hpp) such as `MediaId` and `FlagState`. Keep sentinel meanings consistent. A negative capture timestamp can represent a real pre-1970 photograph. Only zero means missing in [metadata merging](../../src/db/catalog_db.cpp).
- Convert UTF-8 paths at filesystem boundaries with the shared helpers used in the [CLI](../../apps/imagine_cli.cpp). Resolve catalog-relative paths through [Catalog](../../include/imagine/core/catalog.hpp). Test non-ASCII names and a relocated photos directory.
- Keep borrowed components within the open catalog lifetime. Choose exclusive access for coordinated in-memory access and a transaction for atomic database writes. Plan recovery separately for filesystem work. See the [duplicate resolution example](architecture.md).
- Add a [migration](database_schema.md) for a persisted change. Check both a clean catalog and an upgrade with existing user data. Document ownership, cascade behavior and what survives a rebuild.

## Browser modules

| When changing | Follow this pattern | Reference |
| --- | --- | --- |
| API fields | Normalize wire names, optional fields and numeric values once at the boundary. Preserve meaningful zero and false values. | [api.js](../../web/api.js) |
| Module boundaries | Put behavior in the leaf module. Preserve public imports through the compatibility module while callers migrate. | [media-grid.js](../../web/media-grid.js) |
| DOM setup | Register shared elements centrally and validate required elements during startup. Wire events through the existing initialization path. | [dom.js](../../web/dom.js), [app.js](../../web/app.js) |
| Data loading | Separate request construction, fetch and state changes from view rendering. Guard late completions and pagination against a new query. | [media-params.js](../../web/media-params.js), [media-fetch.js](../../web/media-fetch.js), [views.js](../../web/views.js) |
| Shared state | Invalidate derived data where its inputs change. Reconcile selection and affected cards after changing the visible set. | [state.js](../../web/state.js), [media-selection.js](../../web/media-selection.js) |
| Inline editors | Account for blur before click and refresh during editing. Give commit and cancel one outcome each. Exercise Enter, Escape and clicking another row. | [sidebar.js](../../web/sidebar.js), Git change `3c53ba1` |
| User-facing text | Add keys across [locales](../../web/locales), including accessible names and tooltips. Use markup translation attributes or `t()` for dynamically rendered text. Check a language change with the view open. | [i18n.js](../../web/i18n.js), [translation tests](../../tests/ui/test_i18n.py) |

## Example review — adding a bulk edit

1. Define the unit of work. Several detected faces can belong to one photo, so item counts and the number of photos to refresh can differ.
2. Carry stable IDs and any revision used during review. Validate authorization, batch size and the complete request shape before writes.
3. Return enough information to reconcile individual outcomes. A lost response can follow a committed write. See [bulk-removal.js](../../web/bulk-removal.js).
4. Refresh both confirmed and uncertain items. For a GPS edit, include the [cached GPS list](../../web/state.js) and [map](../../web/map-view.js) as well as the inspector.
5. Check translated summaries, preserved manual assignments, partial failure and cancellation. Record any new user-visible behavior in the [user guide](../USER_GUIDE.md).
