"""
Deterministic UI tests for Map View, Photo Pins, Leaflet Popups, Inspector Mini-Map, and Geotagging.
"""

import re
import json
import urllib.request
from pytest import approx, mark
from playwright.sync_api import Page, expect


def test_map_view_toggle(server, page: Page):
    """Test toggling between Grid View and Map View via buttons and keyboard shortcuts (G/M)."""
    page.goto(server["url"])

    grid_btn = page.locator("#viewGridBtn")
    map_btn = page.locator("#viewMapBtn")
    grid_container = page.locator("#gridScrollContainer")
    map_container = page.locator("#mapViewContainer")

    # Initial state: Grid view active
    expect(grid_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(map_btn).not_to_have_class(re.compile(r"\bactive\b"))
    expect(grid_container).to_be_visible()
    expect(map_container).to_be_hidden()

    # 1. Switch to Map View via button
    map_btn.click()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(grid_btn).not_to_have_class(re.compile(r"\bactive\b"))
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()

    # 2. Switch back to Grid View via button
    grid_btn.click()
    expect(grid_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(map_btn).not_to_have_class(re.compile(r"\bactive\b"))
    expect(grid_container).to_be_visible()
    expect(map_container).to_be_hidden()

    # 3. Switch to Map View via "m" keyboard shortcut
    page.keyboard.press("m")
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(map_container).to_be_visible()

    # 4. Switch to Grid View via "g" keyboard shortcut
    page.keyboard.press("g")
    expect(grid_btn).to_have_class(re.compile(r"\bactive\b"))
    expect(grid_container).to_be_visible()


def test_map_markers_and_popup(server, page: Page):
    """Photos with GPS coordinates render as custom pins on the map, opening interactive popups."""
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    # In default fixtures: mountain.bmp and beach.bmp have GPS coordinates (2 total)
    expect(page.locator("#mapPhotoCount")).to_have_text("2")

    # Verify custom photo pin markers are present
    pins = page.locator(".custom-photo-pin")
    expect(pins).to_have_count(2)

    # Click the pin for mountain.bmp
    mountain_pin = page.locator(".photo-pin-inner", has=page.locator("img[alt='mountain.bmp']"))
    expect(mountain_pin).to_be_visible()
    mountain_pin.click()

    # Popup card should open
    popup = page.locator(".map-popup-card")
    expect(popup).to_be_visible()
    expect(popup.locator(".map-popup-title")).to_have_text("mountain.bmp")
    expect(popup.locator(".map-popup-coords")).to_contain_text("46.50000, 11.35000")

    # Star rating is interactive in popup
    stars = popup.locator(".map-popup-rating span")
    expect(stars).to_have_count(5)

    # Click Loupe hint in popup to open fullscreen Loupe
    popup.locator(".map-popup-thumb-wrap").click()
    expect(page.locator("#loupeModal")).to_be_visible()
    expect(page.locator("#loupeFileName")).to_contain_text("mountain.bmp")

    # Close loupe returns to map view
    page.locator("#loupeCloseBtn").click()
    expect(page.locator("#loupeModal")).to_be_hidden()
    expect(page.locator("#mapViewContainer")).to_be_visible()


def open_movable_cluster(server, page: Page):
    photos = {}
    for name, lon, altitude in [("sunset.bmp", 2.2945, 32.5), ("birthday.bmp", 2.3376, 41.0)]:
        photo_id = next(item["id"] for item in server["env"]["items"] if item["file_name"] == name)
        coords = {"latitude": 48.8584, "longitude": lon, "altitude": altitude}
        response = page.request.post(f"{server['url']}/api/media/{photo_id}/gps", data=coords)
        assert response.ok
        photos[name] = (photo_id, coords)

    page.goto(server["url"])
    expect(page.locator(".photo-card")).to_have_count(6)
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapPhotoCount")).to_have_text("4")
    page.evaluate("window.imagineUI.state.mapInstance.setView([48.8584, 2.316], 10, { animate: false })")
    cluster = page.locator(".custom-photo-pin", has=page.locator(".photo-pin-count", has_text="2"))
    cluster.click()
    return photos, cluster


def test_map_move_current_photo_in_cluster(server, page: Page):
    photos, cluster = open_movable_cluster(server, page)
    popup = page.locator(".map-popup-card:visible")
    popup.locator("#popNextBtn").click()
    active_name = popup.locator(".map-popup-title").inner_text()
    photo_id, _ = photos[active_name]

    requests = []
    page.on("request", lambda request: requests.append(request.url))
    popup.get_by_role("button", name="Move", exact=True).click()
    prompt = page.locator("#mapMovePrompt")
    expect(prompt).to_contain_text("Click the map to move this photo.")
    page.keyboard.press("Escape")
    expect(prompt).to_be_hidden()
    assert page.evaluate("window.imagineUI.state.mapMoveIds") is None
    assert not any(url.endswith("/api/media/batch-gps") for url in requests)

    cluster.click()
    expect(popup.locator(".map-popup-title")).to_have_text(active_name)
    popup.get_by_role("button", name="Move", exact=True).click()

    position = {"x": 220, "y": 220}
    expected = page.evaluate(
        "([x, y]) => window.imagineUI.state.mapInstance.containerPointToLatLng([x, y])",
        [position["x"], position["y"]],
    )
    with page.expect_response("**/api/media/batch-gps") as result:
        page.locator("#leafletMap").click(position=position)
    assert result.value.ok
    assert result.value.request.post_data_json["ids"] == [photo_id]
    expect(prompt).to_be_hidden()
    expect(page.locator("#mapPhotoCount")).to_have_text("4")

    for name, (item_id, original) in photos.items():
        exif = page.request.get(f"{server['url']}/api/media/{item_id}").json()["exif"]
        assert exif["latitude"] == approx(expected["lat"] if name == active_name else original["latitude"])
        assert exif["longitude"] == approx(expected["lng"] if name == active_name else original["longitude"])
        assert exif["altitude"] == approx(original["altitude"])


def test_map_move_entire_cluster_to_search_result(server, page: Page):
    photos, _ = open_movable_cluster(server, page)
    popup = page.locator(".map-popup-card:visible")
    popup.get_by_role("button", name="Move all 2").click()
    prompt = page.locator("#mapMovePrompt")
    expect(prompt).to_contain_text("Click the map to move 2 photos.")

    page.locator("#mapSearchInput").fill("51.5, -0.12")
    page.locator("#mapSearchResults .map-search-item").click()
    destination = page.locator(".search-result-popup").get_by_role("button", name="Move here")
    with page.expect_response("**/api/media/batch-gps") as result:
        destination.click()
    assert result.value.ok
    assert sorted(result.value.request.post_data_json["ids"]) == sorted(item[0] for item in photos.values())
    expect(prompt).to_be_hidden()
    expect(page.locator(".search-location-pin")).to_be_hidden()
    expect(page.locator("#mapPhotoCount")).to_have_text("4")
    expect(page.locator(".custom-photo-pin", has=page.locator(".photo-pin-count", has_text="2"))).to_be_visible()

    for photo_id, original in photos.values():
        exif = page.request.get(f"{server['url']}/api/media/{photo_id}").json()["exif"]
        assert exif["latitude"] == approx(51.5)
        assert exif["longitude"] == approx(-0.12)
        assert exif["altitude"] == approx(original["altitude"])


@mark.parametrize("move_all", [False, True], ids=["one-photo", "whole-cluster"])
def test_map_move_to_another_photo(server, page: Page, move_all):
    mountain_id = next(item["id"] for item in server["env"]["items"] if item["file_name"] == "mountain.bmp")
    destination = {"latitude": 46.50123456, "longitude": 11.35678912, "altitude": 1200}
    assert page.request.post(f"{server['url']}/api/media/{mountain_id}/gps", data=destination).ok
    photos, _ = open_movable_cluster(server, page)
    popup = page.locator(".map-popup-card:visible")
    active_name = popup.locator(".map-popup-title").inner_text()
    move_button = "Move all 2" if move_all else "Move"
    moved_ids = {photo_id for name, (photo_id, _) in photos.items() if move_all or name == active_name}
    popup.get_by_role("button", name=move_button, exact=True).click()

    page.evaluate("window.imagineUI.state.mapInstance.panTo([46.50123456, 11.35678912], { animate: false })")
    page.locator(".photo-pin-inner", has=page.locator("img[alt='mountain.bmp']")).click()
    destination_popup = popup.filter(has=page.locator(".map-popup-title", has_text="mountain.bmp"))
    place_here = destination_popup.get_by_role("button", name="Place here", exact=True)
    expect(place_here).to_be_visible()

    with page.expect_response("**/api/media/batch-gps") as result:
        place_here.click()
    assert result.value.ok
    assert set(result.value.request.post_data_json["ids"]) == moved_ids
    expect(page.locator("#mapMovePrompt")).to_be_hidden()
    expect(place_here).to_have_count(0)

    for photo_id, original in [*photos.values(), (mountain_id, destination)]:
        exif = page.request.get(f"{server['url']}/api/media/{photo_id}").json()["exif"]
        expected = destination if photo_id in moved_ids else original
        assert exif["latitude"] == approx(expected["latitude"], rel=0, abs=1e-8)
        assert exif["longitude"] == approx(expected["longitude"], rel=0, abs=1e-8)
        assert exif["altitude"] == approx(original["altitude"])


def test_inspector_show_on_map(server, page: Page):
    """Selecting a photo with GPS in Inspector displays mini-map and Show on Map centers the map."""
    page.goto(server["url"])

    # Select mountain.bmp in Grid view
    card = page.locator(".photo-card", has_text="mountain.bmp")
    card.click()

    # Inspector shows GPS and mini-map
    expect(page.locator("#infoGps")).to_contain_text("46.50000, 11.35000")
    expect(page.locator("#inspectorShowOnMapBtn")).to_be_visible()
    expect(page.locator("#inspectorMiniMap")).to_be_visible()

    # Click Show on Map
    page.locator("#inspectorShowOnMapBtn").click()

    # Should switch to Map View and open popup
    expect(page.locator("#mapViewContainer")).to_be_visible()
    popup = page.locator(
        "#mapViewContainer .map-popup-card:not(.search-result-popup):visible",
        has_text="mountain.bmp",
    ).first
    expect(popup).to_be_visible()
    expect(popup.locator(".map-popup-title")).to_have_text("mountain.bmp")


def test_geotag_placement_on_map(server, page: Page):
    """Placing an unmapped photo on the map assigns GPS coordinates and renders a pin."""
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()
    expect(page.locator("#mapPhotoCount")).to_have_text("2")

    # Open unmapped tray
    page.locator("#mapToggleUnmappedBtn").click()
    tray = page.locator("#unmappedTray")
    expect(tray).to_be_visible()

    # 4 photos are unmapped in default fixtures (sunset.bmp, birthday.bmp, portrait.bmp, forest.bmp)
    unmapped_chips = page.locator(".unmapped-chip")
    expect(unmapped_chips).to_have_count(4)

    # Click sunset.bmp chip to enter placement mode
    sunset_chip = page.locator(".unmapped-chip", has_text="sunset.bmp")
    sunset_chip.click()
    expect(sunset_chip).to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#mapViewContainer")).to_have_class(re.compile(r"\bplacement-mode\b"))

    # Click on the Leaflet map to place sunset.bmp
    page.locator("#leafletMap").click(position={"x": 200, "y": 200})

    # Placement mode exits and photo count increments to 3
    expect(page.locator("#mapPhotoCount")).to_have_text("3")
    expect(page.locator(".custom-photo-pin")).to_have_count(3)

    # In unmapped tray, count decreased to 3
    expect(page.locator(".unmapped-chip")).to_have_count(3)


def test_map_place_search_coordinates_and_catalog(server, page: Page):
    """Searching coordinates or catalog photos on map shows results dropdown and places a pin."""
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    # Map search overlay should be visible
    search_input = page.locator("#mapSearchInput")
    expect(search_input).to_be_visible()
    search_icon = page.locator("#mapSearchIcon")
    expect(search_icon).to_be_visible()

    # Verify typing hides the lupe (search icon) and clearing shows it
    search_input.fill("test")
    expect(search_icon).to_be_hidden()
    search_input.fill("")
    expect(search_icon).to_be_visible()

    # 1. Search by coordinate
    search_input.fill("48.8584, 2.2945")
    expect(search_icon).to_be_hidden()
    results = page.locator("#mapSearchResults")
    expect(results).to_be_visible()

    first_item = results.locator(".map-search-item").first
    expect(first_item.locator(".item-title")).to_contain_text("Coordinates: 48.8584, 2.2945")

    # Click result to place pin
    first_item.click()
    expect(results).to_be_hidden()
    expect(search_input).to_have_value("Coordinates: 48.8584, 2.2945")
    expect(search_icon).to_be_hidden()

    # Verify search location pin is rendered on map
    search_pin = page.locator(".search-location-pin")
    expect(search_pin).to_be_visible()

    # Popup card should open
    popup = page.locator(".map-popup-card.search-result-popup")
    expect(popup).to_be_visible()
    expect(popup.locator(".map-popup-title")).to_contain_text("Coordinates: 48.8584, 2.2945")

    # 2. Clear search
    clear_btn = page.locator("#clearMapSearchBtn")
    expect(clear_btn).to_be_visible()
    clear_btn.click()
    expect(search_input).to_have_value("")
    expect(search_pin).to_be_hidden()
    expect(search_icon).to_be_visible()

    # 3. Search catalog photo
    search_input.fill("mountain")
    expect(results).to_be_visible()
    catalog_item = results.locator(".map-search-item", has_text="mountain.bmp")
    expect(catalog_item).to_be_visible()
    expect(catalog_item.locator(".item-badge")).to_have_text("Photo")
    catalog_item.click()

    expect(page.locator(".search-location-pin")).to_be_visible()


def test_map_place_search_geotag_place_here(server, page: Page):
    """Searching a place and clicking 'Place Photo Here' geotags the selected unmapped photo."""
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()

    # Open unmapped tray and select sunset.bmp
    page.locator("#mapToggleUnmappedBtn").click()
    page.locator(".unmapped-chip", has_text="sunset.bmp").click()

    # Search coordinates for a place
    page.locator("#mapSearchInput").fill("37.7749, -122.4194")
    results = page.locator("#mapSearchResults")
    expect(results).to_be_visible()
    results.locator(".map-search-item").first.click()

    # Popup has 'Place "sunset.bmp" Here' button
    popup = page.locator(".map-popup-card.search-result-popup")
    expect(popup).to_be_visible()
    place_btn = popup.locator(".place-here-btn")
    expect(place_btn).to_be_visible()
    expect(place_btn).to_contain_text("sunset.bmp")

    # Click place button
    place_btn.click()

    # Photo count increments from 2 to 3
    expect(page.locator("#mapPhotoCount")).to_have_text("3")
    expect(page.locator(".custom-photo-pin")).to_have_count(3)


def test_unmapped_tray_multi_select_and_batch_placement(server, page: Page):
    """Selecting multiple photos in the unmapped tray and placing them batch-geotags all of them."""
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapPhotoCount")).to_have_text("2")

    # Open unmapped tray
    page.locator("#mapToggleUnmappedBtn").click()
    tray = page.locator("#unmappedTray")
    expect(tray).to_be_visible()

    # 4 unmapped photos
    chips = page.locator(".unmapped-chip")
    expect(chips).to_have_count(4)

    # 1. Test Select All
    select_all_btn = page.locator("#unmappedSelectAllBtn")
    expect(select_all_btn).to_be_visible()
    select_all_btn.click()

    # All 4 chips should be active with check badges
    expect(page.locator(".unmapped-chip.active")).to_have_count(4)
    expect(page.locator(".unmapped-chip-check")).to_have_count(4)
    expect(page.locator("#unmappedSelectedCount")).to_have_text("4 selected")
    expect(page.locator("#mapViewContainer")).to_have_class(re.compile(r"\bplacement-mode\b"))

    # 2. Test Deselect
    deselect_btn = page.locator("#unmappedDeselectAllBtn")
    expect(deselect_btn).to_be_visible()
    deselect_btn.click()
    expect(page.locator(".unmapped-chip.active")).to_have_count(0)
    expect(page.locator("#unmappedSelectedCount")).to_be_hidden()
    expect(page.locator("#mapViewContainer")).not_to_have_class(re.compile(r"\bplacement-mode\b"))

    # 3. Multi-select two photos using Ctrl+Click
    sunset_chip = page.locator(".unmapped-chip", has_text="sunset.bmp")
    birthday_chip = page.locator(".unmapped-chip", has_text="birthday.bmp")

    sunset_chip.click()
    expect(sunset_chip).to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#unmappedSelectedCount")).to_have_text("1 selected")

    # Ctrl+Click on birthday.bmp
    birthday_chip.click(modifiers=["Control"])
    expect(sunset_chip).to_have_class(re.compile(r"\bactive\b"))
    expect(birthday_chip).to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#unmappedSelectedCount")).to_have_text("2 selected")

    # 4. Click on map to place both photos
    page.locator("#leafletMap").click(position={"x": 250, "y": 250})

    # Placement mode exits, total mapped photos increments from 2 to 4
    expect(page.locator("#mapPhotoCount")).to_have_text("4")
    # Remaining unmapped photos should be 2 (portrait.bmp, forest.bmp)
    expect(page.locator(".unmapped-chip")).to_have_count(2)


def test_map_clustering_zoom_combine_and_decombine(server, page: Page):
    """Photos near each other combine into a cluster with < > navigation when zoomed out,
    and decombine into separate pins when zoomed in enough.
    """
    # Geotag sunset.bmp and birthday.bmp near each other in Paris (~3.3km apart)
    sunset = next(i for i in server["env"]["items"] if i["file_name"] == "sunset.bmp")
    birthday = next(i for i in server["env"]["items"] if i["file_name"] == "birthday.bmp")

    for item_id, lat, lon in [(sunset["id"], 48.8584, 2.2945), (birthday["id"], 48.8606, 2.3376)]:
        req = urllib.request.Request(
            f"{server['url']}/api/media/{item_id}/gps",
            data=json.dumps({"has_gps": True, "latitude": lat, "longitude": lon, "altitude": 0.0}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST"
        )
        with urllib.request.urlopen(req) as resp:
            assert resp.status == 200

    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()
    expect(page.locator("#mapPhotoCount")).to_have_text("4")

    # 1. Set zoom to 10 centered over Paris (where 3.3km is ~22px < 50px radius)
    page.evaluate("() => window.imagineUI.state.mapInstance.setView([48.83, 2.316], 10)")

    # When zoomed out, the 2 Paris photos should COMBINE into 1 cluster pin with badge count '2'
    cluster_badge = page.locator(".photo-pin-count", has_text="2")
    expect(cluster_badge).to_be_visible()

    # Click the cluster pin to open popup
    cluster_pin = page.locator(".photo-pin-inner", has=cluster_badge)
    cluster_pin.click()

    popup = page.locator(".map-popup-card")
    expect(popup).to_be_visible()

    # Verify navigation <> bar is present showing "1 of 2"
    nav = popup.locator(".map-popup-nav")
    expect(nav).to_be_visible()
    expect(nav).to_contain_text("1 of 2")

    # Navigate to 2nd photo
    popup.locator("#popNextBtn").click()
    expect(nav).to_contain_text("2 of 2")

    # Navigate back to 1st photo
    popup.locator("#popPrevBtn").click()
    expect(nav).to_contain_text("1 of 2")

    # 2. Zoom in enough (zoom 15, where 3.3km is ~350px > 50px radius)
    # The cluster should DECOMBINE into 2 separate individual pins
    page.evaluate("() => window.imagineUI.state.mapInstance.setView([48.859, 2.316], 15)")

    # In Paris, there should now be no badge '2'
    expect(cluster_badge).to_be_hidden()

    # Both individual photo pins should now be visible on the map
    sunset_pin = page.locator(".photo-pin-inner", has=page.locator("img[alt='sunset.bmp']"))
    birthday_pin = page.locator(".photo-pin-inner", has=page.locator("img[alt='birthday.bmp']"))
    expect(sunset_pin).to_be_visible()
    expect(birthday_pin).to_be_visible()

    # Click sunset pin: popup opens for sunset without < > navigation
    sunset_pin.click()
    expect(popup).to_be_visible()
    expect(popup.locator(".map-popup-title")).to_have_text("sunset.bmp")
    expect(popup.locator(".map-popup-nav")).to_be_hidden()

    # 3. Zoom back out to zoom 10: photos should COMBINE back together
    page.evaluate("() => window.imagineUI.state.mapInstance.setView([48.83, 2.316], 10)")

    # Close the individual popup before opening the rebuilt cluster popup. The
    # map keeps popup DOM nodes around briefly while Leaflet redraws markers.
    expect(cluster_badge).to_be_visible()
    page.evaluate("() => window.imagineUI.state.mapInstance.closePopup()")
    expect(page.locator(".map-popup-card:visible")).to_have_count(0)
    cluster_pin.click()
    active_popup = page.locator(".map-popup-card:visible")
    expect(active_popup).to_have_count(1)
    expect(active_popup.locator(".map-popup-nav")).to_be_visible()
    expect(active_popup.locator(".map-popup-nav")).to_contain_text("1 of 2")


def test_map_pagination_controls(server, page: Page):
    """Verify Map toolbar and Unmapped tray pagination controls when photos exceed loaded page."""
    page.goto(server["url"])
    expect(page.locator(".photo-card")).to_have_count(6)

    # Simulate catalog has more photos than loaded page (totalCount = 10, loaded = 6)
    page.evaluate("() => { window.imagineUI.state.totalCount = 10; }")

    # Switch to Map view
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    # Open unmapped tray
    page.locator("#mapToggleUnmappedBtn").click()
    expect(page.locator("#unmappedTray")).to_be_visible()

    load_more_btn = page.locator("#mapLoadMoreBtn")
    load_all_btn = page.locator("#mapLoadAllBtn")
    unmapped_btn = page.locator("#unmappedLoadMoreBtn")

    expect(load_more_btn).to_be_visible()
    expect(load_more_btn).to_contain_text("Load More (6/10)")
    expect(load_all_btn).to_be_visible()
    expect(unmapped_btn).to_be_visible()
    expect(unmapped_btn).to_contain_text("Load More (6/10)")

    # Intercept pagination requests to return total=10 so controls remain active
    page.route("**/api/media*offset=*", lambda route: route.fulfill(
        status=200,
        content_type="application/json",
        body=json.dumps({"items": [], "total": 10})
    ))

    # Click Map Load More button and verify pagination request is sent
    with page.expect_request(lambda r: "/api/media" in r.url and "offset=6" in r.url):
        load_more_btn.click()

    # Click Unmapped Load More button and verify pagination request is sent
    with page.expect_request(lambda r: "/api/media" in r.url and "offset=" in r.url):
        unmapped_btn.click()


def test_geocode_backend_proxy_integration(server, page: Page):
    """Verify that searching for places uses the backend /api/geocode proxy endpoint."""
    page.goto(server["url"])
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    # Intercept /api/geocode requests to verify parameters and simulate response
    geocode_requests = []

    def handle_geocode(route):
        geocode_requests.append(route.request.url)
        # Mock Nominatim JSON response returned by proxy
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps([{
                "place_id": 12345,
                "lat": "48.8584",
                "lon": "2.2945",
                "name": "Eiffel Tower",
                "display_name": "Eiffel Tower, Paris, France",
                "type": "monument",
                "addresstype": "tourism"
            }])
        )

    page.route("**/api/geocode*", handle_geocode)

    search_input = page.locator("#mapSearchInput")
    search_input.fill("Eiffel Tower")

    # Verify search result appears from geocode proxy
    results = page.locator("#mapSearchResults")
    expect(results).to_be_visible()
    eiffel_result = results.locator(".map-search-item", has_text="Eiffel Tower")
    expect(eiffel_result).to_be_visible()
    expect(eiffel_result.locator(".item-badge")).to_have_text("tourism")

    # Verify that the backend proxy endpoint /api/geocode was indeed called with ?q=Eiffel%20Tower
    assert len(geocode_requests) > 0
    assert "/api/geocode?q=Eiffel" in geocode_requests[0]

    # Clicking the result places the search pin
    eiffel_result.click()
    expect(page.locator(".search-location-pin")).to_be_visible()
    popup = page.locator(".map-popup-card.search-result-popup")
    expect(popup).to_be_visible()
    expect(popup.locator(".map-popup-title")).to_contain_text("Eiffel Tower")


def test_select_unmapped_photo_opens_in_inspector(server, page: Page):
    """Selecting an unmapped photo in the tray opens that photo in the inspector (and expands the panel if collapsed)."""
    page.goto(server["url"])

    # 1. Collapse the inspector to verify selecting an unmapped photo expands it
    inspector = page.locator("#rightInspector")
    page.locator("#closeInspectorBtn").click()
    expect(inspector).to_have_class(re.compile(r"\bcollapsed\b"))

    # 2. Switch to Map View and open unmapped tray
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    page.locator("#mapToggleUnmappedBtn").click()
    expect(page.locator("#unmappedTray")).to_be_visible()

    # 3. Click sunset.bmp unmapped chip
    sunset_chip = page.locator(".unmapped-chip", has_text="sunset.bmp")
    expect(sunset_chip).to_be_visible()
    sunset_chip.click()

    # Verify chip is active
    expect(sunset_chip).to_have_class(re.compile(r"\bactive\b"))

    # Verify inspector opened and displays sunset.bmp
    expect(inspector).not_to_have_class(re.compile(r"\bcollapsed\b"))
    expect(page.locator("#inspectorNoSelection")).to_be_hidden()
    expect(page.locator("#inspectorSelection")).to_be_visible()
    expect(page.locator("#infoFileName")).to_have_text("sunset.bmp")

    # 4. Click another unmapped chip (birthday.bmp)
    birthday_chip = page.locator(".unmapped-chip", has_text="birthday.bmp")
    expect(birthday_chip).to_be_visible()
    birthday_chip.click()

    # Verify birthday.bmp is now selected and displayed in inspector
    expect(birthday_chip).to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#infoFileName")).to_have_text("birthday.bmp")

    # 5. Deselect birthday.bmp by clicking it again
    birthday_chip.click()
    expect(birthday_chip).not_to_have_class(re.compile(r"\bactive\b"))
    expect(page.locator("#inspectorNoSelection")).to_be_visible()


def test_unmapped_photo_hover_tooltip(server, page: Page):
    """Hovering over an unmapped photo chip in the tray displays a clear tooltip with enlarged thumbnail and metadata."""
    page.goto(server["url"])

    # Switch to Map View and open unmapped tray
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    page.locator("#mapToggleUnmappedBtn").click()
    expect(page.locator("#unmappedTray")).to_be_visible()

    tooltip = page.locator("#unmappedPhotoTooltip")
    expect(tooltip).to_be_hidden()

    # Hover over sunset.bmp chip
    sunset_chip = page.locator(".unmapped-chip", has_text="sunset.bmp")
    expect(sunset_chip).to_be_visible()
    sunset_chip.hover()

    # Tooltip should appear
    expect(tooltip).to_be_visible()
    expect(page.locator("#unmappedTooltipTitle")).to_have_text("sunset.bmp")
    expect(page.locator("#unmappedTooltipImg")).to_be_visible()
    expect(page.locator("#unmappedTooltipMeta")).to_be_visible()

    # Move mouse away to map
    page.locator("#leafletMap").hover()
    expect(tooltip).to_be_hidden()

    # Hover over birthday.bmp chip
    birthday_chip = page.locator(".unmapped-chip", has_text="birthday.bmp")
    expect(birthday_chip).to_be_visible()
    birthday_chip.hover()

    expect(tooltip).to_be_visible()
    expect(page.locator("#unmappedTooltipTitle")).to_have_text("birthday.bmp")


def test_map_bubble_place_here_for_unmapped_photo(server, page: Page):
    """When unmapped photos are selected in Map View, clicking an existing photo pin
    displays a 'Place Here' button in the bubble popup. Clicking it assigns the bubble
    photo's GPS coordinates to the selected unmapped photo.
    """
    page.goto(server["url"])

    # Switch to Map View
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()
    expect(page.locator("#mapPhotoCount")).to_have_text("2")

    # Open unmapped tray
    page.locator("#mapToggleUnmappedBtn").click()
    expect(page.locator("#unmappedTray")).to_be_visible()

    # 1. Verify popup bubble does NOT have Place Here button when nothing is selected
    mountain_pin = page.locator(".photo-pin-inner", has=page.locator("img[alt='mountain.bmp']"))
    mountain_pin.click()
    popup = page.locator(".map-popup-card")
    expect(popup).to_be_visible()
    expect(popup.locator(".place-here-btn")).to_be_hidden()

    # 2. Select sunset.bmp in unmapped tray while popup is already open -> Place Here button appears!
    sunset_chip = page.locator(".unmapped-chip", has_text="sunset.bmp")
    sunset_chip.click()
    expect(sunset_chip).to_have_class(re.compile(r"\bactive\b"))

    place_btn = popup.locator(".place-here-btn")
    expect(place_btn).to_be_visible()
    expect(place_btn).to_contain_text("sunset.bmp")

    # 3. Click Place Here button in the bubble
    place_btn.click()

    # Photo count on map should increment from 2 to 3
    expect(page.locator("#mapPhotoCount")).to_have_text("3")

    # In unmapped tray, unmapped chips should decrease from 4 to 3
    expect(page.locator(".unmapped-chip")).to_have_count(3)

    # 4. Multi-select placement in bubble:
    # Select birthday.bmp and portrait.bmp (2 photos)
    birthday_chip = page.locator(".unmapped-chip", has_text="birthday.bmp")
    portrait_chip = page.locator(".unmapped-chip", has_text="portrait.bmp")

    birthday_chip.click()
    portrait_chip.click(modifiers=["Control"])
    expect(page.locator("#unmappedSelectedCount")).to_have_text("2 selected")

    # Click beach.bmp pin on map
    beach_pin = page.locator(".photo-pin-inner", has=page.locator("img[alt='beach.bmp']"))
    beach_pin.dispatch_event("click")

    # Beach popup has 'Place 2 Selected Photos Here'
    beach_popup = page.locator(".map-popup-card", has_text="beach.bmp")
    expect(beach_popup).to_be_visible()
    expect(beach_popup.locator(".map-popup-title")).to_have_text("beach.bmp")
    multi_place_btn = beach_popup.locator(".place-here-btn")
    expect(multi_place_btn).to_be_visible()
    expect(multi_place_btn).to_contain_text("2 Selected")

    # Click place button
    multi_place_btn.click()

    # Map photo count increments to 5
    expect(page.locator("#mapPhotoCount")).to_have_text("5")
    expect(page.locator(".unmapped-chip")).to_have_count(1)

    # 5. Verify in-memory state and database GPS coordinates match the bubble images
    sunset_gps = page.evaluate("() => window.imagineUI.state.mediaItems.find(m => m.file_name === 'sunset.bmp')?.exif")
    assert sunset_gps["has_gps"] is True
    assert abs(sunset_gps["latitude"] - 46.5) < 0.001
    assert abs(sunset_gps["longitude"] - 11.35) < 0.001

    birthday_gps = page.evaluate("() => window.imagineUI.state.mediaItems.find(m => m.file_name === 'birthday.bmp')?.exif")
    portrait_gps = page.evaluate("() => window.imagineUI.state.mediaItems.find(m => m.file_name === 'portrait.bmp')?.exif")
    assert birthday_gps["has_gps"] is True
    assert abs(birthday_gps["latitude"] - 21.30694) < 0.001
    assert abs(birthday_gps["longitude"] - (-157.85833)) < 0.001
    assert portrait_gps["has_gps"] is True
    assert abs(portrait_gps["latitude"] - 21.30694) < 0.001
    assert abs(portrait_gps["longitude"] - (-157.85833)) < 0.001


def test_map_place_search_rapid_typing_strictly_debounced(server, page: Page):
    """Rapid typing in map place search resets the debounce timer and issues only
    one geocoding request for the settled query, preventing rate-limiting backlogs."""
    page.goto(server["url"])
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    geocode_requests = []

    def handle_geocode(route):
        geocode_requests.append(route.request.url)
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps([{
                "place_id": 999,
                "lat": "48.8566",
                "lon": "2.3522",
                "name": "Paris",
                "display_name": "Paris, France",
                "type": "city",
                "addresstype": "city"
            }])
        )

    page.route("**/api/geocode*", handle_geocode)

    search_input = page.locator("#mapSearchInput")

    # Rapid typing simulation: typing multiple characters rapidly with intervals < debounce
    search_input.press_sequentially("Paris", delay=10)

    # Wait for search results
    results = page.locator("#mapSearchResults")
    expect(results).to_be_visible()
    expect(results.locator(".map-search-item", has_text="Paris")).to_be_visible()

    # Verify strictly debounced: ONLY 1 geocode request was sent for "Paris", no backlog of "Par", "Pari", etc.
    assert len(geocode_requests) == 1
    assert "q=Paris" in geocode_requests[0]


def test_map_place_search_enter_and_clear_cancels_debounce(server, page: Page):
    """Pressing Enter cancels the pending debounce timer and executes immediately.
    Clearing the search cancels pending timer and aborts search."""
    page.goto(server["url"])
    page.locator("#viewMapBtn").click()
    expect(page.locator("#mapViewContainer")).to_be_visible()

    geocode_requests = []

    def handle_geocode(route):
        geocode_requests.append(route.request.url)
        route.fulfill(
            status=200,
            content_type="application/json",
            body=json.dumps([{
                "place_id": 888,
                "lat": "40.7128",
                "lon": "-74.0060",
                "name": "New York",
                "display_name": "New York, USA",
                "type": "city",
                "addresstype": "city"
            }])
        )

    page.route("**/api/geocode*", handle_geocode)

    search_input = page.locator("#mapSearchInput")

    # Type and immediately hit Enter
    search_input.fill("New York")
    search_input.press("Enter")

    # Enter automatically selects the top result and navigates to the place pin
    expect(page.locator(".search-location-pin")).to_be_visible()
    expect(page.locator(".search-result-popup")).to_be_visible()

    # Wait 100ms (longer than test debounce 50ms) to ensure NO second/redundant request was fired
    page.wait_for_timeout(100)
    assert len(geocode_requests) == 1

    # Now click Clear button: input cleared, pin removed, and debounce timer cleared
    clear_btn = page.locator("#clearMapSearchBtn")
    expect(clear_btn).to_be_visible()
    clear_btn.click()
    expect(search_input).to_have_value("")
    expect(page.locator(".search-location-pin")).to_be_hidden()
    assert page.evaluate("() => window.imagineUI.state.mapSearchDebounceTimer") is None


def test_map_shown_when_changing_people_places_events(server, page: Page):
    """When Map View is chosen in People, Places, or Events, changing category items must keep Map View shown."""
    page.goto(server["url"])

    category_view = page.locator("#categoryViewContainer")
    map_container = page.locator("#mapViewContainer")
    grid_container = page.locator("#gridScrollContainer")
    back_btn = page.locator("#categoryBackBtn")
    map_btn = page.locator("#viewMapBtn")
    grid_btn = page.locator("#viewGridBtn")

    # 1. Open People tab and click Alice
    page.locator('.tab-btn[data-tab="people"]').click()
    expect(category_view).to_be_visible()
    alice_card = page.locator('.category-card-item', has_text="Alice")
    alice_card.click()
    expect(category_view).to_be_hidden()

    # Choose Map View
    map_btn.click()
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))

    # Change Person: Click Back to People, then select Bob
    back_btn.click()
    expect(category_view).to_be_visible()
    expect(map_container).to_be_hidden()

    bob_card = page.locator('.category-card-item', has_text="Bob")
    bob_card.click()
    expect(category_view).to_be_hidden()
    # Map must be visible because map mode was chosen
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))

    # 2. Change to Places tab and select Alps
    page.locator('.tab-btn[data-tab="places"]').click()
    expect(category_view).to_be_visible()
    expect(map_container).to_be_hidden()

    alps_card = page.locator('.category-card-item', has_text="Alps")
    alps_card.click()
    expect(category_view).to_be_hidden()
    # Map must be visible for Alps
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))
    # Alps has 1 photo with GPS coordinates
    expect(page.locator("#mapPhotoCount")).to_have_text("1")

    # Change Place: Click Back to Places, then select Beach
    back_btn.click()
    expect(category_view).to_be_visible()
    expect(map_container).to_be_hidden()

    beach_card = page.locator('.category-card-item', has_text="Beach")
    beach_card.click()
    expect(category_view).to_be_hidden()
    # Map must be visible for Beach
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))

    # 3. Change to Events tab and select Birthday 2026
    page.locator('.tab-btn[data-tab="events"]').click()
    expect(category_view).to_be_visible()
    expect(map_container).to_be_hidden()

    bday_card = page.locator('.category-card-item', has_text="Birthday 2026")
    bday_card.click()
    expect(category_view).to_be_hidden()
    # Map must be visible for Birthday 2026
    expect(map_container).to_be_visible()
    expect(grid_container).to_be_hidden()
    expect(map_btn).to_have_class(re.compile(r"\bactive\b"))






