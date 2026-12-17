"""
Deterministic UI tests for the Import flow.
"""

from playwright.sync_api import Page, expect


def test_import_modal_open_close_cancel_and_backdrop(empty_server, page: Page):
    """Test opening import modal, and closing it via Cancel button and backdrop click."""
    page.goto(empty_server["url"])

    import_modal = page.locator("#importModal")
    expect(import_modal).to_be_hidden()

    # 1. Open via top bar button
    page.locator("#importBtn").click()
    expect(import_modal).to_be_visible()

    # 2. Close via Cancel button
    page.locator("#cancelImportBtn").click()
    expect(import_modal).to_be_hidden()

    # 3. Open again and close via backdrop click
    page.locator("#importBtn").click()
    expect(import_modal).to_be_visible()
    page.locator("#importBackdrop").click(position={"x": 10, "y": 10})
    expect(import_modal).to_be_hidden()


def test_import_validation_empty_path(empty_server, page: Page):
    """Empty paths show a styled error and return focus to the path field."""
    page.goto(empty_server["url"])

    dialog_message = []
    page.on("dialog", lambda dialog: (dialog_message.append(dialog.message), dialog.accept()))

    page.locator("#importBtn").click()
    expect(page.locator("#importModal")).to_be_visible()

    # Clear input and click Start Import
    page.locator("#importPathInput").fill("")
    page.locator("#startImportBtn").click()

    error = page.locator('.modal[role="alertdialog"] .modal-dialog')
    expect(error).to_be_visible()
    expect(error).to_contain_text("Please provide a directory path")
    assert dialog_message == []
    page.keyboard.press("Escape")
    expect(error).to_be_hidden()
    expect(page.locator("#importPathInput")).to_be_focused()
    expect(page.locator("#importModal")).to_be_visible()


def test_successful_folder_import(empty_server, page: Page):
    """Importing photos from a valid folder updates progress, closes modal, and renders cards in grid."""
    page.goto(empty_server["url"])

    import_dir = empty_server["env"]["import_dir"]

    # Open import modal
    page.locator("#importBtn").click()
    expect(page.locator("#importModal")).to_be_visible()

    # Fill directory path
    page.locator("#importPathInput").fill(import_dir)

    # Click start import
    page.locator("#startImportBtn").click()

    # Progress box appears
    expect(page.locator("#importProgressBox")).to_be_visible()

    # Modal auto-closes after completion
    expect(page.locator("#importModal")).to_be_hidden(timeout=10000)

    # Media grid now contains the 2 imported photos
    expect(page.locator(".photo-card")).to_have_count(2)

    # Total count updates
    expect(page.locator("#totalMediaCount")).to_have_text("2")

    # Empty state is hidden
    expect(page.locator("#emptyState")).to_be_hidden()


def test_import_invalid_directory_path(empty_server, page: Page):
    """Submitting a non-existent directory path displays an error alert and restores import UI state."""
    page.goto(empty_server["url"])

    page.locator("#importBtn").click()
    expect(page.locator("#importModal")).to_be_visible()

    # Enter non-existent directory path
    page.locator("#importPathInput").fill("/path/that/does/not/exist/for/import_test_xyz")

    dialog_messages = []
    page.once("dialog", lambda dialog: (dialog_messages.append(dialog.message), dialog.accept()))
    page.locator("#startImportBtn").click(no_wait_after=True)

    # Modal remains open, Start Import button re-enabled, progress box hidden
    expect(page.locator("#startImportBtn")).to_be_enabled()
    expect(page.locator("#importModal")).to_be_visible()
    expect(page.locator("#importProgressBox")).to_be_hidden()

    error = page.locator('.modal[role="alertdialog"] .modal-dialog')
    expect(error).to_be_visible()
    expect(error).to_contain_text("Import error")
    assert dialog_messages == []
    error.locator(".modal-footer .btn-primary").click()
    expect(error).to_be_hidden()
    expect(page.locator("#importPathInput")).to_have_value("/path/that/does/not/exist/for/import_test_xyz")

    # Close modal
    page.locator("#cancelImportBtn").click()
    expect(page.locator("#importModal")).to_be_hidden()


def test_import_modal_close_mid_run_continues_polling(empty_server, page: Page):
    """Closing import modal mid-run continues background polling, auto-refreshing the catalog on completion."""
    page.goto(empty_server["url"])

    import_dir = empty_server["env"]["import_dir"]

    # Open import modal
    page.locator("#importBtn").click()
    expect(page.locator("#importModal")).to_be_visible()

    # Fill directory path
    page.locator("#importPathInput").fill(import_dir)

    # Click start import
    page.locator("#startImportBtn").click()
    expect(page.locator("#importProgressBox")).to_be_visible()

    # Immediately close the modal while import is running
    page.locator("#closeImportModalBtn").click()
    expect(page.locator("#importModal")).to_be_hidden()

    # Background polling should continue and auto-refresh the catalog
    expect(page.locator(".photo-card")).to_have_count(2, timeout=10000)
    expect(page.locator("#totalMediaCount")).to_have_text("2")
    expect(page.locator("#emptyState")).to_be_hidden()


def test_import_polling_uses_recursive_timeout(empty_server, page: Page):
    """Verify that import polling uses setTimeout recursively rather than setInterval to prevent request overlap."""
    page.goto(empty_server["url"])

    # Track setTimeout and setInterval calls
    page.evaluate("""() => {
        window.__timeoutCalls = [];
        window.__intervalCalls = [];
        const origTimeout = window.setTimeout;
        const origInterval = window.setInterval;
        window.setTimeout = function(fn, delay, ...args) {
            window.__timeoutCalls.push({ delay, name: fn.name });
            return origTimeout(fn, delay, ...args);
        };
        window.setInterval = function(fn, delay, ...args) {
            window.__intervalCalls.push({ delay, name: fn.name });
            return origInterval(fn, delay, ...args);
        };
    }""")

    import_dir = empty_server["env"]["import_dir"]
    page.locator("#importBtn").click()
    page.locator("#importPathInput").fill(import_dir)
    page.locator("#startImportBtn").click()

    expect(page.locator("#importModal")).to_be_hidden(timeout=10000)

    # Verify setInterval was never used for polling
    interval_calls = page.evaluate("() => window.__intervalCalls")
    assert len(interval_calls) == 0, f"Expected 0 setInterval calls, got: {interval_calls}"

    # Verify setTimeout was used with 500ms delay for polling
    timeout_calls = page.evaluate("() => window.__timeoutCalls")
    poll_timeouts = [c for c in timeout_calls if c.get("delay") == 500]
    assert len(poll_timeouts) >= 1, f"Expected at least 1 setTimeout with 500ms, got: {timeout_calls}"




def test_import_analysis_prompt(empty_server, page: Page):
    page.goto(empty_server["url"])
    page.route("**/api/*/status", lambda route: route.fulfill(json={
        "ready": True, "built": True, "taxonomyReady": True, "indexedPhotos": 0
    }))
    page.locator("#importBtn").click()
    page.locator("#importPathInput").fill(empty_server["env"]["import_dir"])
    page.locator("#startImportBtn").click()
    prompt = page.locator("#importAnalysis")
    expect(prompt).to_be_visible(timeout=10000)
    expect(prompt.locator("input:checked")).to_have_count(3)
    prompt.locator("input[value=semantic]").uncheck()
    expect(prompt.locator("input:checked")).to_have_count(1)
    prompt.locator("input[value=smart-tags]").check()
    expect(prompt.locator("input:checked")).to_have_count(3)
    prompt.get_by_role("button", name="Skip").click()
    expect(prompt).to_be_hidden()
