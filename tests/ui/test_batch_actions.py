"""
Deterministic UI tests for Batch Actions.
"""

import os
import re
import sqlite3
import subprocess
from contextlib import closing
from datetime import datetime, timezone

import pytest
from playwright.sync_api import Page, expect


@pytest.mark.parametrize('shift', [False, True])
def test_batch_date_dialog_saves_selected_photos(server, page: Page, shift: bool):
    page.goto(server['url'])
    cards = page.locator('.photo-card')
    expect(cards).to_have_count(6)
    ids = [int(cards.nth(i).get_attribute('data-id')) for i in range(2)]
    previous_dates = {
        media_id: page.request.get(f"{server['url']}/api/media/{media_id}").json()['date_taken']
        for media_id in ids
    }
    cards.nth(0).click()
    cards.nth(1).click(modifiers=['Control'])
    page.locator('#batchDateBtn').click()
    if shift:
        page.locator('#shiftPlus1Btn').click()
        expected_dates = {media_id: timestamp + 3600 for media_id, timestamp in previous_dates.items()}
    else:
        page.locator('#batchDateModeExact').check()
        page.locator('#batchDateInput').fill('2025-03-15T12:30')
        timestamp = int(datetime(2025, 3, 15, 12, 30, tzinfo=timezone.utc).timestamp())
        expected_dates = dict.fromkeys(ids, timestamp)

    with page.expect_response('**/api/media/batch-date') as save:
        page.locator('#confirmBatchDateBtn').click()
    assert save.value.ok
    expect(page.locator('#batchDateModal')).to_be_hidden()
    actual_dates = {
        media_id: page.request.get(f"{server['url']}/api/media/{media_id}").json()['date_taken']
        for media_id in ids
    }
    assert actual_dates == expected_dates


def test_batch_shift_keeps_undated_photo_and_reports_deleted_target(server, page: Page):
    page.goto(server['url'])
    cards = page.locator('.photo-card')
    expect(cards).to_have_count(6)
    first, second = [int(cards.nth(i).get_attribute('data-id')) for i in range(2)]
    cards.nth(0).click()
    cards.nth(1).click(modifiers=['Control'])
    page.locator('#batchDateBtn').click()
    page.locator('#shiftPlus1Btn').click()

    # Change the catalog after the dialog opens, as another client could.
    assert page.request.post(f"{server['url']}/api/media/{first}/date", data={'date_taken': 0}).ok
    assert page.request.delete(f"{server['url']}/api/media/{second}").ok
    with page.expect_response('**/api/media/batch-date') as save:
        page.locator('#confirmBatchDateBtn').click()
    assert save.value.json()['failed_ids'] == [second]
    expect(page.get_by_text('Date changes succeeded for 1 and failed for 1.')).to_be_visible()
    expect(cards).to_have_count(5)
    assert page.request.get(f"{server['url']}/api/media/{first}").json()['date_taken'] == 0


def test_batch_action_bar_visibility_and_selection_count(server, page: Page):
    """Batch action bar appears when >= 2 cards are selected and updates count."""
    page.goto(server["url"])

    cards = page.locator(".photo-card")
    expect(cards).to_have_count(6)

    bar = page.locator("#batchActionBar")
    expect(bar).to_be_hidden()

    # Select 1 card -> batch bar still hidden
    cards.nth(0).click()
    expect(bar).to_be_hidden()

    # Select 2nd card with Ctrl -> batch bar appears
    cards.nth(1).click(modifiers=["Control"])
    expect(bar).to_be_visible()
    expect(page.locator("#batchSelectedCount")).to_have_text("2 selected")

    # Select 3rd card with Ctrl -> count updates to 3
    cards.nth(2).click(modifiers=["Control"])
    expect(page.locator("#batchSelectedCount")).to_have_text("3 selected")

    # Click batch deselect button -> all cards deselected, bar hidden
    page.locator("#batchClearBtn").click()
    expect(bar).to_be_hidden()
    expect(page.locator(".photo-card.selected")).to_have_count(0)


def test_batch_pick_and_reject(server, page: Page):
    """Batch Pick and Reject updates flag on all selected cards via combobox."""
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="sunset.bmp")
    card2 = page.locator(".photo-card", has_text="birthday.bmp")

    # Select both cards
    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Select Pick
    page.locator("#batchRateFlagSelect").select_option("pick")
    expect(card1.locator(".flag-badge.pick")).to_be_visible()
    expect(card2.locator(".flag-badge.pick")).to_be_visible()

    # Select Reject
    page.locator("#batchRateFlagSelect").select_option("reject")
    expect(card1.locator(".flag-badge.reject")).to_be_visible()
    expect(card2.locator(".flag-badge.reject")).to_be_visible()


def test_batch_rating(server, page: Page):
    """Batch Rating sets the star rating for all selected cards via combobox."""
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="birthday.bmp")
    card2 = page.locator(".photo-card", has_text="forest.bmp")

    # Select both cards (both initially rating 0)
    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Select 4th star in batch rating widget
    page.locator("#batchRateFlagSelect").select_option("rate-4")
    expect(card1.locator(".card-stars span.active")).to_have_count(4)
    expect(card2.locator(".card-stars span.active")).to_have_count(4)


def test_batch_add_tag(server, page: Page):
    """Batch Add Tag attaches keyword tag to all selected photos via Add Tag dialog."""
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="sunset.bmp")
    card2 = page.locator(".photo-card", has_text="beach.bmp")

    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Click Batch Add Tag -> opens modal
    page.locator("#batchAddTagBtn").click()
    modal = page.locator("#newTagModal")
    expect(modal).to_be_visible()
    expect(page.locator("#tagModalHeading")).to_have_text("Add Tag to 2 Photos")

    page.locator("#tagNameInput").fill("WeekendTrip")
    page.locator("#createTagSubmitBtn").click()
    expect(modal).to_be_hidden()

    # Inspect card 1: verify tag is present
    card1.click()
    expect(page.locator("#inspectorTags")).to_contain_text("WeekendTrip")

    # Inspect card 2: verify tag is present
    card2.click()
    expect(page.locator("#inspectorTags")).to_contain_text("WeekendTrip")


def test_batch_remove_tag_uses_selected_tag_union(server, page: Page):
    """Remove Tag reuses the tag dialog and offers only tags attached to selected photos."""
    page.goto(server["url"])

    mountain = page.locator(".photo-card", has_text="mountain.bmp")
    sunset = page.locator(".photo-card", has_text="sunset.bmp")
    mountain.click()
    sunset.click(modifiers=["Control"])

    page.locator("#batchRemoveTagBtn").click()
    modal = page.locator("#newTagModal")
    expect(modal).to_be_visible()
    expect(page.locator("#tagModalHeading")).to_have_text("Remove Tag from 2 Photos")
    expect(page.locator("#tagNameInputGroup")).to_be_hidden()
    expect(page.locator("#removeTagSelectGroup")).to_be_visible()

    page.locator("#catBtnPlaces").click()
    # Places contains Alps from mountain.bmp; unrelated and empty categories are unavailable.
    expect(page.locator("#removeTagSelect option")).to_have_count(2)
    expect(page.locator("#removeTagSelect option").nth(1)).to_have_text("Alps")
    expect(page.locator("#catBtnEvents")).to_be_disabled()
    expect(page.locator("#catBtnKeyword")).to_be_enabled()

    page.locator("#removeTagSelect").select_option(label="Alps")
    expect(page.locator("#createTagSubmitBtn")).to_be_enabled()
    with page.expect_response(lambda r: "/api/media/batch-tags" in r.url and r.request.method == "DELETE" and r.ok):
        page.locator("#createTagSubmitBtn").click()
    expect(modal).to_be_hidden()

    mountain.click()
    expect(page.locator("#inspectorTags")).not_to_contain_text("Alps")
    sunset.click()
    expect(page.locator("#inspectorTags")).to_contain_text("Sunset")


def test_batch_clear_gps_preserves_manual_places_and_unselected_photo(server, page: Page):
    base_url = server["url"]
    items = {item["file_name"]: item["id"] for item in server["env"]["items"]}
    mountain_id, sunset_id, beach_id = (items[name] for name in ("mountain.bmp", "sunset.bmp", "beach.bmp"))
    derived_place = "GPS-derived place"
    with closing(sqlite3.connect(server["env"]["db_path"])) as db, db:
        tag_id = db.execute("INSERT INTO tags (name, category) VALUES (?, 'places')", (derived_place,)).lastrowid
        db.execute("INSERT INTO media_tags (media_id, tag_id) VALUES (?, ?)", (mountain_id, tag_id))
        db.execute(
            "INSERT INTO media_tag_provenance (media_id, tag_id, manual, source) VALUES (?, ?, 0, 'gps')",
            (mountain_id, tag_id),
        )

    def exif(media_id):
        return page.request.get(f"{base_url}/api/media/{media_id}").json()["exif"]

    assert exif(mountain_id)["altitude"] == 1500
    assert exif(sunset_id)["has_gps"] is False
    beach_exif = exif(beach_id)
    page.goto(base_url)
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapPhotoCount")).to_have_text("2")
    page.locator("#viewGridBtn").click()

    mountain = page.locator(".photo-card", has_text="mountain.bmp")
    sunset = page.locator(".photo-card", has_text="sunset.bmp")
    mountain.click()
    expect(page.locator("#inspectorTags")).to_contain_text(derived_place)
    sunset.click(modifiers=["Control"])
    page.locator("#batchRemoveTagBtn").click()
    modal = page.locator("#newTagModal")
    modal.get_by_label("Action").select_option(label="Clear GPS")
    expect(page.locator("#batchRemoveGpsDescription")).to_be_visible()
    with page.expect_response("**/api/media/batch-gps") as save:
        modal.get_by_role("button", name="Clear GPS", exact=True).click()
    response = save.value
    assert response.ok
    body = response.request.post_data_json
    assert body["has_gps"] is False
    assert sorted(body["ids"]) == sorted([mountain_id, sunset_id])
    assert response.json()["updated_count"] == 2
    expect(modal).to_be_hidden()
    expect(page.locator(".toast-success")).to_contain_text("GPS clearing applied to photos: 2.")

    for media_id in (mountain_id, sunset_id):
        cleared = exif(media_id)
        assert cleared["has_gps"] is False
        assert (cleared["latitude"], cleared["longitude"], cleared["altitude"]) == (0, 0, 0)
    assert exif(beach_id) == beach_exif

    mountain.click()
    expect(page.locator("#inspectorTags")).to_contain_text("Alps")
    expect(page.locator("#inspectorTags")).not_to_contain_text(derived_place)
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapPhotoCount")).to_have_text("1")
    expect(page.locator(".custom-photo-pin img")).to_have_attribute("alt", "beach.bmp")


def test_batch_remove_face_shows_empty_state_for_unnamed_detections(server, page: Page):
    page.goto(server["url"])
    page.locator(".photo-card", has_text="mountain.bmp").click()
    page.locator(".photo-card", has_text="sunset.bmp").click(modifiers=["Control"])
    page.locator("#batchRemoveTagBtn").click()
    modal = page.locator("#newTagModal")
    page.route("**/api/faces/media/*", lambda route: route.fulfill(json={"faces": [
        {"id": 42, "person_tag_id": None, "suggestions": [{"tag_id": 7, "name": "Suggested Name"}]},
    ]}))

    modal.get_by_label("Action").select_option("face")
    expect(modal.get_by_role("status")).to_have_text("No named faces in the selected photos.")
    person = modal.get_by_label("Person", exact=True)
    expect(person).to_be_disabled()
    expect(person.locator("option")).to_have_text(["Select a person"])
    expect(modal.get_by_role("button", name="Remove Face Name", exact=True)).to_be_disabled()
    expect(modal.get_by_role("button", name="Retry", exact=True)).to_be_hidden()


def test_batch_remove_face_retries_full_selection_after_discovery_error(server, page: Page):
    page.goto(server["url"])
    mountain = page.locator(".photo-card", has_text="mountain.bmp")
    sunset = page.locator(".photo-card", has_text="sunset.bmp")
    mountain_id = int(mountain.get_attribute("data-id"))
    sunset_id = int(sunset.get_attribute("data-id"))
    mountain.click()
    sunset.click(modifiers=["Control"])
    page.locator("#batchRemoveTagBtn").click()
    modal = page.locator("#newTagModal")
    reads = []
    fail_sunset = True

    def respond_to_faces(route):
        media_id = int(route.request.url.rsplit("/", 1)[-1])
        reads.append(media_id)
        if media_id == sunset_id and fail_sunset:
            route.fulfill(status=503, json={"error": "Temporarily unavailable"})
            return
        faces = [{"id": 42, "revision": 1, "person_tag_id": 7, "person_name": "Confirmed Name"}]
        route.fulfill(json={"faces": faces if media_id == mountain_id else []})

    page.route("**/api/faces/media/*", respond_to_faces)
    modal.get_by_label("Action").select_option("face")
    expect(modal.get_by_role("status")).to_have_text(
        "Could not load named faces. Photos affected: 1. Retry to load the full selection."
    )
    person = modal.get_by_label("Person", exact=True)
    submit = modal.get_by_role("button", name="Remove Face Name", exact=True)
    retry = modal.get_by_role("button", name="Retry", exact=True)
    expect(person).to_be_disabled()
    expect(person.locator("option")).to_have_text(["Select a person"])
    expect(submit).to_be_disabled()
    expect(retry).to_be_visible()
    assert sorted(reads) == sorted([mountain_id, sunset_id])

    reads.clear()
    fail_sunset = False
    retry.click()
    expect(person.locator("option")).to_have_text(["Select a person", "Confirmed Name"])
    expect(retry).to_be_hidden()
    expect(modal.get_by_role("status")).to_be_hidden()
    assert sorted(reads) == sorted([mountain_id, sunset_id])
    expect(submit).to_be_disabled()
    person.select_option(label="Confirmed Name")
    expect(submit).to_be_enabled()


def test_batch_operations_single_http_call(server, page: Page):
    """Batch rating, flag, and tag actions send a single batch HTTP request rather than N individual calls."""
    page.goto(server["url"])

    cards = page.locator(".photo-card")
    expect(cards).to_have_count(6)

    # Select 3 photos
    cards.nth(0).click()
    cards.nth(1).click(modifiers=["Control"])
    cards.nth(2).click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    api_calls = []
    page.on("request", lambda r: api_calls.append(r.url) if "/api/" in r.url else None)

    # 1. Batch Flag
    api_calls.clear()
    with page.expect_response(lambda r: "/api/media/batch-flag" in r.url and r.ok) as response_info:
        page.locator("#batchRateFlagSelect").select_option("pick")
    response_info.value
    flag_calls = [url for url in api_calls if "flag" in url]
    assert len(flag_calls) == 1
    assert "/api/media/batch-flag" in flag_calls[0]

    # 2. Batch Rating
    api_calls.clear()
    with page.expect_response(lambda r: "/api/media/batch-rating" in r.url and r.ok) as response_info:
        page.locator("#batchRateFlagSelect").select_option("rate-5")
    response_info.value
    rating_calls = [url for url in api_calls if "rating" in url]
    assert len(rating_calls) == 1
    assert "/api/media/batch-rating" in rating_calls[0]

    # 3. Batch Tag
    api_calls.clear()
    page.locator("#batchAddTagBtn").click()
    page.locator("#tagNameInput").fill("SingleBatchTag")
    with page.expect_response(lambda r: "/api/media/batch-tags" in r.url and r.ok) as response_info:
        page.locator("#createTagSubmitBtn").click()
    response_info.value
    expect(page.locator("#newTagModal")).to_be_hidden()
    tag_calls = [url for url in api_calls if "batch-tags" in url]
    assert len(tag_calls) == 1
    assert "/api/media/batch-tags" in tag_calls[0]


def test_batch_move_dialog_open_and_cancel(server, page: Page):
    """Batch Move button opens dialog asking user for path and can be closed/cancelled."""
    page.goto(server["url"])

    cards = page.locator(".photo-card")
    expect(cards).to_have_count(6)

    # Select 2 cards
    cards.nth(0).click()
    cards.nth(1).click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Move button is in the batch toolbar
    move_btn = page.locator("#batchMoveBtn")
    expect(move_btn).to_be_visible()

    # Click Move -> opens dialog
    move_btn.click()
    modal = page.locator("#batchMoveModal")
    expect(modal).to_be_visible()
    expect(page.locator("#batchMoveTargetCount")).to_contain_text("2 selected photos")

    # Cancel button closes dialog
    page.locator("#cancelBatchMoveBtn").click()
    expect(modal).to_be_hidden()

    # Reopen and test Escape key closes dialog
    move_btn.click()
    expect(modal).to_be_visible()
    page.keyboard.press("Escape")
    expect(modal).to_be_hidden()


def test_batch_move_photos_to_new_path(server, page: Page):
    """Batch move asks user for path and moves media to new path, updating catalog."""
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="sunset.bmp")
    card2 = page.locator(".photo-card", has_text="mountain.bmp")

    # Select both cards
    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Click Move button
    page.locator("#batchMoveBtn").click()
    modal = page.locator("#batchMoveModal")
    expect(modal).to_be_visible()

    # Enter new destination path
    page.locator("#batchMovePathInput").fill("nature/vacation")
    with page.expect_response(lambda r: "/api/media/batch-move" in r.url) as response_info:
        page.locator("#confirmBatchMoveBtn").click()
    response = response_info.value
    expect(modal).to_be_hidden()

    # Wait for completion and verify toast or update
    expect(page.locator(".toast-success")).to_be_visible()
    expect(page.locator(".toast-success")).to_contain_text("Moved 2 photos to nature/vacation")

    # Folders sidebar should now list the new folder
    expect(page.locator("#foldersTree")).to_contain_text("vacation")

    # Verify files moved on disk within test environment photos directory
    photos_dir = server["env"]["photos_dir"]
    assert os.path.isfile(os.path.join(photos_dir, "nature", "vacation", "mountain.bmp"))
    assert os.path.isfile(os.path.join(photos_dir, "nature", "vacation", "sunset.bmp"))
    assert not os.path.exists(os.path.join(photos_dir, "nature", "mountain.bmp"))
    assert not os.path.exists(os.path.join(photos_dir, "nature", "sunset.bmp"))


@pytest.mark.parametrize("linked_folder", [False, True], ids=["parent", "linked-folder"])
def test_batch_move_outside_photos_dir_is_rejected(server, page: Page, linked_folder: bool):
    """Batch move rejects paths outside the photos directory."""
    photos_dir = server["env"]["photos_dir"]
    outside = os.path.join(server["env"]["tmpdir"], "outside")
    destination = "../../outside_dir"
    if linked_folder:
        os.mkdir(outside)
        if os.name == "nt":
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", "linked", r"..\outside"],
                           cwd=photos_dir, check=True, capture_output=True)
        else:
            os.symlink(outside, os.path.join(photos_dir, "linked"), target_is_directory=True)
        destination = "linked/new-folder"
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="sunset.bmp")
    card2 = page.locator(".photo-card", has_text="mountain.bmp")

    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    page.locator("#batchMoveBtn").click()
    modal = page.locator("#batchMoveModal")
    expect(modal).to_be_visible()

    # Enter path that navigates outside photos directory
    page.locator("#batchMovePathInput").fill(destination)
    page.locator("#confirmBatchMoveBtn").click()

    expect(page.locator(".toast-error")).to_be_visible()
    expect(page.locator(".toast-error")).to_contain_text("inside the photos directory")
    if linked_folder:
        assert os.listdir(outside) == []
        assert os.path.isfile(os.path.join(photos_dir, "nature", "sunset.bmp"))

    # Modal stays open so user can fix the input without losing their work
    expect(modal).to_be_visible()

    # Photos do not disappear from media grid
    expect(page.locator(".photo-card")).to_have_count(6)
    expect(card1).to_have_class(re.compile(r"\bselected\b"))
    expect(card2).to_have_class(re.compile(r"\bselected\b"))
    expect(page.locator("#batchSelectedCount")).to_have_text("2 selected")

    # User can cancel the modal and the selection is fully preserved
    page.locator("#cancelBatchMoveBtn").click()
    expect(modal).to_be_hidden()
    expect(page.locator(".photo-card")).to_have_count(6)
    expect(card1).to_have_class(re.compile(r"\bselected\b"))
    expect(card2).to_have_class(re.compile(r"\bselected\b"))


def test_batch_delete_button_last_position(server, page: Page):
    """Batch delete button is located at the last position in the batch action bar."""
    page.goto(server["url"])

    cards = page.locator(".photo-card")
    cards.nth(0).click()
    cards.nth(1).click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Verify that the last element child of #batchActionBar is #batchDeleteBtn
    is_last = page.evaluate("""() => {
        const bar = document.getElementById('batchActionBar');
        const lastChild = bar.lastElementChild;
        return lastChild && lastChild.id === 'batchDeleteBtn';
    }""")
    assert is_last is True


def test_batch_combobox_unflag_and_clear_rating(server, page: Page):
    """Batch combobox can clear flag and clear rating for selected cards."""
    page.goto(server["url"])

    card1 = page.locator(".photo-card", has_text="sunset.bmp")
    card2 = page.locator(".photo-card", has_text="birthday.bmp")

    card1.click()
    card2.click(modifiers=["Control"])
    expect(page.locator("#batchActionBar")).to_be_visible()

    # Pick cards first
    page.locator("#batchRateFlagSelect").select_option("pick")
    expect(card1.locator(".flag-badge.pick")).to_be_visible()
    expect(card2.locator(".flag-badge.pick")).to_be_visible()

    # Unflag via combobox
    page.locator("#batchRateFlagSelect").select_option("unflag")
    expect(card1.locator(".flag-badge.pick")).to_be_hidden()
    expect(card2.locator(".flag-badge.pick")).to_be_hidden()

    # Rate 3 stars
    page.locator("#batchRateFlagSelect").select_option("rate-3")
    expect(card1.locator(".card-stars span.active")).to_have_count(3)
    expect(card2.locator(".card-stars span.active")).to_have_count(3)

    # Clear rating via combobox (0 stars)
    page.locator("#batchRateFlagSelect").select_option("rate-0")
    expect(card1.locator(".card-stars span.active")).to_have_count(0)
    expect(card2.locator(".card-stars span.active")).to_have_count(0)





