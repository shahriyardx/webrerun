# Clicked element and click maps

Date: 2026-12-10. Status: approved design, mockup `docs/mockups/17-click-maps.html`.

## 1. Goal

1. Record what each click hit: visible text, a short selector, the tag, the
   page URL and the position on the page. Let the session query builder find
   sessions by "Clicked element".
2. Rebuild the Analytics "Click maps" tab on that data: a picture of the page,
   a heat or dot overlay, a ranked list of the most clicked elements, and rage
   and dead click layers.

Decisions taken with the user:

- The heatmap replaces the insides of the existing Analytics → Click maps tab.
  No new navigation item.
- The old reader that opened recording files for 12 sessions is deleted.
  Recordings made before this change show no clicks on the map.
- The map has a Desktop / Mobile switch. Desktop is `device IN ('desktop', 'bot')`
  (headless browsers draw the desktop layout).
  Mobile is `device IN ('mobile', 'tablet')`.
- Click rows live in the existing `signals` table (no new table).

## 2. Recorder (`web/recorder/recorder.js`)

`captureClick` already runs on every trusted primary click. It adds a
`click` signal before the rage and dead click logic:

```js
{ kind: "click", ts, name: text, url, x, y, selector, tag }
```

- `url` is `currentView.url` (already passed through `safeURL`).
- `x` = `(clientX + scrollX) / scrollWidth`, `y` = `(clientY + scrollY) / scrollHeight`
  of `document.documentElement`, rounded to 4 decimals, clamped to 0..1.
- The element is the nearest `clickControl` in the path, else the target.
- `tag` is the element's lower-case tag name.
- `selector`: up to 3 levels, from the element up. Each level is
  `tag#id` (stops there) or `tag.class1.class2` (first two classes, escaped
  with `CSS.escape`). Levels join with ` > `. Cut to 200 characters.
- `name` (text): the element's `innerText`, whitespace collapsed and trimmed,
  else its `aria-label`, else `title`. Cut to 100 characters.

Privacy rules:

- A click inside `.wr-block` or `.wr-mask` (the `blockClass` and
  `maskTextClass` the recorder gives rrweb) saves **no row at all**, not even
  a position. This is today's rule for rage and dead clicks too.
- A click on `input`, `textarea`, `select` or an editable element saves the
  row with empty text. Input values are never read.
- If the element contains a `.wr-mask` or `.wr-block` descendant, the text is
  empty.

Rage and dead click signals carry the same `name`, `url`, `x`, `y`,
`selector` and `tag` as the click that started them. This also makes the
existing "Rage click on page" query work, because those rows had no URL
before.

Click signals share the existing 2000-signals-per-batch cap with custom
events.

## 3. Storage

`signals` gets four columns (added by `Migrate` with
`ADD COLUMN IF NOT EXISTS`, and in the `CREATE` for new installs):

```
x Float32 DEFAULT -1, y Float32 DEFAULT -1, selector String, tag LowCardinality(String)
```

The click text goes in the existing `name` column; the page URL in `url`.

`model.Signal` gets `X, Y *float64`, `Selector`, `Tag`. `signalRow` in
`internal/writer/signals.go` accepts `click`, `rage_click` and `dead_click`:

- `url` cut to `maxURL`, `name` to 200 bytes, `selector` to 256 bytes.
- `tag` kept only if it matches `^[a-z][a-z0-9-]{0,31}$`, else empty.
- `x`, `y` must be present, finite and within 0..1. A `click` without a valid
  position is dropped. A rage or dead click without one is kept with
  `x = y = -1` (old recorders), so the map ignores it.

The replay signals endpoint leaves out `kind = 'click'` rows, so the replay
signals tab and timeline do not fill up with plain clicks.

## 4. Query builder field

New field `clicked_element`, label "Clicked element", category Interaction,
operators `contains`, `not_contains`, `is`, text value, mono, placeholder
`Add to cart`. Added to `queryFields` (Go) and `fields` (TypeScript); the
existing tests that pin both lists are updated.

SQL: `inSignals(op, "kind = 'click' AND (" + textMatch("name") + " OR " + textMatch("selector") + ")")`.
The value is bound as a parameter, like every other field.

## 5. Click map API

`GET /api/analytics/click-map?project=&days=&path=&device=desktop|mobile`
(device defaults to desktop). It reads only `signals` rows with
`kind IN ('click', 'rage_click', 'dead_click')`, `x >= 0`, a URL whose path
(`pagePathSQL`) equals `path`, and a session of the chosen device type.

Response:

```json
{
  "clicks": 1284, "sessions": 342, "rage": 47, "dead": 38,
  "points": [{ "kind": "click", "x": 0.412, "y": 0.233, "n": 7 }],
  "elements": [{ "text": "Apply", "selector": "form.promo > button", "tag": "button",
                 "clicks": 236, "rage": 41, "dead": 12 }],
  "snapshot": { "session": "<sid>", "ts": 1765375320000 }
}
```

- `points`: grouped by kind and position rounded to 3 decimals, at most
  20,000 rows.
- `elements`: grouped by text, selector and tag, ordered by clicks, top 15.
- `snapshot`: the session with the latest click on the page (same device
  type), and the time of that click. The picture shows the page just before
  it. Absent when there are no clicks.

## 6. Click maps tab (UI)

Built exactly as mockup 17:

- Form: page picker and date range as today, plus a Desktop / Mobile
  segmented control. "Show clicks" stays on the right.
- Map card: title "Clicks on /path", layer toggles (Clicks, Rage, Dead, each
  with its count; Dead off by default) and a Heat / Dots switch.
- Page picture: the client loads `/replay/{project}/{sid}` for the snapshot
  session, builds an `rrweb-player` (already a dependency) with no controller,
  pauses it just before the snapshot time, then sizes the replay frame to the full page
  height and scales it to the card width. The overlay (canvas for heat, small
  dots for Dots) sits on top at `x * width`, `y * height`. The view scrolls
  inside a box of at most 620px.
- If the picture fails or takes more than 15 seconds, the overlay is drawn on a
  plain grid with the note "Page picture not available".
- Side: four stats (clicks, sessions, rage, dead), then "Most clicked
  elements". Each row shows rank, text (or "No text (form field)"), selector,
  clicks and share, and rage and dead badges. Hover outlines the element in
  the picture when the selector finds it. Click opens Sessions with the query
  `clicked_element is <selector>` and `url contains <path>`.
- A privacy note under the list says masked or blocked parts are not saved.
- Empty state: "No desktop clicks on /path yet".

The old `ClickMap` grid type, `hotSpots`, the Hot spots card and the
"Frustration on this page" links are removed; the rage and dead layers and
element badges replace them.

## 7. Testing

- Go: `signalRow` unit tests (valid, cut, bad tag, bad position);
  `queryFields` list test; ClickHouse integration tests (with
  `WR_TEST_CLICKHOUSE`) for the `clicked_element` condition and the click map
  query (device split, path match, element ranking, rage and dead counts).
- Recorder (vitest, `ui/lib/recorder-signals.test.ts`): click row content,
  selector shape, text cap, no row in `.wr-mask` / `.wr-block`, empty text on
  inputs and on buttons with masked children, rage and dead rows carry the
  element.
- UI (vitest): `fields` list test; click map metrics helpers; the page
  renders states with mocked API data.
- `pnpm -s tsc --noEmit` and lint.
- Browser test (`ui/e2e/webrerun.spec.ts`): click the "Track checkout" button
  in the demo page, then find the session with "Clicked element contains
  Track checkout", and open the click map for the demo path.

## 8. Not in this version

- Scroll maps and attention maps.
- Positions relative to the element (robust to layout changes). Positions are
  relative to the whole page.
- Click maps for recordings made before this change.
