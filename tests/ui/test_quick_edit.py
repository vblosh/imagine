"""
Deterministic UI tests for Quick Edit mode in the Original (Loupe) view.
"""

import base64
import re
from playwright.sync_api import Page, expect


def test_open_and_close_quick_edit(server, page: Page):
    """Opening and closing quick edit mode via button and E shortcut."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    loupe = page.locator("#loupeModal")
    expect(loupe).to_be_visible()

    quick_edit_btn = page.locator("#loupeQuickEditBtn")
    expect(quick_edit_btn).to_be_visible()

    # 1. Click Quick Edit button
    quick_edit_btn.click()
    expect(loupe).to_have_class(re.compile(r"\bis-quick-editing\b"))
    expect(page.locator("#quickEditToolbar")).to_be_visible()
    expect(page.locator("#quickEditContainer")).to_be_visible()
    expect(page.locator("#quickEditCanvas")).to_be_visible()

    # Normal loupe nav buttons should be hidden in quick edit mode
    expect(page.locator("#loupePrevBtn")).to_be_hidden()
    expect(page.locator("#loupeNextBtn")).to_be_hidden()

    # 2. Click Cancel to exit
    page.locator("#quickEditCancelBtn").click()
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))
    expect(page.locator("#quickEditToolbar")).to_be_hidden()

    # 3. Press E key to toggle Quick Edit
    page.keyboard.press("e")
    expect(loupe).to_have_class(re.compile(r"\bis-quick-editing\b"))
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    # Press Escape to exit Quick Edit
    page.keyboard.press("Escape")
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))
    expect(page.locator("#quickEditToolbar")).to_be_hidden()


def test_rotate_left_and_right(server, page: Page):
    """Rotating image 90 degrees left and right in Quick Edit."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    canvas = page.locator("#quickEditCanvas")
    expect(canvas).to_be_visible()

    orig_w = int(canvas.evaluate("el => el.width"))
    orig_h = int(canvas.evaluate("el => el.height"))

    # 1. Click Rotate Right
    page.locator("#quickEditRotateRightBtn").click()
    new_w = int(canvas.evaluate("el => el.width"))
    new_h = int(canvas.evaluate("el => el.height"))
    assert new_w == orig_h
    assert new_h == orig_w

    # 2. Click Rotate Left
    page.locator("#quickEditRotateLeftBtn").click()
    restored_w = int(canvas.evaluate("el => el.width"))
    restored_h = int(canvas.evaluate("el => el.height"))
    assert restored_w == orig_w
    assert restored_h == orig_h

    # 3. Test keyboard shortcuts R and L
    page.keyboard.press("r")
    assert int(canvas.evaluate("el => el.width")) == orig_h
    page.keyboard.press("l")
    assert int(canvas.evaluate("el => el.width")) == orig_w


def test_crop_tool_flow(server, page: Page):
    """Interactive crop overlay, aspect ratios, apply and cancel crop."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    crop_btn = page.locator("#quickEditCropBtn")
    crop_overlay = page.locator("#cropOverlay")
    crop_sub_options = page.locator("#cropSubOptions")

    expect(crop_overlay).to_be_hidden()
    expect(crop_sub_options).to_be_hidden()

    # 1. Toggle Crop on
    crop_btn.click()
    expect(crop_overlay).to_be_visible()
    expect(crop_sub_options).to_be_visible()
    expect(page.locator("#cropBox")).to_be_visible()
    expect(page.locator(".crop-handle")).to_have_count(8)

    # 2. Select 1:1 Square aspect ratio
    page.locator("#cropAspectRatioSelect").select_option("1:1")
    badge_text = page.locator("#cropDimensionsBadge").text_content()
    w_str, h_str = [s.strip() for s in badge_text.split("×")]
    assert int(w_str) == int(h_str)

    # 3. Apply Crop
    page.locator("#modeApplyBtn").click()
    expect(crop_overlay).to_be_hidden()
    expect(crop_sub_options).to_be_hidden()

    canvas = page.locator("#quickEditCanvas")
    cropped_w = int(canvas.evaluate("el => el.width"))
    cropped_h = int(canvas.evaluate("el => el.height"))
    assert cropped_w == cropped_h


def test_smart_fix_and_compare(server, page: Page):
    """Toggling Smart Fix, intensity slider, and compare button."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    sf_btn = page.locator("#quickEditSmartFixBtn")
    sf_sub = page.locator("#smartFixSubOptions")
    expect(sf_sub).to_be_hidden()

    # 1. Toggle Smart Fix on
    sf_btn.click()
    expect(sf_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(sf_sub).to_be_visible()

    # 2. Change intensity
    slider = page.locator("#smartFixIntensitySlider")
    slider.fill("75")
    slider.dispatch_event("input")
    expect(page.locator("#smartFixIntensityVal")).to_have_text("75%")

    # 3. Compare button
    compare_btn = page.locator("#quickEditCompareBtn")
    compare_btn.dispatch_event("pointerdown")
    expect(compare_btn).to_have_class(re.compile(r"\bactive\b"))
    compare_btn.dispatch_event("pointerup")
    expect(compare_btn).not_to_have_class(re.compile(r"\bactive\b"))


def test_reset_all_edits(server, page: Page):
    """Resetting edits reverts all adjustments back to original state."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    canvas = page.locator("#quickEditCanvas")
    orig_w = int(canvas.evaluate("el => el.width"))

    # Apply rotation and Smart Fix
    page.locator("#quickEditRotateRightBtn").click()
    page.locator("#quickEditSmartFixBtn").click()
    expect(page.locator("#quickEditSmartFixBtn")).to_have_class(re.compile(r"\bactive\b"))
    assert int(canvas.evaluate("el => el.width")) != orig_w

    # Click Reset
    page.locator("#quickEditResetBtn").click()
    assert int(canvas.evaluate("el => el.width")) == orig_w
    expect(page.locator("#quickEditSmartFixBtn")).not_to_have_class(re.compile(r"\bactive\b"))


def test_save_overwrite_and_save_copy(server, page: Page):
    """Saving edits in-place (overwrite) and as a new copy."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="birthday.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    canvas = page.locator("#quickEditCanvas")
    orig_w = int(canvas.evaluate("el => el.width"))
    orig_h = int(canvas.evaluate("el => el.height"))

    # 1. Rotate 90 degrees and Save
    page.locator("#quickEditRotateRightBtn").click()
    page.locator("#quickEditSaveBtn").click()

    # Verify toast alert
    expect(page.locator("#toastContainer .toast", has_text="Photo edited and saved successfully")).to_be_visible()

    # Loupe should return to normal viewer with updated image
    loupe = page.locator("#loupeModal")
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    # 2. Open quick edit again and Save Copy
    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    page.locator("#quickEditRotateLeftBtn").click()
    page.locator("#quickEditSaveCopyBtn").click()

    expect(page.locator("#toastContainer .toast", has_text="Saved as new copy")).to_be_visible()

    # Close loupe and verify new card appears in media grid
    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()
    expect(page.locator(".photo-card", has_text="birthday_edited")).to_be_visible()


def test_quick_edit_uploads_png_for_png_original(server, page: Page):
    page.goto(server['url'])
    card = page.locator('.photo-card', has_text='birthday.bmp')
    media_id = int(card.get_attribute('data-id'))
    original = page.request.get(f"{server['url']}/api/media/{media_id}").json()
    png_original = {**original, 'file_name': 'birthday.PNG'}
    page.route(f'**/api/media/{media_id}', lambda route: route.fulfill(json=png_original))
    page.route(f'**/api/photos/{media_id}/edit?mode=overwrite', lambda route: route.fulfill(json=png_original))

    card.dblclick()
    page.wait_for_function('''id => window.imagineUI.state.mediaItems.some(
        item => item.id === id && item.file_name.endsWith('.PNG')
    )''', arg=media_id)
    page.locator('#loupeQuickEditBtn').click()
    page.evaluate('''id => {
        window.imagineUI.state.mediaItems.find(item => item.id === id).content_hash = 'changed-after-opening';
    }''', media_id)
    page.locator('#quickEditRotateRightBtn').click()
    with page.expect_request(f'**/api/photos/{media_id}/edit?mode=overwrite') as request:
        page.locator('#quickEditSaveBtn').click()
    assert request.value.headers['content-type'] == 'image/png'
    assert request.value.headers['x-image-hash'] == original['content_hash']
    assert request.value.post_data_buffer.startswith(b'\x89PNG\r\n\x1a\n')


def test_quick_edit_disabled_on_video_and_audio(media_server, page: Page):
    """Quick edit button and shortcuts must be disabled for video and audio files."""
    page.goto(media_server["url"])

    loupe = page.locator("#loupeModal")
    quick_edit_btn = page.locator("#loupeQuickEditBtn")
    toolbar = page.locator("#quickEditToolbar")

    # 1. Video item
    video_card = page.locator(".photo-card", has_text="drone_flight.mp4")
    video_card.dblclick()
    expect(loupe).to_be_visible()

    # Quick Edit button should be hidden
    expect(quick_edit_btn).to_be_hidden()

    # Pressing E should NOT activate Quick Edit
    page.keyboard.press("e")
    expect(toolbar).to_be_hidden()
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()

    # 2. Audio item
    audio_card = page.locator(".photo-card", has_text="ambient_track.wav")
    audio_card.dblclick()
    expect(loupe).to_be_visible()

    # Quick Edit button should be hidden
    expect(quick_edit_btn).to_be_hidden()

    # Pressing E should NOT activate Quick Edit
    page.keyboard.press("e")
    expect(toolbar).to_be_hidden()
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()

    # 3. Photo item
    photo_card = page.locator(".photo-card", has_text="birthday.bmp")
    photo_card.dblclick()
    expect(loupe).to_be_visible()

    # Quick Edit button should be visible for photo
    expect(quick_edit_btn).to_be_visible()

    # Pressing E should open Quick Edit
    page.keyboard.press("e")
    expect(toolbar).to_be_visible()
    expect(loupe).to_have_class(re.compile(r"\bis-quick-editing\b"))

    page.keyboard.press("Escape")
    expect(toolbar).to_be_hidden()


def test_after_save_original_file_not_loaded_from_browser_cache(server, page: Page):
    """Verify that after saving an overwrite edit, subsequent views (loupe, quick edit, inspector)
    load the fresh updated image and do not load the stale pre-edit file from browser cache."""
    page.goto(server["url"])

    # Use mountain.bmp which is 800x600 (not square)
    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    loupe = page.locator("#loupeModal")
    expect(loupe).to_be_visible()

    # Open quick edit
    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    canvas = page.locator("#quickEditCanvas")
    orig_w = int(canvas.evaluate("el => el.width"))
    orig_h = int(canvas.evaluate("el => el.height"))
    assert orig_w > orig_h  # mountain.bmp is landscape

    # Rotate right 90 degrees: dimensions become orig_h x orig_w
    page.locator("#quickEditRotateRightBtn").click()
    assert int(canvas.evaluate("el => el.width")) == orig_h
    assert int(canvas.evaluate("el => el.height")) == orig_w

    # Save with overwrite
    page.locator("#quickEditSaveBtn").click()
    expect(page.locator("#toastContainer .toast", has_text="Photo edited and saved successfully")).to_be_visible()
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    # Loupe image should have the updated src and dimensions
    loupe_img = page.locator("#loupeImg")
    expect(loupe_img).to_be_visible()
    assert int(loupe_img.evaluate("el => el.naturalWidth")) == orig_h
    assert int(loupe_img.evaluate("el => el.naturalHeight")) == orig_w

    # Close loupe
    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()

    # Re-open loupe on mountain.bmp: must show the updated image, NOT the old cached image
    card.dblclick()
    expect(loupe).to_be_visible()
    loupe_img.click()
    expect(loupe_img).to_have_attribute("src", re.compile(r"/api/photos/\d+/original"))
    page.wait_for_function("() => { const img = document.getElementById('loupeImg'); return img && img.complete && img.naturalWidth > 0; }")
    assert int(loupe_img.evaluate("el => el.naturalWidth")) == orig_h
    assert int(loupe_img.evaluate("el => el.naturalHeight")) == orig_w

    # Open Quick Edit again on the photo: canvas must be initialized with orig_h x orig_w, NOT orig_w x orig_h from cache
    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()
    assert int(canvas.evaluate("el => el.width")) == orig_h
    assert int(canvas.evaluate("el => el.height")) == orig_w

    # Close quick edit and loupe
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()


def test_save_copy_preserves_loupe_photo_identity(server, page: Page):
    """Save Copy preserves loupeIndex so subsequent actions target the displayed original photo."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="birthday.bmp")
    card.dblclick()
    loupe = page.locator("#loupeModal")
    expect(loupe).to_be_visible()
    expect(page.locator("#loupeFileName")).to_contain_text("birthday.bmp")

    # Open Quick Edit
    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    # Rotate and Save Copy
    page.locator("#quickEditRotateRightBtn").click()
    page.locator("#quickEditSaveCopyBtn").click()
    expect(page.locator("#toastContainer .toast", has_text="Saved as new copy")).to_be_visible()

    # Loupe should still be viewing birthday.bmp, not the newly created copy or previous item
    expect(page.locator("#loupeFileName")).to_contain_text("birthday.bmp")

    # Rate the displayed photo with '5'
    page.keyboard.press("5")
    expect(page.locator("#toastContainer .toast", has_text="Rating: 5★")).to_be_visible()

    # Close loupe and verify that birthday.bmp has 5 stars, while the copy does not
    page.keyboard.press("Escape")
    expect(loupe).to_be_hidden()

    expect(card.locator(".card-stars span.active")).to_have_count(5)
    copy_card = page.locator(".photo-card", has_text="birthday_edited")
    expect(copy_card).to_be_visible()
    expect(copy_card.locator(".card-stars span.active")).to_have_count(0)


def test_quick_edit_save_requires_successful_original_load(server, page: Page):
    """Saving edits requires the original image to load successfully and does not overwrite with preview pixels."""
    page.goto(server["url"])

    # Intercept original photo endpoint to return 500 error
    page.route("**/api/photos/*/original", lambda route: route.fulfill(status=500, body=b"Error"))

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()
    loupe = page.locator("#loupeModal")
    expect(loupe).to_be_visible()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    dialog_message = []
    page.on("dialog", lambda d: (dialog_message.append(d.message), d.accept()))

    page.locator("#quickEditSaveBtn").click()

    # Verify that an alert was triggered indicating failure to load original image
    page.wait_for_timeout(500)
    assert len(dialog_message) > 0
    assert "Failed to load" in dialog_message[0] or "original image" in dialog_message[0].lower()
    page.unroute("**/api/photos/*/original")


def test_quick_edit_cancel_while_loading_settles_and_restores_buttons(server, page: Page):
    """Cancelling Quick Edit while original image is loading settles the promise and restores save buttons."""
    page.goto(server["url"])

    pending_routes = []
    page.route("**/api/photos/*/original", lambda route: pending_routes.append(route))

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()
    loupe = page.locator("#loupeModal")
    expect(loupe).to_be_visible()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    save_btn = page.locator("#quickEditSaveBtn")
    save_copy_btn = page.locator("#quickEditSaveCopyBtn")

    # Click Save while image is pending load
    save_btn.click()
    expect(save_btn).to_be_disabled()
    expect(save_copy_btn).to_be_disabled()

    # Cancel Quick Edit
    page.locator("#quickEditCancelBtn").click()
    expect(loupe).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    # Both buttons should be restored (enabled)
    expect(save_btn).to_be_enabled()
    expect(save_copy_btn).to_be_enabled()

    # Unroute and release held routes cleanly
    page.unroute("**/api/photos/*/original")
    for r in pending_routes:
        try:
            r.fulfill(status=200, body=b"")
        except Exception:
            pass

    # Open Quick Edit on next photo (sunset.bmp)
    page.locator("#loupeNextBtn").click()
    expect(page.locator("#loupeFileName")).to_contain_text("sunset.bmp")
    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    # Buttons must be enabled
    expect(save_btn).to_be_enabled()
    expect(save_copy_btn).to_be_enabled()


def test_smart_fix_high_resolution_scaled_preview_and_deferred_export(server, page: Page):
    """Smart Fix on high-resolution images (mountain.bmp is 1920x1080 > 1200) downsamples preview
    to MAX_SMART_FIX_PREVIEW_DIM (1200x675) during active editing, while getFullResolutionExportCanvas
    processes the full 1920x1080 resolution on save/export."""
    page.goto(server["url"])

    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.dblclick()

    page.locator("#loupeQuickEditBtn").click()
    expect(page.locator("#quickEditToolbar")).to_be_visible()

    # Open Smart Fix mode and enable it
    sf_btn = page.locator("#quickEditSmartFixBtn")
    sf_btn.click()
    expect(sf_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#smartFixSubOptions")).to_be_visible()
    page.locator("#smartFixEnabledCheckbox").check()

    # Verify that during active editing, previewCanvas was created and scaled to MAX_SMART_FIX_PREVIEW_DIM (1200x675)
    prev_dim = page.evaluate('''() => {
        const qe = window.imagineUI.quickEdit;
        const pc = qe.quickEditState.previewCanvas;
        return pc ? { width: pc.width, height: pc.height } : null;
    }''')
    assert prev_dim is not None
    assert prev_dim["width"] == 1200
    assert prev_dim["height"] == 675

    # Display canvas reports full dimensions (1920x1080) for crop coordinates and UI display
    canvas = page.locator("#quickEditCanvas")
    assert int(canvas.evaluate("el => el.width")) == 1920
    assert int(canvas.evaluate("el => el.height")) == 1080

    # Verify that getFullResolutionExportCanvas processes the full 1920x1080 dimensions
    export_dim = page.evaluate('''() => {
        const qe = window.imagineUI.quickEdit;
        const exp = qe.getFullResolutionExportCanvas();
        return { width: exp.width, height: exp.height };
    }''')
    assert export_dim["width"] == 1920
    assert export_dim["height"] == 1080

    # Reset edits and cancel quick edit cleanly
    page.locator("#quickEditResetBtn").click()
    page.locator("#quickEditCancelBtn").click()
    expect(page.locator("#loupeModal")).not_to_have_class(re.compile(r"\bis-quick-editing\b"))

    # Verify previewCanvas is cleaned up on close
    assert page.evaluate("() => window.imagineUI.quickEdit.quickEditState.previewCanvas") is None








def test_crop_redo_while_original_loads_uses_original_pixels(server, page: Page):
    page.goto(server["url"])
    png = page.evaluate("""() => {
        const c = document.createElement('canvas'); c.width = 1920; c.height = 1080;
        const ctx = c.getContext('2d'); ctx.fillStyle = '#12ab34'; ctx.fillRect(0, 0, c.width, c.height);
        return c.toDataURL('image/png').split(',')[1];
    }""")
    pending = []
    page.route("**/api/photos/*/original", lambda route: pending.append(route))
    page.locator('.photo-card', has_text='mountain.bmp').dblclick()
    page.locator('#loupeQuickEditBtn').click()
    page.locator('#quickEditCropBtn').click()
    page.locator('#cropAspectRatioSelect').select_option('1:1')
    page.locator('#modeApplyBtn').click()
    page.locator('#editorUndoBtn').click()
    page.wait_for_function('() => !window.imagineUI.quickEdit.quickEditState.isOriginalLoaded')
    assert pending
    for route in pending:
        route.fulfill(status=200, content_type='image/png', body=base64.b64decode(png))
    page.wait_for_function('() => window.imagineUI.quickEdit.quickEditState.isOriginalLoaded')
    page.locator('#editorRedoBtn').click()
    pixel = page.evaluate("""() => {
        const c = window.imagineUI.quickEdit.getFullResolutionExportCanvas();
        return Array.from(c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data);
    }""")
    assert pixel == [18, 171, 52, 255]


def test_save_completion_preserves_new_edits_and_new_editor(server, page: Page):
    page.goto(server['url'])
    page.locator('.photo-card', has_text='birthday.bmp').dblclick()
    page.locator('#loupeQuickEditBtn').click()
    page.wait_for_function('() => window.imagineUI.quickEdit.quickEditState.isOriginalLoaded')
    page.evaluate("""() => {
        const realFetch = window.fetch; window.completedSaves = 0;
        window.fetch = (url, options) => String(url).includes('/edit?')
            ? new Promise(resolve => { window.finishEdit = () => resolve({ok: true, json: async () => {
                window.completedSaves++; return window.savedItem;
            }}); })
            : realFetch(url, options);
    }""")
    media_id = page.locator('.photo-card', has_text='birthday.bmp').get_attribute('data-id')
    item = page.request.get(f"{server['url']}/api/media/{media_id}").json()
    page.evaluate('(item) => { window.savedItem = item; }', item)
    page.locator('#quickEditRotateRightBtn').click()
    page.locator('#quickEditSaveBtn').click()
    page.wait_for_function('() => typeof window.finishEdit === "function"')
    page.locator('#quickEditRotateRightBtn').click()
    page.evaluate('() => window.finishEdit()')
    expect(page.locator('#quickEditSaveBtn')).to_be_enabled()
    assert page.evaluate('() => window.imagineUI.quickEdit.quickEditState.rotation') == 180
    expect(page.locator('#loupeModal')).to_have_class(re.compile(r'\bis-quick-editing\b'))

    page.evaluate('() => { window.finishEdit = null; }')
    page.locator('#quickEditSaveBtn').click()
    page.wait_for_function('() => typeof window.finishEdit === "function"')
    page.locator('#quickEditCancelBtn').click()
    page.locator('#confirmDiscardChangesBtn').click()
    page.locator('#loupeNextBtn').click()
    page.locator('#loupeQuickEditBtn').click()
    current_id = page.evaluate('() => window.imagineUI.quickEdit.quickEditState.photoId')
    page.evaluate('() => window.finishEdit()')
    page.wait_for_function('() => window.completedSaves === 2')
    assert page.evaluate('() => window.imagineUI.quickEdit.quickEditState.photoId') == current_id
    expect(page.locator('#loupeModal')).to_have_class(re.compile(r'\bis-quick-editing\b'))


def test_save_copy_network_failure_does_not_retry(server, page: Page):
    page.goto(server['url'])
    page.locator('.photo-card', has_text='birthday.bmp').dblclick()
    page.locator('#loupeQuickEditBtn').click()
    page.wait_for_function('() => window.imagineUI.quickEdit.quickEditState.isOriginalLoaded')
    page.evaluate("""() => {
        const realFetch = window.fetch; window.editRequests = 0;
        window.fetch = (url, options) => {
            if (String(url).includes('/edit')) { window.editRequests++; return Promise.reject(new Error('connection lost')); }
            return realFetch(url, options);
        };
    }""")
    messages = []
    page.on('dialog', lambda dialog: (messages.append(dialog.message), dialog.accept()))
    page.locator('#quickEditSaveCopyBtn').click()
    page.wait_for_function('() => window.imagineUI.quickEdit.quickEditState.pendingSave === null')
    assert page.evaluate('() => window.editRequests') == 1
    assert messages and 'connection lost' in messages[0]


def test_vignette_preserves_transparent_and_partial_alpha(server, page: Page):
    page.goto(server['url'])
    page.locator('.photo-card', has_text='birthday.bmp').dblclick()
    page.locator('#loupeQuickEditBtn').click()
    page.wait_for_function('() => window.imagineUI.quickEdit.quickEditState.isOriginalLoaded')
    result = page.evaluate("""() => {
        const qe = window.imagineUI.quickEdit, s = qe.quickEditState;
        const c = document.createElement('canvas'); c.width = c.height = 20;
        const ctx = c.getContext('2d'); ctx.fillStyle = 'rgba(200,100,50,0.5)'; ctx.fillRect(0, 0, 10, 20);
        s.workingCanvas = c; s.workingCtx = ctx;
        const before = Array.from(ctx.getImageData(0, 0, 20, 20).data).filter((_, i) => i % 4 === 3);
        qe.setAdjustment('vignette', 100);
        const exp = qe.getFullResolutionExportCanvas();
        const after = Array.from(exp.getContext('2d').getImageData(0, 0, 20, 20).data).filter((_, i) => i % 4 === 3);
        return {before, after};
    }""")
    assert result['after'] == result['before']


def test_perspective_rectifies_and_saves_copy(server, page: Page):
    page.goto(server["url"])
    page.locator(".photo-card", has_text="mountain.bmp").dblclick()
    page.locator("#loupeQuickEditBtn").click()
    tool = page.locator("#quickEditPerspectiveBtn")
    expect(tool).to_be_enabled()
    canvas = page.locator("#quickEditCanvas")
    dimensions = lambda: canvas.evaluate("canvas => [canvas.width, canvas.height]")
    original = dimensions()

    def move_top_left():
        tool.click()
        handle = page.locator(".perspective-handle").first
        box = handle.bounding_box()
        x, y = box["x"] + box["width"] / 2 + 3, box["y"] + box["height"] / 2 + 3
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 40, y + 20, steps=4)
        page.mouse.up()

    move_top_left()
    overlay = page.locator("#perspectiveOverlay")
    polygon = overlay.locator("polygon")
    corners = polygon.get_attribute("points")
    first = overlay.locator("button").first.bounding_box()
    third = overlay.locator("button").nth(2).bounding_box()
    page.mouse.move(first["x"] + first["width"] / 2, first["y"] + first["height"] / 2)
    page.mouse.down()
    page.mouse.move(third["x"] + third["width"] / 2, third["y"] + third["height"] / 2)
    page.mouse.up()
    assert polygon.get_attribute("points") == corners
    page.locator("#modeCancelBtn").click()
    assert dimensions() == original
    expect(page.locator("#perspectiveOverlay")).to_be_hidden()

    move_top_left()
    expect(page.locator("#editorUndoBtn")).to_be_enabled()
    page.keyboard.press("Control+z")
    assert dimensions() == original
    page.keyboard.press("Control+y")
    corrected = dimensions()
    assert corrected[0] < original[0]
    page.keyboard.press("Control+z")

    move_top_left()
    page.locator("#quickEditRotateRightBtn").click()
    expect(overlay).to_be_hidden()
    assert dimensions() == corrected[::-1]
    page.keyboard.press("Control+z")
    assert dimensions() == corrected
    page.keyboard.press("Control+y")
    page.locator("#quickEditCropBtn").click()
    page.locator("#cropAspectRatioSelect").select_option("1:1")
    page.locator("#modeApplyBtn").click()
    cropped = dimensions()
    assert cropped[0] == cropped[1]

    with page.expect_response(lambda response: "/edit?mode=copy" in response.url) as reply:
        page.locator("#quickEditSaveCopyBtn").click()
    assert reply.value.ok
    item = reply.value.json()
    assert [item["width"], item["height"]] == cropped
    expect(page.locator("#loupeFileName")).to_contain_text("mountain.bmp")


def test_perspective_pixel_mapping_and_alpha(server, page: Page):
    page.goto(server["url"])
    result = page.evaluate("""async () => {
        const {rectifyPerspective} = await import('/quick-edit-perspective.js');
        const source = document.createElement('canvas');
        source.width = source.height = 100;
        const ctx = source.getContext('2d');
        for (const [x, y, color] of [
            [0, 0, 'rgba(255,0,0,0.5)'], [50, 0, 'lime'],
            [50, 50, 'blue'], [0, 50, 'yellow']
        ]) {
            ctx.fillStyle = color;
            ctx.fillRect(x, y, 50, 50);
        }
        const output = rectifyPerspective(source, [[0.2, 0.1], [0.8, 0.1], [0.9, 0.9], [0.1, 0.9]]);
        const target = output.getContext('2d');
        const pixel = (x, y) => Array.from(target.getImageData(x, y, 1, 1).data);
        return [output.width, output.height, pixel(0, 0), pixel(69, 0),
                pixel(69, 80), pixel(0, 80)];
    }""")
    assert result == [70, 81, [255, 0, 0, 128], [0, 255, 0, 255],
                      [0, 0, 255, 255], [255, 255, 0, 255]]


def test_perspective_panorama_warp_stays_within_source_pixel_budget(server, page: Page):
    page.goto(server["url"])
    width, height = page.evaluate("""async () => {
        const {rectifyPerspective} = await import('/quick-edit-perspective.js');
        const source = document.createElement('canvas');
        source.width = 2000;
        source.height = 100;
        const output = rectifyPerspective(source, [[0, 0], [0.5, 0], [1, 1], [0.5, 1]]);
        return [output.width, output.height];
    }""")
    assert width * height <= 2000 * 100
    assert 0.98 < width / height < 1.01
