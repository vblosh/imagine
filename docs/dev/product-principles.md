# Product principles

These principles summarize existing workflows. The questions at the end are recommendations for reviewing new features.

## Keep the library useful without optional services

Users can organize a library without installing AI models. Keep independent actions available when a model is missing. For example, exact duplicate detection still works when visual matching is unavailable. Explain the missing capability where users encounter it. [Duplicate review tests](../../tests/ui/test_deduplicate.py) exercise this distinction.

Local inference and [offline place lookup](../offline-reverse-geocoding.md) keep photo analysis on the host. Map display has a separate network dependency for [map tiles](../../web/map-view.js). Describe each dependency accurately when making privacy claims.

## Give the user control over originals

| User action | Expected consequence | Evidence |
| --- | --- | --- |
| Rate, flag or organize | Change the catalog while preserving source bytes. | [User guide](../USER_GUIDE.md) |
| Save a Quick Edit | Create an edited copy and keep the original available. | [Quick Edit](../../web/quick-edit.js) |
| Remove from catalog | Leave the file on disk by default. Reset the disk option when opening a fresh confirmation. | [Delete dialog](../../web/modals.js) |
| Resolve duplicates | Let the user review the keeper, metadata merge and disk removal separately. | [Review controls](../../web/index.html), [resolution](../../web/deduplicate.js) |

## Preserve intent across automation

A visible tag can have several reasons to exist. Removing one reason must preserve independent assignments. Use the owning feature's rules to decide what a clear or rerun means.

| Situation | What survives | Evidence |
| --- | --- | --- |
| GPS changes or is cleared | Manually assigned Places, even when the generated name matches. | [GPS provenance](../offline-reverse-geocoding.md#preservation-of-manual-tags) |
| Smart Tags runs again | User rejections influence future labeling. Clearing generated assignments must respect manual tags. | [Smart Tags](../smart-tags.md) |
| A face name is cleared | Detection, dismissal state and independent manual People links. Dismissing a detection is a separate action. | [Face identities](../face-analysis-api.md), [bulk removal](../../web/bulk-removal.js) |
| Auto Event groups a selection | Photos already assigned to an event stay out of new suggestions. Eligible photos can still form a group. | [Eligibility regression](../../tests/event_suggestions_test.cpp) |

## Make progress and uncertainty visible

Preserve responsiveness with [lazy face cards](../face-analysis-validation.md) and [on-demand CLIP resources](../../src/clip/service.cpp). Avoid forcing users to wait for unrelated indexing before browsing.

Follow [bulk removal](../../web/bulk-removal.js) when a request may commit before its reply is lost. For example, if 40 edits succeeded, 10 lost their reply and 50 were never sent, display those three counts separately. Refresh the uncertain items before offering another attempt. A stale face revision requires a fresh review because someone may already have changed the identity.

## Review a new automation

- Which user decision can this operation overwrite? How does it detect that decision?
- If an assignment has two sources, which one does clearing remove?
- What happens on a second run, cancellation, a changed source or a lost response?
- Which actions remain usable offline or without the model?
- Can the user tell whether an operation affects the catalog, a copy or an original?

Use these answers to choose [regression cases](testing.md).
