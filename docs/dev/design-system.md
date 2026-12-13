# Designing for the photo library

The [product reference](../../README.md) is a desktop photo organizer. Keep photographs prominent, surrounding surfaces neutral and repeated controls compact. A user should be able to tell which photo is selected, which control has keyboard focus and which flag belongs to the photo at the same time.

## Choose a token by meaning

[variables.css](../../web/styles/variables.css) owns the values. The examples below describe the current theme. Even when two colors match, use the token for the role so a later theme change can separate them.

| Role | Tokens and examples | When to use |
| --- | --- | --- |
| Workspace and panels | `--bg-app` #1e1e1e, `--bg-topbar` and `--bg-inspector` #252525, `--bg-sidebar` #282828, `--bg-timeline` | Match the surface that owns the control. |
| Items and fields | `--bg-card` #2d2d2d, `--bg-card-hover`, `--bg-input`, `--border-color`, `--border-light` | Separate neighboring items and show hover without changing selection. |
| Text | `--text-primary` #e6e6e6, `--text-secondary` #9e9e9e, `--text-dim`, `--text-muted` | Prioritize names and actions over secondary counts and metadata. Start from the 13px body and system font stack. |
| Actions | `--accent-color` #0096e6, `--accent-hover`, `--accent-active` | Interactive controls and their transient states. |
| Selection and focus | `--selection-border`, `--selection-bg`, `--focus-ring` | Selection persists after focus moves. Preserve both cues. |
| Media decisions | `--gold-star` #f5a623, `--gold-star-dim`, `--pick-color` #2ecc71, `--reject-color` #e74c3c | Pair rating and flag colors with recognizable symbols or labels. |

## Keep the layout usable

The page fills the viewport. [Main layout](../../web/styles/layout.css) lets the center flex between panels with a minimum of `min(280px, 100%)`. Keep flex children shrinkable along the scrolling axis. The [grid scroll container](../../web/styles/grid.css) owns vertical scrolling. Adding a second page scrollbar can push the timeline or controls out of reach.

The desktop grid has 16px container padding and 12px gaps. Its auto-fill columns use the smaller of the requested thumbnail size and available width as their minimum, then share remaining space. This allows one column in a narrow pane. The [slider](../../web/index.html) requests 120–360px in 10px steps, initially 180px. [Persistence](../../web/persistence.js) restores `--thumb-size` and panel preferences. Test a reload as well as a fresh profile.

| Width | Behavior to preserve |
| --- | --- |
| Above 768px | Keep navigation and inspector alongside the working area. Check the center with both panels open. |
| Up to 768px | The sidebar becomes a drawer and inspector overlays content. Preserve access to actions hidden from the top bar. Reserve the bottom bar's 52px plus the safe-area inset. |
| Up to 480px | Apply compact overrides as well as the mobile rules. Check translated labels and the last scrollable item. |

The breakpoint affects [CSS](../../web/styles/responsive.css), [event handling](../../web/app.js) and [initial inspector state](../../web/persistence.js). Change these together. Inspect both sides of each breakpoint.

## Extend an existing component

- Use [button styles](../../web/styles/buttons.css) and [modal behavior](../../web/modals.js) for confirmations. Check opening focus, Escape and focus after closing.
- Build repeated media interactions from [cards](../../web/media-cards.js), [selection](../../web/media-selection.js) and [keyboard navigation](../../web/grid-a11y.js). Check that a badge or inline action does not trigger an unintended card click.
- Use [sidebar](../../web/styles/sidebar.css) and [inspector](../../web/styles/inspector.css) styles for their respective panels. Verify long names, missing values and loading states without changing the panel width.
- Follow the [stylesheet import order](../../web/app.css). Inspect computed styles in embedded views. The [map marker rules](../../web/styles/map.css) illustrate why a thumbnail can look correct in isolation and lose its circular crop under Leaflet.

These are component-specific measurements. There is no shared spacing or stacking scale in the token file. Reuse adjacent component rules before adding a new global variable.
