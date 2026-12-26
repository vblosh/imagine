# Imagine User Guide & Manual

Welcome to **Imagine**, a high-performance photo catalog and organizer inspired by **Adobe Photoshop Elements Organizer**.

Imagine combines a high-speed C++20 core engine with an interactive Command-Line Interface (CLI) and an embedded, responsive Web UI that runs locally on any browser without native GUI dependencies.

---

## Table of Contents
1. [System Requirements & Installation](#1-system-requirements--installation)
2. [Quick Start Tutorial](#2-quick-start-tutorial)
3. [Importing Media](#3-importing-media)
4. [Browsing & Navigation (including Language / i18n)](#4-browsing--navigation)
5. [Organizing & Tagging](#5-organizing--tagging)
6. [Fullscreen Loupe Viewer](#6-fullscreen-loupe-viewer)
7. [Photo Editor & Quick Edit](#7-photo-editor--quick-edit)
8. [Inspector & EXIF Metadata](#8-inspector--exif-metadata)
9. [Map View & Geotagging](#9-map-view--geotagging)
10. [CLI Reference](#10-cli-reference)
11. [REST API Reference](#11-rest-api-reference)
12. [Under the Hood: Database & Cache](#12-under-the-hood-database--cache)
13. [Troubleshooting & FAQ](#13-troubleshooting--faq)
14. [Face Detection & Recognition](#14-face-detection--recognition)
15. [Semantic AI Search (Natural Language & Visual Similarity)](#15-semantic-ai-search-natural-language--visual-similarity)
16. [Smart Tags (Local Auto-Labeling)](#16-smart-tags-local-auto-labeling)

---

## 1. System Requirements & Installation

### Prerequisites
- **Operating System**: Linux (Ubuntu 22.04+, Debian, Fedora, Arch) or Windows Subsystem for Linux (WSL2).
- **Compiler**: GCC 11+ or Clang 14+ with C++20 support.
- **Build Tools**: CMake 3.20+ and Ninja (or Make).
- **Libraries**: OpenSSL development headers (`libssl-dev`) and pthreads (standard on Linux).

> [!NOTE]
> All other libraries (`sqlite3`, `stb`, `easyexif`, `cpp-httplib`, `nlohmann_json`, `googletest`) are fetched and built automatically via CMake `FetchContent`. No root permissions or external package installations are needed.

### Building from Source

1. Clone or navigate to the project directory:
   ```bash
   cd ~/projects/imagine
   ```

2. Configure and build with CMake:
   ```bash
   cmake -B build -DCMAKE_BUILD_TYPE=Release
   cmake --build build -j$(nproc)
   ```

3. (Optional) Run the automated test suite:
   ```bash
   ctest --test-dir build --output-on-failure
   ```
   This runs both the C++ unit test suite (`imagine_unit_tests`) and the Playwright End-to-End UI test suite (`imagine_ui_tests`).
   
   To run UI tests directly:
   ```bash
   ./tests/ui/run_ui_tests.sh
   # Or with headed browser:
   ./tests/ui/run_ui_tests.sh --headed
   ```

---

## 2. Quick Start Tutorial

Get your photo, video, and audio collection organized in three simple steps:

### Step 1: Import Media
Import your existing folders of photos, videos, and audio into an Imagine catalog:
```bash
./build/imagine import /path/to/my/photos --catalog my_catalog.db
```

### Step 2: Launch the Web Organizer
Start the local server:
```bash
./build/imagine serve --catalog my_catalog.db --port 8080
```

### Step 3: Open the Browser
Open [http://localhost:8080](http://localhost:8080) in Chrome, Firefox, Safari, or Edge. You will be greeted with the Photoshop Elements Organizer dark-room workspace!

### Browser API Authentication
If the server was started with `IMAGINE_API_TOKEN`, open **Settings** (the gear button in the top bar) and enter the same token under **API token**. Click **Save** to store it in this browser. The token is sent as a Bearer token with API requests that modify the catalog. **Clear** removes it from browser storage. The setting does not change the server environment, and browser storage is not encrypted.

---

## 3. Importing Media

Imagine includes an asynchronous, multi-threaded importer capable of scanning thousands of media files per second.

### Supported File Formats
File extensions are matched case-insensitively.

**Photos**
- JPEG (`.jpg`, `.jpeg`)
- PNG (`.png`)
- BMP (`.bmp`)

Convert WebP or TIFF images to a supported format before importing them.

**Videos**
- MPEG-4 (`.mp4`, `.m4v`)
- QuickTime (`.mov`)
- WebM (`.webm`)
- Matroska (`.mkv`)
- AVI (`.avi`)
- AVCHD / MPEG transport stream (`.mts`, `.m2ts`, `.m2t`)
- MPEG video (`.mpg`, `.mpeg`)
- Windows Media Video (`.wmv`)
- Flash Video (`.flv`)
- 3GPP (`.3gp`)

**Audio**
- MP3 (`.mp3`)
- WAV (`.wav`)
- FLAC (`.flac`)
- Ogg Vorbis (`.ogg`)
- MPEG-4 audio (`.m4a`)
- AAC (`.aac`)
- Windows Media Audio (`.wma`)

Videos and audio appear alongside photos in the catalog and can be filtered from the **Videos** and **Audio** navigation entries. Imagine extracts video-frame thumbnails when FFmpeg is available, uses embedded cover art when present, and otherwise generates a placeholder thumbnail. Playback uses the browser’s built-in media support.

### Importing via the Web UI
1. Click the blue **"Import Folder"** button in the top navigation bar.
2. Enter the absolute directory path on your computer (e.g., `/home/username/Pictures`).
3. Ensure **"Scan Subdirectories Recursively"** is checked if you have nested folders.
4. Click **"Start Import"**.
5. Watch the live progress bar: Imagine will report scanned files, processed items, skipped duplicates, and current file in real-time.

```
+-------------------------------------------------------------+
| Import Media to Catalog                                 [X] |
|-------------------------------------------------------------|
| Directory Path on Server:                                   |
| [/home/slava/Pictures/Vacation2026                        ] |
|                                                             |
| [X] Scan Subdirectories Recursively                         |
|                                                             |
| [========================>               ] 68%              |
| Processed: 340 / 500 | Imported: 320 | Skipped: 20          |
| Current: IMG_20260903_142311.jpg                           |
|-------------------------------------------------------------|
|                             [ Cancel ]  [ Start Import ]    |
+-------------------------------------------------------------+
```

### Importing via CLI
Use the `imagine import` command:
```bash
./build/imagine import ~/Pictures/2026 \
    --catalog my_catalog.db \
    --thumbs ~/.cache/imagine/thumbs \
    --threads 8
```

### Deduplication & Change Detection
- **Fast Rescan**: If you run import on a folder that has already been indexed, Imagine inspects file modification times (`mtime`) and skips unchanged media files.
- **SHA-256 Hashing**: Each imported media file receives a cryptographic content hash. If you move a file to a new folder or import duplicates, Imagine recognizes the content hash and prevents duplicate thumbnail generation.

---

## 4. Browsing & Navigation

### Views (Top Tabs)
- **Media**: The master view displaying all photos in your catalog, ordered chronologically.
- **People**: Shows photos tagged under the *People* category.
- **Places**: Shows photos tagged with geographic locations or containing GPS metadata.
- **Events**: Shows photos organized into specific events (e.g., *Birthdays*, *Conferences*, *Holidays*).
- **Albums**: Displays all user-created photo albums as visual collection cards. Click any album to view and manage its photos.

### Thumbnail Zoom Slider
In the top right bar, slide the thumbnail zoom controller:
- **Left (120px)**: Compact contact sheet view displaying dozens of photos per screen.
- **Right (360px)**: Large preview cards showing rich detail, star ratings, flags, and titles.

### The Left Navigation Sidebar
- **Navigation & Quick Filters**:
  - **All Media**: Resets all active filters and displays the entire catalog.
  - **Last Imported**: Shows media newly added by the latest completed folder import. Imagine maintains this collection through the visible **Last Imported** keyword tag; empty rescans, cancelled imports, changed existing files, and Quick Edit copies do not replace it. Manual tag edits immediately affect the filter and the next qualifying import replaces its assignments.
  - **Media Types**: Choose between **Photos**, **Videos**, and **Audio** (each includes live count badges).
  - **Status & Rating Flags**:
    - **Picks**: Displays only media marked with the green Pick flag (includes live item count).
    - **Rejects**: Displays media marked with the red Reject flag (includes live item count, ideal for cleaning up bad shots).
    - **Not Rejects**: Displays all items except rejected ones (`flag != -1`, includes live item count) — ideal for browsing working sets without deleted/rejected items.
    - **Unrated**: Displays media items that have not yet received a star rating (0 stars) (includes live item count badge).
- **Combining Filters (`AND` Logic)**:
  - Navigation filters can be combined cumulatively across multiple dimensions simultaneously:
    - **Media Type** (e.g., Photos) `AND`
    - **Status / Flag** (e.g., Picks or Unrated) `AND`
    - **Last Imported** `AND`
    - **Album** (e.g., *Best of 2026*) `AND`
    - **Keyword Tag** (e.g., *Vacation*)
  - The filter banner displays a breadcrumb summary of all active criteria (e.g., `Photos • Picks • Album: Best of 2026 • Tag: Vacation`).
  - **Independent Toggling**: Clicking an already active filter toggles it off without clearing the rest of your active criteria. Click **"All Media"** or the **"Clear Filter"** button to reset all filters at once.
- **Sidebar Search**: Use **Search Albums, Tags, Folders** below Navigation and press `Enter` to show only matching sidebar items. Matching is case-insensitive and includes complete folder paths. Matching sections expand automatically; click `×` (or press `Enter` with an empty field) to show everything again and restore the previous expanded/collapsed state. This search only narrows the sidebar—it does not filter media until you select an album, tag, or folder.
- **Albums**: Custom user collections. Click any album to filter media by collection.
- **Keyword Tags**: Categorized tree of tags (People, Places, Events, Keywords). Click any tag to filter.
- **Folders Tree**: Physical directory tree showing the file system layout of your imported photos and media.

### Bottom Timeline Scrubber
At the bottom of the screen is a compact year and month scrub bar:
- Tightly spaced vertical bars represent the concentration of photos taken in each populated month. Hover a bar to see its month, year, and photo count; the visible labels show each year once.
- Click a month bar to filter to that month. Shift-click another month to filter the inclusive interval between the two months.
- Use the year selector before **"Reset"** to filter January through December of a specific year, or choose **"All years"** to clear the timeline filter.
- Click **"Reset"** to clear the selected month or interval without changing other active filters.
- In **Places** or **Events**, choose a year or month to see cards with at least one tagged item taken during that period. The date filter stays active as you open a card and return to the list.

### Language & Internationalization (i18n)
Imagine features native multi-language internationalization supporting 5 languages:
- **English** (`en`) — Default
- **Español / Spanish** (`es`)
- **Deutsch / German** (`de`)
- **Русский / Russian** (`ru`)
- **中文 / Chinese (Simplified)** (`zh`)

#### Switching Languages
- **Dropdown Selector**: Click the language selector dropdown (`#langSelect`) in the top navigation bar (accompanied by a globe icon) to choose any language. All UI elements, labels, empty states, and inspector fields update immediately in real-time without reloading the page.
- **Preference Persistence**: Your language selection is automatically stored in browser `localStorage` (`imagine_language`) and restored across restarts.
- **Direct URL Parameter**: Launch the interface in any specific language using the `?lang=<code>` URL query parameter (for example, `http://localhost:8080/?lang=es` or `http://localhost:8080/?lang=zh`).

#### Localization Scope
Full interface localization covers:
- **Navigation & Search**: Top view tabs, search input placeholder, import button, language picker.
- **Sidebar & Filters**: Media types (Photos, Videos, Audio), status flags (Picks, Rejects, Not Rejects, Unrated), album & tag categories.
- **Photo Grid & Inspector**: Date groups, media count badges, EXIF technical parameters, inline edit prompts, and action buttons.
- **Timeline Scrubber**: Localized short month names across all scripts and alphabets (Latin, Cyrillic, Hanzi).
- **Modals & Dialogs**: Tag assignment dialog, album creation, delete confirmation modals, and system notifications/toasts.
- **Map View**: Map action toolbar, geotagging banner, and unmapped tray.

---

## 5. Organizing & Tagging

### Star Ratings (0 to 5 Stars)
Rate photos to distinguish your best shots:
- **On Photo Cards**: Hover or click directly on the 5 stars on any photo card.
- **In Inspector**: Click the star rating widget in the right-hand panel.
- **In Loupe View**: Press keys `0`, `1`, `2`, `3`, `4`, or `5` on your keyboard.

### Pick and Reject Flags
Adopt the professional Lightroom/Elements culling workflow:
- **Pick (`P`)**: Flag your best selects with a green checkmark.
- **Reject (`Del` or `X`)**: Mark photos for deletion or exclusion.
- **Unflag (`U`)**: Clear flag status back to neutral.

### Tagging Photos
1. Select a photo in the grid.
2. In the right **Inspector** panel, locate the **Tags** section.
3. Type a tag name into the *"Add tag..."* input box (or select from suggested tags).
4. Select the tag category from the dropdown (`Keyword`, `Places`, `People`, or `Events`). Existing tags automatically auto-select their registered category.
5. Press **Enter** or click **"Add"**.
6. To detach a tag from an individual photo, click the `×` button on any tag pill badge in the Inspector.
7. To delete a tag entirely from the catalog and all photos, click the `×` button next to the tag in the left sidebar under **Keyword Tags**.

### Auto Event Suggestions

Select photos and click **Auto Event** in the batch action bar, or use the Auto Event action in the Inspector for a single photo. Review the suggested groups, edit their names, and uncheck any groups or individual photos you want to exclude. Click **Apply** to attach event tags; cancelling the preview makes no changes.

Suggestions run locally using catalog metadata. Photos are ordered by capture time and separated when the gap exceeds four hours, the group spans more than twelve hours, or the next located photo is more than 25 km from the preceding located photo. Missing GPS and midnight alone do not split an outing. Dates follow the application's UTC convention and may reflect filesystem timestamps when no capture date was available during import.

Names favor an event tag shared by the entire group, then a caption shared by a majority, a shared place tag, or a descriptive folder name. Otherwise, the suggestion uses **Photos** and the date. Common people, places, and keywords provide context in the preview. Videos, audio, missing catalog items, and photos without a valid date are reported as skipped.

Applying suggestions preserves existing tags and reuses an existing event with the same name. If some assignments fail, the dialog retains the failed items for retry. Suggestions do not analyze image contents or contact external services.

### Creating Categories & Hierarchies
Click the `+` button next to **Keyword Tags** in the left sidebar to create a tag with a designated category:
- `People`: Friends, family members, models.
- `Places`: Cities, countries, landmarks, venues.
- `Events`: Weddings, vacations, parties, sports events.
- `Keywords`: Subjects, themes, colors, techniques (e.g., *Portrait*, *Landscape*, *Night*).

### Albums & Collections
1. Click the `+` button next to **Albums** in the left sidebar.
2. Give the album a name (e.g., *"Best of 2026"*) and optional description.
3. Select one or more photos in the grid and click **"Add to Album"** to populate it.
4. Click an album in the sidebar to filter the grid to that album's photos.
5. Album views use **"Album order"** by default, displaying all album photos in one grid without month and year headings. Drag a photo onto another photo to change and save its position in the album. You can choose another sort while viewing the album; **"Album order"** appears only in album views.
6. To remove photos from the active album, select one or more album photos and click **"Remove from Album"** in the Inspector or, for multiple selected photos, in the Batch Action Bar. This removes the album association without deleting the photos from your catalog.
7. To add an active-album photo to another album, click **"Add to Album"** in the Inspector and choose the destination album.
8. To choose the album's cover, select one photo from the active album. In the Inspector's **Albums** section, click **"Set as cover"**. The button is available only when an album is active and exactly one album photo is selected.
9. To delete an album, hover over its name in the sidebar and click the `×` delete button. Deleting an album does not delete the photos from your catalog.

### Batch Operations
To organize multiple photos simultaneously:
1. Select multiple photos using:
   - `Ctrl` / `Cmd` + Click: Toggle individual photo selection.
   - `Shift` + Click: Select a contiguous range of photos.
2. The **Batch Action Bar** will slide down above the grid:
   - **Rate**: Click any star to apply ratings to all selected photos.
   - **Pick / Reject**: Flag all selected photos with a single click.
   - **Delete**: Remove selected photos from catalog (and optionally disk).
   - **Add Tag**: Attach a tag to all selected photos at once.
   - **Remove Tag**: Choose a category and one of the tags present on the selected photos, then detach it from every selected photo where it exists.
   - **Auto Event**: Review suggested event groups and names for the selected photos before applying event tags.
   - **Album**: Add selected photos to an album. When viewing an active album, this becomes **Remove from Album** and removes the selected photos from that album only.
   - **Date**: Open Change Date dialog to shift timestamps by hours, adjust time zones, or set a specified date & time.
   - **Move**: Open Move Media dialog to prompt for a destination folder inside the photos directory, physically move files on disk, and update catalog database records. Moving outside the photos directory is strictly prohibited.
   - **Deselect**: Clear current selection.

---

## 6. Fullscreen Loupe Viewer

Double-click any photo card or click the expand icon in the Inspector to enter **Fullscreen Loupe Mode**.

```
+-------------------------------------------------------------------------+
| [<]                             [ IMAGE ]                           [>] |
|                                                                         |
|-------------------------------------------------------------------------|
| /photos/vacation/DSC_0042.JPG (14/85) [Edit] [***..] [✔][✖] [-][100%][+][X]|
+-------------------------------------------------------------------------+
```

- **File Path Display**: The bottom status bar displays the complete file path of the media item (matching the Inspector panel) with a full path tooltip on hover, providing instant filesystem context.
- **Launch Photo Editor**: Click the **Edit** button (pencil icon) in the bottom control bar or press <kbd>E</kbd> to open the built-in non-destructive editing suite.

### Zoom & Pan
- **Zoom In / Out**: Click the `+` / `−` buttons or use the zoom slider in the loupe toolbar.
- **Mouse Wheel**: Scroll up/down over the photo to zoom smoothly in and out centered at your cursor.
- **Double Click**: Double-click anywhere on the image to zoom in to 200% centered at that point; double-click again to reset to Fit (100%).
- **Pan / Drag**: When zoomed in, click and drag the image to pan around and inspect fine details.
- **Reset Zoom**: Click the zoom percentage button (e.g., `100%`) or press `Z` / `Ctrl+0` / `Cmd+0`.
- **Automatic Reset**: Zoom and pan automatically reset to Fit when navigating to another photo or closing the viewer.

### Keyboard Shortcuts
| Key | Action |
|---|---|
| `Left Arrow` / `Page Up` | Previous photo |
| `Right Arrow` / `Page Down` | Next photo |
| `+` or `=` | Zoom in |
| `-` or `_` | Zoom out |
| `Z` | Toggle zoom between Fit (100%) and 200% |
| `Ctrl+0` / `Cmd+0` | Reset zoom to Fit (100%) |
| `E` | Open Photo Editor (Google Photos-style Quick Edit) |
| `1` – `5` | Assign 1 to 5 star rating |
| `0` | Clear rating (0 stars) |
| `P` | Mark as Pick |
| `X` | Mark as Reject |
| `U` | Clear flag (Unflag) |
| `Delete` / `Backspace` | Delete photo from catalog (with confirmation prompt) |
| `Esc` | Close Loupe viewer |

---

## 7. Photo Editor & Quick Edit

Imagine includes a comprehensive, browser-native photo editing suite inspired by **Google Photos**, providing non-destructive adjustments, smart AI-like corrections, perspective transformations, and professional color grading without leaving your browser.

### Opening the Editor
- In the **Fullscreen Loupe Viewer**, click the **Edit** button in the toolbar or press <kbd>E</kbd>.
- You can also double-click a photo from the grid or inspector preview to open it directly into Loupe mode, then press <kbd>E</kbd>.

```
+---------------------------------------------------------------------------------------------------+
|  [ Cancel ]                                                                       [ Save Copy ]   |
|                                                                                                   |
|                                      [ PREVIEW CANVAS ]                                           |
|                                                                                                   |
|---------------------------------------------------------------------------------------------------|
| [Undo][Redo] | [Rotate][Flip H][Flip V] | [Horiz.] | [Smart Fix (100%)] [Warm][Cool][B&W] | [Compare] |
|  [Apply] [Cancel] (visible while a mode is active)                                          |
|  Modes (one active at a time): [Crop] [Horizon] [Smart Fix] | Tabs: [Suggestions] [Adjust] [Filters] |
+---------------------------------------------------------------------------------------------------+
```

### Edit Modes, Apply & Cancel
- The editor has six mutually exclusive modes: **Crop**, **Horizon**, **Smart Fix**, **Suggestions**, **Adjust**, **Filters**.
  Click a mode button to activate it; only its options are shown.
- Clicking the active mode button again (deselecting it), switching to another mode, saving, or closing the editor
  **applies** the mode. The global **Apply** button (<kbd>Enter</kbd>) applies it explicitly, **Cancel** (<kbd>Esc</kbd>) reverts every change made inside the mode.
- Undo history records a **single step per applied mode**, never one step per slider move — including **Reset**, which restores your previous edits.

### 1. Suggestions & Smart Fix
Designed for rapid, one-tap enhancements:
- **Smart Fix (<kbd>S</kbd>)**: Opens the Smart Fix mode; enable it with the checkbox, then tune intensity. Analyzes the image's dynamic range and 256-bin RGB histograms.
  - Automatically stretches contrast using 0.5% percentile shadow/highlight clipping.
  - Applies adaptive gamma compensation ($\gamma \approx 0.72–1.0$) to lift underexposed shadows without blowing out highlights.
  - Balances channel means to eliminate unnatural indoor tungsten or cold shadow color casts.
  - Adds selective vibrance boosts to muted colors while protecting already-saturated skin tones.
- **Smart Fix Intensity Slider**: Controls the blend amount from 10% to 100% (default 100%).
- **Quick Style Looks**:
  - **Warm**: Sets warmth to `+30` and saturation to `+10` for an instant golden-hour aesthetic.
  - **Cool**: Sets warmth to `-25`, tint to `-5`, and vibrance to `+15` for a crisp, fresh, cinematic look.
  - **B&W Drama**: Instantly applies the high-contrast *Onyx* monochrome filter preset with deep blacks and punchy whites.

### 2. Crop, Rotate & Horizon Correction
- **Crop mode**: Click **Crop** (<kbd>C</kbd>) to activate it. Drag the crop box, pick an aspect ratio, straighten or flip.
  Deselecting Crop, switching modes, or pressing the global **Apply** bakes the crop; **Cancel** reverts it.
- **Aspect Ratio Selector**:
  - `Original`: Constrains crop box to original image proportions.
  - `Free`: Unconstrained freeform rectangular crop.
  - `1:1 (Square)`: Ideal for square avatars and social feeds.
  - `4:3`, `16:9`, `3:2`: Standard photography and widescreen aspect ratios.
- **Interactive Crop Box**: Drag the corners or edges of the 8-handle crop box with real-time darkened scrim overlays and a pixel dimensions badge.
- **Rotation & Flipping**:
  - **Rotate 90° (<kbd>R</kbd>)**: Rotates the image 90 degrees clockwise.
  - **Flip Horizontal (<kbd>H</kbd>)**: Mirrors the image horizontally.
  - **Flip Vertical (<kbd>V</kbd>)**: Flips the image vertically.
- **Straighten Angle Slider**: Rotates between `-45°` and `+45°` with automatic inner-bounding-box scaling so no blank corners appear.
- **Horizon Correction Tool**:
  - Click the **Horizon** tool button (level icon) to open dedicated angle controls.
  - **Angle Slider**: Fine-tune horizon angle from `-45°` to `+45°`.
  - **Auto Level**: Automatically scans horizontal edge gradient energy across angles from -15° to +15° in 0.5° increments and levels tilted horizons with a single click.
  - **0° Reset**: Quickly resets the straighten and horizon angle to zero.
  - **Alignment Grid**: Displays an interactive 3×3 rule-of-thirds grid while adjusting angles or crop.

### 3. Tonal & Color Adjustments
Granular controls organized into intuitive categories under the **Adjust** tab:

| Category | Control | Range | Description |
|---|---|---|---|
| **Light** | Brightness | -100 to 100 | Shifts overall exposure levels. |
| | Contrast | -100 to 100 | S-curve contrast scaling around midtone gray. |
| | Highlights | -100 to 100 | Selectively compresses or lifts high-luminance pixels. |
| | Shadows | -100 to 100 | Recovers shadow details or deepens dark tones. |
| | Whites | -100 to 100 | Adjusts extreme white point headroom. |
| | Blacks | -100 to 100 | Deepens or lifts true black clipping point. |
| **Color** | Saturation | -100 to 100 | Uniform color intensity scaling. |
| | Warmth | -100 to 100 | Shifts color temperature (blue ↔ amber). |
| | Tint | -100 to 100 | Green ↔ magenta color balance shift. |
| | Vibrance | -100 to 100 | Intelligent saturation targeting muted tones while preserving skin. |
| **Detail** | Sharpness | -100 to 100 | Positive values sharpen fine details via Laplacian convolution; negative values apply smooth, natural softening blur. |
| **Effects** | Vignette | -100 to 100 | Positive values add classic darkened radial lens falloff; negative values apply a white, high-key radial glow. |

#### Quick Slider Reset
- **Press <kbd>0</kbd>**: Pressing `0` on your keyboard while focusing any adjustment slider instantly resets its value to 0.
- **Click Value Badge**: Click directly on the numeric pill badge (e.g., `+25`) next to any slider to reset it to 0.
- **Reset Adjustments**: Click the reset button in the adjustment panel to restore all sliders to neutral defaults simultaneously.

### 4. Filter Presets
Imagine includes 12 Google Photos-inspired stylized color presets under the **Filters** tab:
- **Vivid**: High contrast and punchy color saturation.
- **West**: Warm, nostalgic tones with rich amber undertones.
- **Palma**: Slightly brightened, balanced Mediterranean vacation tones.
- **Metro**: Desaturated urban aesthetic with cool shadows.
- **Eiffel**: Soft, warm highlights with lifted shadow detail.
- **Modena**: Moody, high-contrast warmth with deep blacks.
- **Reel**: Vintage film stock simulation with subtle vignette.
- **Bazaar**: Rich, saturated exotic warmth.
- **Alpaca**: Muted contrast, soft highlights, and gentle warmth.
- **Vista**: Vivid landscape enhancement with deep blues and punchy contrast.
- **Onyx**: Dramatic, high-contrast black-and-white.
- **Blush**: Soft portrait warmth with delicate magenta/rose tinting.

Each filter includes an **Intensity Slider** (0% to 100%) allowing you to blend the preset seamlessly with the underlying photo.

### 5. Compare & History
- **Hold to Compare**: Press & hold the **Compare** button, press and hold directly on the preview canvas, or hold down the <kbd>\</kbd> key to instantly view the unedited original photo. Release to return to your edits.
- **Undo & Redo**: A 100-step history snapshot stack allows undoing and redoing any edit step — including **Reset**, which restores your previous edits — via toolbar buttons or shortcuts (<kbd>Ctrl+Z</kbd> / <kbd>Cmd+Z</kbd> and <kbd>Ctrl+Y</kbd> / <kbd>Ctrl+Shift+Z</kbd>).
- **Discard Unsaved Changes Modal**: If you attempt to close the editor (<kbd>Esc</kbd> or Cancel) after making changes, Imagine displays a styled confirmation dialog prompting to either **Keep Editing** or **Discard Changes**.

### 6. Non-Destructive Export ("Save Copy")
- Clicking **Save Copy** exports the edited image at **full source camera resolution** with all crops, perspective rotations, adjustments, and filters accurately composited.
- The edited copy is saved next to the original with the `_edited` suffix. PNG exports preserve transparency. JPEG exports use the `.jpg` extension.
- JPEG and PNG exports retain the source EXIF, including camera, capture time and GPS when present. The editor updates orientation and dimensions for the new pixels.
- Imagine adds the edited copy to the catalog and carries over the source rating, flag and tags.
- **The original source photo is never modified or overwritten.**

### Editor Keyboard Shortcuts
| Key | Action |
|---|---|
| <kbd>E</kbd> | Open Photo Editor from Loupe view |
| <kbd>S</kbd> | Toggle Auto Smart Fix on/off |
| <kbd>C</kbd> | Toggle Crop tool |
| <kbd>R</kbd> | Rotate 90° clockwise |
| <kbd>H</kbd> | Toggle Horizon correction tool (or Flip Horizontal in transform sub-menu) |
| <kbd>V</kbd> | Flip Vertical |
| <kbd>\</kbd> (Hold) | Compare with unedited original |
| <kbd>Ctrl+Z</kbd> / <kbd>Cmd+Z</kbd> | Undo last edit step |
| <kbd>Ctrl+Y</kbd> / <kbd>Cmd+Y</kbd> | Redo edit step |
| <kbd>0</kbd> | Reset focused adjustment slider to 0 |
| <kbd>Esc</kbd> | Cancel / close editor (shows Discard dialog if dirty) |

---

## 8. Inspector & EXIF Metadata

The right-hand **Inspector Panel** provides an exhaustive breakdown of the technical and camera properties for the active photo.

### Information Displayed & Editable Metadata
- **File Properties**:
  - **File Name**: Click the filename or the edit button (✏️) to rename the file. This renames the physical file on disk (if present) and updates the catalog database and UI in real time.
  - **Type**: Media type (Photo, Video, Audio).
  - **Image Dimensions**: Width × Height in pixels.
  - **File Size**: Formatted in KB or MB.
  - **Date & Time Taken**: Click the date taken or the edit button (✏️) to modify the date and time via the inline date picker.
  - **Caption**: Click the caption or the edit button (✏️) to add or modify descriptive text notes for the photo.
  - **Path**: Full filesystem path (automatically updated when renaming or moving). Includes an inline Move button (📁) to move the photo to another folder inside the photos directory.
- **Actions**:
  - **Move...**: Move the active photo to another subfolder inside the photos directory with validation preventing navigation outside the library root.
  - **Delete from Catalog**: Remove the active photo from catalog records (and optionally delete from disk).
- **Camera & Exposure (EXIF)**:
  - Camera Make & Model (e.g., *Sony ILCE-7M4*, *Canon EOS R5*)
  - Lens Model (e.g., *FE 24-70mm F2.8 GM II*)
  - Shutter Speed / Exposure Time (e.g., *1/500 sec*)
  - Aperture Value (e.g., *f/2.8*)
  - ISO Sensitivity (e.g., *ISO 100*)
  - Focal Length (e.g., *50 mm*)
  - GPS Coordinates: Formatted Latitude and Longitude with a direct clickable link to **OpenStreetMap**.

### Resizable Panels
- **Vertical Panel Resizing**: Both the **File Information** and **Camera & Exposure (EXIF)** panels feature draggable splitter handles at their base. Drag up or down to adjust panel height to your preferred size; scrollbars seamlessly engage when space is restricted. Double-click any resize handle (or press `Enter`/`Escape` when focused) to reset to default height.
- **Horizontal Inspector Resizing**: Drag the left border edge of the Inspector panel to dynamically widen or narrow the entire inspector (between 240px and 800px). Double-click the left resizer edge to restore the default width (300px).
- **Layout Persistence**: Your customized panel heights and inspector width are automatically preserved in browser `localStorage` across page reloads and sessions.

---

## 9. Map View & Geotagging

Imagine features an embedded, interactive world map powered by **Leaflet** and **OpenStreetMap**, allowing you to explore your catalog geographically, inspect photo pins, and assign or edit GPS coordinates.

### Overview & Navigation

| Action | Shortcut / Control | Description |
|---|---|---|
| **Switch to Map View** | Press `M` or click **Map** | Switches from Grid View to the interactive Map View via the view switcher. |
| **Switch to Grid View** | Press `G` or click **Grid** | Returns to the standard chronological photo grid view. |
| **Fit All Photos** | Click **Fit All** | Smoothly pans and zooms the map to fit all geotagged photos in your catalog into view. |
| **Toggle Unmapped Tray** | Click **Unmapped (N)** | Toggles the bottom tray showing photos that do not yet have GPS coordinates. |
| **Exit Placement / Deselect** | Press `Esc` or click **Deselect** | Clears active unmapped selection and exits geotagging placement mode. |

### Core Features

#### Custom Photo Pins & Spatial Clustering
- **Thumbnail Pins**: Photos with valid GPS coordinates are rendered as custom map pins featuring visual thumbnail previews.
- **Dynamic Clustering**: Photos within a 50-pixel screen radius automatically combine into clustered pins displaying a count badge.
- **Zoom Decomposition**: Zooming into any area smoothly separates clusters into individual photo pins; zooming out recombines them into clusters.
- **Interactive Popup Cards**: Clicking any pin opens a rich card with:
  - Photo thumbnail, filename, date/time taken, and formatted GPS coordinates.
  - **Cluster Navigation**: When multiple photos share a pin, use `<` and `>` arrow buttons (`X of Y`) to browse photos without zooming.
  - **Quick Ratings & Flags**: Assign 1–5 star ratings or toggle Pick (`✔`) and Reject (`✖`) flags directly inside the map popup.
  - **Loupe Mode**: Click the thumbnail preview to launch into the fullscreen Loupe viewer.

#### Geotagging & The Unmapped Photos Tray
The **Unmapped Tray** slides up from the bottom of the map, displaying thumbnails of all photos lacking GPS data:
1. **Single Photo Placement**:
   - Click an unmapped photo chip in the tray to activate placement mode.
   - Click anywhere on the Leaflet map canvas to assign those coordinates to the photo.
2. **Batch Placement Mode**:
   - Multi-select multiple photos using `Ctrl` / `Cmd` + Click, select ranges with `Shift` + Click, or click **Select All**.
   - Click on the map to assign the exact GPS coordinates to all selected photos simultaneously.
3. **Hover Tooltip Preview**:
   - Hover over any photo chip in the unmapped tray to view an enlarged preview thumbnail alongside pixel dimensions, file size, and timestamp.
4. **Inspector Synchronization**:
   - Selecting a photo chip in the unmapped tray automatically opens and displays that photo in the right-hand Inspector panel.

#### Location & Coordinate Search
The search overlay in the top-left corner of the map provides versatile search capabilities:
- **Direct GPS Coordinates**: Type latitude and longitude (e.g., `48.8584, 2.2945` or `-33.8688 151.2093`) to fly directly to that location and drop a search marker.
- **Catalog Photo Search**: Search by photo filename (e.g., `mountain`) to jump directly to already-geotagged catalog photos.
- **OpenStreetMap Nominatim Geocoding**: Search for cities, addresses, or landmarks (e.g., `Eiffel Tower`, `Tokyo`). Queries are routed through the backend proxy (`/api/geocode`) with 24-hour in-memory caching and rate-limiting.
- **"Place Photo Here" Button**: With photos selected in the unmapped tray, search for a place and click **Place Photo Here** inside the result popup to geotag them to the search result.

#### Inspector Integration & Mini-Map
When selecting a photo with GPS metadata:
- **Inspector Mini-Map**: An embedded mini-map appears under the **Location** section of the Inspector panel, centered on the photo's coordinates.
- **Show on Map**: Click **Show on Map** to switch to Map View, center the map on the photo, and open its popup card.
- **Clear GPS**: Click **Clear** to remove GPS coordinates from the catalog database.
- **Place on Map**: For photos without GPS, click **Place on Map** in the Inspector to jump directly to Map View in placement mode.

---

## 10. CLI Reference

Imagine provides a unified command-line tool (`imagine`) for headless servers, scripts, and automation.

### Synopsis
```bash
imagine <command> [options]
```

### Commands

#### `imagine import`
Recursively scans a directory, extracts EXIF, calculates SHA-256 hashes, generates thumbnails, and indexes photos into the catalog.
```bash
imagine import <directory_path> [options]
```
**Options:**
- `--catalog <file>`: Path to SQLite catalog database (default: `catalog.db`).
- `--thumbs <dir>`: Thumbnail cache directory (default: `~/.cache/imagine/thumbs`).
- `--recursive`: Scan subdirectories recursively (default).
- `--no-recursive`: Only scan top-level directory.
- `--threads <N>`: Number of parallel worker threads (default: hardware concurrency).

#### `imagine serve`
Starts the embedded multi-threaded HTTP web server and REST API.
```bash
imagine serve [options]
```
**Options:**
- `--catalog <file>`: Path to SQLite catalog database (default: `catalog.db`).
- `--thumbs <dir>`: Thumbnail cache directory (default: `~/.cache/imagine/thumbs`).
- `--host <ip>`: Bind address (default: `0.0.0.0`).
- `--port <port>`: Port to listen on (default: `8080`).
- `--web-dir <dir>`: Directory containing web UI static assets (default: `web`).

#### `imagine list`
Query and display photos from the catalog in your terminal.
```bash
imagine list [options]
```
**Options:**
- `--catalog <file>`: Path to SQLite catalog database (default: `catalog.db`).
- `--rating <N>`: Filter by minimum star rating (1–5).
- `--search <text>`: Search keyword in filename, camera, lens, or tags.
- `--limit <N>`: Maximum items to display (default: `50`).
- `--offset <N>`: Pagination offset.

#### `imagine stats`
Display database statistics and storage metrics.
```bash
imagine stats [--catalog <file>]
```
**Example Output:**
```
============= Catalog Statistics =============
  Catalog Database:   catalog.db
  Total Items:        1,420
    Photos:           1,200
    Videos:           180
    Audio:            40
    Picks:            350
    Rejects:          45
    Not Rejects:      1,375
    Unrated:          215
  Total Media Time:   1h 24m 10s
  Total Disk Size:    8.4 GB
  Total Tags:         28
  Total Albums:       6
  Earliest Item:      2018-04-12 11:20
  Latest Item:        2026-09-03 19:30
==============================================
```

#### `imagine tag`
Attach a keyword tag to a photo by ID.
```bash
imagine tag <media_id> <tag_name> [--category <people|places|events|keyword>] [--catalog <file>]
```

#### `imagine delete`
Deletes one or more photos from the catalog database by ID, or all photos marked as Rejected.
```bash
imagine delete <media_id...> [options]
```
**Options:**
- `--catalog <file>`: Path to SQLite catalog database (default: `catalog.db`).
- `--yes`, `-y`: Skip confirmation prompt.
- `--rejected`: Delete all photos marked with the Reject flag.

---

## 11. REST API Reference

The embedded C++ HTTP server provides a full REST API for developers and external integrations.

When `IMAGINE_API_TOKEN` is configured, catalog-changing `POST` and `DELETE` endpoints require either `Authorization: Bearer <token>` or `X-API-Key: <token>`. Read-only `GET` endpoints remain available without authentication. The browser Settings dialog adds the Bearer header automatically for API requests.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/media` | Query photos with filtering, sorting, and pagination; use `last_imported=true` for the tag-backed latest-import collection |
| `GET` | `/api/media/:id` | Get single photo details and EXIF |
| `DELETE` | `/api/media/:id` | Delete photo from catalog database (optional query `delete_from_disk=true`) |
| `POST` | `/api/media/batch-delete` | Batch delete photos (`{"ids": [1, 2, ...], "delete_from_disk": false}`) |
| `POST` | `/api/media/:id/rating` | Set star rating (`{"rating": 0-5}`) |
| `POST` | `/api/media/:id/flag` | Set flag (`{"flag": -1\|0\|1}`) |
| `POST` | `/api/media/:id/gps` | Update or clear GPS coordinates (`{"has_gps": true, "latitude": ..., "longitude": ...}`) |
| `POST` | `/api/media/batch-gps` | Batch assign GPS coordinates (`{"ids": [...], "has_gps": true, "latitude": ..., "longitude": ...}`) |
| `GET` | `/api/geocode` | Search locations via OpenStreetMap Nominatim proxy (`?q=<query>&limit=5`) |
| `POST` | `/api/media/:id/tags` | Attach tag (`{"name": "...", "category": "..."}`) |
| `POST` | `/api/media/event-suggestions` | Preview local event groups for selected photos (`{"ids": [1, 2, ...]}`, maximum 1000 IDs); returns `groups` with naming evidence and `skipped` items without modifying tags |
| `POST` | `/api/media/batch-tags` | Apply a tag to selected photos (`{"ids": [...], "name": "...", "category": "events"}`); returns assignment counts and `failed_ids` |
| `DELETE` | `/api/media/batch-tags` | Remove a tag from selected photos (`{"ids": [...], "tag_id": 123}`); returns `removed_count`, `unchanged_count`, and `failed_ids` |
| `DELETE` | `/api/media/:id/tags/:tag_id` | Detach tag from photo |
| `GET` | `/api/thumbnails/:hash/:size` | Fetch cached JPEG thumbnail (`size`: 256 or 1024) |
| `GET` | `/api/photos/:id/original` | Fetch original full-resolution image |
| `GET` | `/api/tags` | List all tags grouped by category |
| `POST` | `/api/tags` | Create a new tag |
| `DELETE` | `/api/tags/:id` | Delete a tag completely from catalog and all photos |
| `GET` | `/api/albums` | List all albums |
| `POST` | `/api/albums` | Create a new album |
| `DELETE` | `/api/albums/:id` | Delete an album |
| `POST` | `/api/albums/:id/media` | Add photo to album (`{"media_id": N}`) |
| `POST` | `/api/albums/:id/order` | Save the complete ordered list of album media IDs (`{"media_ids": [N, ...]}`) |
| `DELETE` | `/api/albums/:id/media` | Remove one or more photos from an album (`{"media_id": N}` or `{"media_ids": [N, ...]}`) |
| `POST` | `/api/albums/:id/cover` | Set an album member photo as its cover (`{"media_id": N}`) |
| `GET` | `/api/timeline` | Get photo counts by year and month, with `place_tag_ids` and `event_tag_ids` for months containing those tags |
| `GET` | `/api/stats` | Get catalog statistics |
| `POST` | `/api/import` | Start asynchronous background folder import |
| `GET` | `/api/import/progress` | Check ongoing import status and metrics |
| `GET` | `/api/smart-tags/status` | Get Smart Tags engine status, indexing metrics, and taxonomy state |
| `POST` | `/api/smart-tags/jobs` | Start Smart Tags job (`{"scope": "catalog"|"selected", "media_ids": [...], "force": false}`) |
| `GET` | `/api/smart-tags/jobs/:id` | Get Smart Tags background job status, progress, and error details |
| `POST` | `/api/smart-tags/jobs/:id/cancel` | Cancel an ongoing Smart Tags job |
| `POST` | `/api/smart-tags/clear` | Remove all AI-generated smart tags (`source='clip'`) and state from catalog |

### Smart Tags Endpoints

The Smart Tags subsystem exposes dedicated endpoints to control and monitor background auto-labeling:

#### `GET /api/smart-tags/status`
Returns whether the engine is built and ready, taxonomy validation status, model ID, and photo counts.
```json
{
  "built": true,
  "ready": true,
  "taxonomyReady": true,
  "taxonomyError": "",
  "taxonomyVersion": "b47c8f2a1e0d4a9f",
  "labelCount": 75,
  "indexedPhotos": 1200,
  "labeledPhotos": 900,
  "tagAssignments": 2300,
  "modelId": "clip-vit-base-patch32"
}
```

#### `POST /api/smart-tags/jobs`
Starts a background smart-tagging job. Accepts `scope` (`"catalog"` or `"selected"`), optional `media_ids` (for selected scope), and optional `force` (boolean, default `false`).
```json
{
  "scope": "catalog",
  "force": false
}
```
Returns `{"job_id": 14, "status": "ok"}`. Returns `400 Bad Request` if models or the semantic index are unavailable, or `409 Conflict` if another indexing or tagging job is active.

#### `GET /api/smart-tags/jobs/:id`
Returns job status, state (`"running"`, `"cancelling"`, `"completed"`, `"cancelled"`, `"interrupted"`, `"failed"`), and item counts (`total`, `processed`, `skipped`, `failed`, `remaining`).

#### `POST /api/smart-tags/jobs/:id/cancel`
Requests graceful cancellation of a running smart tagging job.

#### `POST /api/smart-tags/clear`
Clears all AI-generated tags (`source = 'clip'`), along with `smart_tag_state` and `smart_tag_rejections`. All manual tags (`source = 'manual'`) and face tags (`source = 'face'`) are preserved. Tag definitions in the catalog remain so shared tag names are not lost; lazy tag creation ensures labels never assigned to photos are not created.

#### Tag Provenance & AI Count Metadata
- Media tag responses from `/api/media` and `/api/media/:id` include a `source` field (`"manual"`, `"face"`, or `"clip"`).
- Tag listings from `/api/tags` include an `ai_count` field reporting the number of media items tagged via AI.

---

## 12. Under the Hood: Database & Cache

### SQLite Catalog
- **Location**: Default is `catalog.db` in your working directory (or any path specified via `--catalog`).
- **WAL Mode**: Write-Ahead Logging (`PRAGMA journal_mode = WAL`) is enabled, allowing concurrent reads while imports or tag updates are writing to disk.
- **Transactions**: Multi-photo operations are wrapped in atomic transactions for ACID safety and high write throughput.
- **Developer Documentation**: For complete technical specifications of tables, columns, indexes, migrations (v1–v4), and C++ data access APIs, see the [Database Schema Documentation](dev/database_schema.md).

### Thumbnail Cache
- **Location**: Default is `~/.cache/imagine/thumbs` (or `$XDG_CACHE_HOME/imagine/thumbs`).
- **Structure**: Hierarchical directory based on the SHA-256 content hash:
  ```
  ~/.cache/imagine/thumbs/
  └── 34/
      └── 2a/
          ├── 342a0f0dc50f8e515d027..._256.jpg   # Small grid thumbnail
          └── 342a0f0dc50f8e515d027..._1024.jpg  # Large inspector preview
  ```
- This structure prevents directories from becoming overwhelmed with tens of thousands of files and enables instant file lookup.

---

## 13. Troubleshooting & FAQ

### Q: Why do my photos rotate sideways when imported?
**A**: Imagine automatically reads EXIF orientation tags (1 through 8) and losslessly rotates thumbnails to the correct upright orientation during thumbnail generation.

### Q: Can I run Imagine on a remote Linux server or NAS and access it from my laptop?
**A**: Yes! Start the server binding to `0.0.0.0`:
```bash
./build/imagine serve --catalog /media/nas/catalog.db --host 0.0.0.0 --port 8080
```
Then navigate to `http://<your-server-ip>:8080` from any computer or tablet on your local network.

### Q: Does Imagine modify my original photo files?
**A**: Ratings, tags and album changes stay in the catalog. Quick Edit saves a separate copy. Removing an item from the catalog leaves the original on disk by default. If you explicitly select disk deletion when removing media or resolving duplicates, Imagine also attempts to remove the source file. Check that option before confirming.

### Q: How do I back up my catalog?
**A**: Simply back up your `catalog.db` file. Since thumbnails can always be re-generated from the original photos, `catalog.db` contains all your ratings, tags, album structures, and metadata history in a single portable file.

---

## 14. Face Detection & Recognition

Face analysis is an optional local feature. Build with ONNX Runtime support and configure a local `buffalo_l` model folder containing `det_10g.onnx` and `w600k_r50.onnx` before starting the server. See [Face analysis setup](face-analysis-runtime.md) for installation, CPU/CUDA configuration, model-use restrictions, and reference validation.

Click **Faces** on the toolbar to open the analysis dialog. Choose selected photos or the catalog, then start the scan. When a scan has not yet started, the dialog shows **View faces**, **Start scan**, and **Close**. When a scan is running in the background, the dialog displays **View faces**, **Cancel scan**, and **Close**; clicking **View faces** while a scan is running prompts that Review faces cannot be shown during an active scan and asks you to cancel or wait until completion. Closing the progress dialog does not cancel a running scan. Cancellation preserves photos already processed. Photos with no detected faces are reported separately from processing failures.

If some photos fail, the review grid shows a failure summary. A failed attempt preserves previously saved reviews; a successful forced reanalysis resets them. Naming or clearing faces refreshes the active photo filter and its counts.

After a scan, the face grid opens with results from that scan's photos. Each person has one group containing their confirmed and suggested face crops, with the person's photos kept together on one grid page. Faces without an identity suggestion have a separate unnamed group. **Accept all** confirms only the suggested faces in a person's group. Review the group before accepting it; similarity scores are not probabilities.

Under **Show**, use **Named**, **Unnamed**, and **Dismissed** to filter the grid. Named and Unnamed start checked. Suggested identities count as unnamed until confirmed. Select all and group actions apply to the filtered faces; hiding faces removes them from the active selection. The Accept button counts distinct photos across all grid pages; clicking it confirms every suggested face in that group. The group heading counts faces.

Select face crops and use the grid's shared side panel to **Choose a person** or **Name this face**, then **Save name** for all selected faces. **Dismiss selection** removes unwanted detections from normal review. Face selection is independent of your photo selection. Confirmed identities add the corresponding people tag to each photo. A photo-level people tag alone does not teach the recognizer which face belongs to that person. The inspector's **Faces** panel is at the bottom and keeps face information and the **Show boxes** overlay. Each face has a small **×** button: it clears a confirmed identity or dismisses an unnamed detection. Dismissed detections can be restored from the review grid.

You can change or clear a name, reject an identity suggestion, and dismiss or restore a false detection. SCRFD can detect faces on posters and mannequins; dismiss these when unwanted. Removing a face-derived identity preserves people tags added manually. Explicitly removing a people tag from a photo also clears matching face identities so the tag does not immediately reappear. Bulk review reports individual failures and keeps failed faces selected for retry.

Analysis does not modify originals or upload photos. Editing the original invalidates the old face results. Forced reanalysis resets face review decisions for affected photos and requires confirmation. Back up the catalog to preserve face names and review decisions; cached face crops can be regenerated.

---

## 15. Semantic AI Search (Natural Language & Visual Similarity)

Imagine includes a local, privacy-first semantic AI search engine powered by OpenAI's CLIP (Contrastive Language-Image Pre-Training) via ONNX Runtime. For complete setup, model specifications, and API documentation, see the [Semantic Search Guide](semantic-search.md).

### What is Semantic Search?
Traditional keyword search matches only filenames, folders, EXIF data, and tags. Semantic search interprets the visual and conceptual meaning of your images:
- **Natural Language Search**: Find photos describing scenes, objects, lighting, and concepts (e.g., *"sunset on a rocky beach"*, *"dog playing with ball"*, *"vintage red car"*, *"birthday cake with candles"*).
- **Find Similar**: Select any photo and click **Find Similar** in the Inspector to find visually and compositionally related photos from your catalog.

### Setup & Requirements
- **Models**: Place `image_encoder.onnx`, `text_encoder.onnx`, `vocab.json`, and `merges.txt` in `~/.cache/imagine/clip_models` or specify a custom folder via the `IMAGINE_CLIP_MODEL_DIR` environment variable.
- **Acceleration**: Runs automatically on CPU threads, or via CUDA when `IMAGINE_CLIP_DEVICE=cuda` is set.
- **Privacy**: 100% offline. Zero photos or queries leave your machine.

### Indexing the Catalog
1. Click the **Settings** gear icon (`⚙️`) in the top navigation bar.
2. In the **Semantic Search** section, review the status (e.g., `Ready (X vectors indexed)`).
3. Click **Rebuild Search Index**. A progress modal displays real-time progress (`X / Y` photos) with a live progress bar.
4. You can cancel at any time; indexed embeddings are saved incrementally in `catalog.db`.

### How to Search
- Click the **Sparkle / AI toggle button** (`✨` / `☀️`) inside the search bar in the top navigation bar to enable Semantic AI mode.
- Type any natural English description and press **Enter** to search immediately, or pause typing for 2 seconds (debounced). The 2-second debounce lets you compose descriptive sentences without triggering multiple intermediate searches on natural typing pauses between words.
- Results are ranked by visual relevance. Combine with star ratings, pick/reject flags, or timeline date filters for fine-grained discovery.
- Click **✕** in the search bar to clear the search.

---

## 16. Smart Tags (Local Auto-Labeling)

Imagine provides **Smart Tags**, an automatic, zero-shot photo scene, object, activity, and mood labeling engine powered by the existing CLIP ViT-B/32 neural network. For full technical specifications, JSON schemas, and API documentation, see the [Smart Tags Guide](smart-tags.md).

### What are Smart Tags?
Smart Tags acts as your local, private equivalent to Google Photos' "Things" search:
- **Zero-Shot Scene & Subject Labels**: Automatically tags photos with descriptive labels like *"Beach"*, *"Dog"*, *"Mountain"*, *"Wedding"*, *"Coffee"*, or *"Sunset"*.
- **No Additional Downloads**: Uses the same local CLIP ONNX models already installed for semantic search. No extra neural network downloads are needed.
- **100% Offline & Private**: Runs entirely on your local machine using vector math. No photos or metadata are ever transmitted across the network.
- **Reversible AI Tags**: Smart tags live alongside manual tags in the **Keywords** category, clearly marked with an **AI** badge.
- **Intelligent Rejection Memory**: If you remove an inaccurate AI tag from a photo, Imagine remembers your decision and will never re-apply that tag to that photo in future scans.

### Prerequisites
Because Smart Tags classifies photos by comparing text prompt vectors against pre-computed image embeddings, **photos must be indexed by the Semantic Search engine first**:
1. Open **Settings** (gear icon `⚙️` in the top bar).
2. Under **Semantic Search**, verify that the index is built or click **Rebuild Search Index**.

> [!NOTE]
> If you open Smart Tags before indexing, the status reports:
> `Status: Build the search index first (0 photos indexed)` and tagging cannot be started.

### Generating Smart Tags

1. Open **Settings** and scroll to the **Smart Tags** section.
2. Review the status indicator (e.g. `Ready`, `N photos labeled · M labels`).
3. Click **Generate Smart Tags** to open the tagging dialog.
4. Configure job options:
   - **Scope**: Choose **Entire Catalog** to label all indexed photos, or **Selected Photos** to label only images currently selected in the media grid.
   - **Force re-label**: Leave unchecked for fast incremental scans that skip already-labeled photos. Check this box to force a complete re-evaluation of all photos against the taxonomy.
5. Click **Start Tagging**:
   - A real-time progress bar shows completed photos.
   - Live counters report: `{processed} labeled · {skipped} skipped · {failed} failed · {remaining} remaining of {total}`.
   - You can click **Cancel** at any time to safely halt processing; completed batches remain saved in SQLite.

### Browsing & Filtering by AI Tags

- **Sidebar Integration**: Smart tags appear under the **Keywords** accordion group in the left sidebar.
- **AI Badge**: Tags populated by the AI engine display an **AI** badge in the sidebar.
- **Filtering**: Clicking any smart tag filters the media grid to show all matching photos, just like a regular manual tag.
- **Search Bar**: Typing a smart tag name into the top search bar automatically matches photos tagged with that label.

### Inspecting Photo Tags

When you select a photo and open the **Inspector Panel** on the right:
- Tags assigned by the AI engine feature a distinct **AI** badge.
- Hovering over the badge shows the tooltip: `Smart Tag (AI-generated)`.
- User-created manual tags and face-recognition tags do not display this badge.

### Removing an AI Tag & Rejection Memory

If a photo is tagged incorrectly (for example, a photo of a statue tagged as *Portrait*):
1. In the Inspector panel, click the small **✕** icon on the AI tag.
2. The tag is immediately removed from the photo.
3. Imagine records a **rejection memory** in `smart_tag_rejections`.
4. On all subsequent runs—even forced catalog re-scans—the engine checks rejection history and will **never re-assign that tag to that photo**.

> [!TIP]
> If you later change your mind and manually add the tag back to the photo, Imagine deletes the rejection record and marks the tag as manual (`source = 'manual'`).

### Clearing Smart Tags

To completely remove all AI-generated tags from your catalog:
1. Open **Settings → Smart Tags**.
2. Click **Remove Smart Tags**.
3. Confirm the prompt:
   > *"Are you sure you want to remove all AI-generated smart tags? Manual tags and face tags will not be affected."*
4. All tags with `source = 'clip'` and associated state records are safely deleted. Manual tags (`source = 'manual'`) and face tags (`source = 'face'`) are strictly preserved. Tag definitions in the catalog remain with count 0 so shared tag names are not lost. Lazy tag creation ensures that labels never assigned to photos are not created in the catalog.

### Customizing Taxonomy & Thresholds

Imagine includes a default taxonomy of 75 labels across 9 groups (Nature, Animals, Food & Drink, People & Events, Places & Travel, Architecture & Landmarks, Activities, Objects & Home, Mood & Weather).

You can customize the taxonomy or tune scoring parameters using environment variables:
- `IMAGINE_SMART_TAGS_TAXONOMY`: Path to a custom JSON taxonomy file overriding default labels, prompts, and per-label thresholds.
- `IMAGINE_SMART_TAGS_MIN_SCORE`: Global minimum cosine similarity threshold (default: `0.23`).
- `IMAGINE_SMART_TAGS_MAX_LABELS`: Maximum number of smart tags assigned to a single photo (default: `3`).
- `IMAGINE_SMART_TAGS_MAX_PER_GROUP`: Maximum smart tags from any single taxonomy group (default: `2`).

For complete schema examples and tuning guidance, refer to the [Smart Tags Guide](smart-tags.md).

