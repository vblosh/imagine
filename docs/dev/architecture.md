# How Imagine handles a catalog change

Imagine runs a C++ engine on the machine that owns the catalog. The [CLI](../../apps/imagine_cli.cpp) can operate on it directly or start the [embedded server](../../src/server/web_server.cpp). The browser may be on another device. A file path supplied to the server refers to the server's filesystem. See [network boundaries](security.md).

## Where a change belongs

```mermaid
flowchart TD
    CLI[CLI] --> Catalog
    CLI --> Server[Web server]
    Browser[Browser ES modules] --> Server
    Server --> Router[API router]
    Router --> Catalog
    Router --> Jobs[Face and CLIP services]
    Jobs --> DB[CatalogDb]
    Catalog --> DB
    Catalog --> Import[Importer and thread pool]
    Catalog --> Cache[Thumbnail cache]
    DB --> SQLite[(SQLite)]
```

This is a dependency map. Some routes also use database operations directly. For a new operation, choose its owner according to what must stay consistent.

| If the change concerns | Start here | Reason |
| --- | --- | --- |
| HTTP validation, authorization or response shape | [ApiRouter](../../src/server/api_router.cpp) | Both CLI and engine callers should be able to use domain operations without constructing HTTP requests. |
| A decision spanning files, rows and caches | [Catalog](../../src/core/catalog.cpp) | A successful SQL statement alone cannot establish that the filesystem operation succeeded. |
| A query, constraint or migration | [CatalogDb](../../src/db/catalog_db.cpp) and [schema](database_schema.md) | Enforce persistent relationships for every caller. |
| Model resources, job progress or cancellation | [CLIP service](../../src/clip/service.cpp) and [face runtime](../face-analysis-runtime.md) | Browsing should not require warming every model or loading a full embedding index. |
| Request normalization, transient selection or rendering | [API adapter](../../web/api.js), [state](../../web/state.js), [views](../../web/views.js) | A view can be replaced while its request is still in flight. |

## Ownership and concurrency

[Catalog component accessors](../../include/imagine/core/catalog.hpp) return borrowed references. Checking that a catalog is open and then retaining a reference across shutdown leaves a race. Keep the owner alive and coordinate with close for the entire use. Inspect `closeInternal` and the retirement of import resources before changing worker shutdown. A worker may still need a lock while finishing.

In [Catalog::runWithExclusiveAccess](../../src/core/catalog.cpp), the catalog lock precedes the database mutex. The callback receives a database and a path resolver under those locks. Use the supplied resolver instead of re-entering a public Catalog method that takes the same lock. Keep waits, callbacks to unrelated services and long inference work outside the critical section. Use a transaction when several writes must commit together. Exclusive access alone provides no rollback.

## Example — resolving one duplicate group

```mermaid
sequenceDiagram
    participant UI as Review UI
    participant API as Router
    participant C as Catalog
    participant DB as CatalogDb
    UI->>API: Keeper, removals, reviewed hashes and options
    API->>C: Resolve reviewed group
    C->>DB: Check current records in transaction
    opt Disk deletion selected
        C->>C: Stage files and verify content
    end
    alt Checks and writes succeed
        C->>DB: Merge if requested, remove rows and commit
        C->>C: Finish file operations and evict unused cache entries
    else Operation fails before commit
        C->>DB: Roll back
        C->>C: Attempt to restore staged files
    end
    C-->>API: Result or error
    API-->>UI: Per-group and file outcomes
```

See [review submission](../../web/deduplicate.js), [route handling](../../src/server/api_router.cpp) and [Catalog::removeMedia](../../src/core/catalog.cpp). A group is the unit of work. A later group can fail after an earlier one committed. Disk cleanup can also fail after commit. Preserve these distinctions when refreshing the review.

## Rebuilding the browser view

[app.js](../../web/app.js) wires native ES modules together. [media-grid.js](../../web/media-grid.js) preserves older import paths. Make changes in its leaf modules. For an ordinary media reload, follow [query parameters](../../web/media-params.js) → [fetch and normalize](../../web/media-fetch.js) → [shared state](../../web/state.js) → [render](../../web/views.js).

Cancellation saves work. A request generation decides whether a result still belongs to the current view. For example, a delayed page from album A must never append to album B. Check the generation before committing results, invalidate derived lists such as GPS items when their inputs change, and prune invalid selections. Refresh affected views from authoritative state after uncertain writes.

Original bytes live on disk. Catalog rows hold user choices, including rejection and dismissal history. Thumbnails can be regenerated from accessible originals. Treat a rebuild of derived data as a scoped operation so it preserves those choices. See [product principles](product-principles.md).
