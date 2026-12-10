# Session query builder (AND / OR / NOT) — design

Date: 2026-12-10 · Status: approved in chat, waiting for review of this document

## 1. Goal

Let people find sessions with LogRocket-style conditions: rows of
**field · operator · value**, combined with **all (AND)** or **any (OR)**,
nested groups, and negation. Example:

`Visited /checkout AND (Console error contains "orderId" OR Request status ≥ 500) AND Browser is not Safari`

The look is option D of `docs/mockups/13-session-filters.html`. It opens from
the "More filters" button of the slim filter row (option C, already built).

Success means:

- Every condition in section 4 works end to end, alone and combined.
- A query survives in the page link and in saved searches.
- Nothing a user types can change the SQL text (values are parameters only).
- Search speed stays in the same range as today's flat filters.

## 2. What exists today

- `GET /api/sessions` (`internal/api/data.go`, `sessionSearch`) takes flat
  query keys: `project`, `from`, `to`, `cursor`, `user`, `url`, `browser`,
  `os`, `log`, `errors`, `failed`, `min_seconds`, and, through
  `signalFilters` (`internal/api/signals.go`), `rage_clicks`, `dead_clicks`,
  `slow`, `event`. All of them are joined with AND.
- The SQL groups the `sessions` AggregatingMergeTree rows per session in an
  inner query and filters the grouped row in an outer `WHERE`. Log text uses
  `session_id IN (SELECT … FROM logs …)`; signals use
  `(started_at, session_id) IN (SELECT … FROM signals …)`.
- Saved searches store the whole query string (`internal/api/saved.go`, at
  most 4096 bytes).
- The UI keeps filters in the URL (`ui/lib/filters.ts`).

## 3. The query format

One new query key, `q`, holds the condition tree as compact JSON:

```json
{"m":"all","c":[
  {"f":"url","o":"starts_with","v":"/checkout"},
  {"m":"any","c":[
    {"f":"console_error","o":"contains","v":"orderId"},
    {"f":"request_status","o":"gte","v":500}
  ]},
  {"f":"browser","o":"is_not","v":"Safari"}
]}
```

- A **group** is `{"m":"all"|"any","not"?:true,"c":[…]}`. `not` negates the
  whole group.
- A **condition** is `{"f":field,"o":operator,"v"?:value,"k"?:key}`. `k` is
  only used by the custom event property condition.
- Limits: depth at most 3 groups (the root counts as 1); at most 20
  conditions; each text value at most 512 bytes; the `q` value at most
  3000 bytes, so a saved search with other keys still fits in 4096 bytes.
- An empty group is not allowed. `q` absent means no tree.
- `q` and the flat keys combine with AND. The slim row's five toggles and
  the date range stay flat keys.

## 4. Fields and operators (version 1)

Text matching is case-insensitive. "Session" fields filter the grouped
session row; "event" fields use an `IN` subquery limited to the project and
the date range, like today's log filter.

| Field id | Label | Operators | Value | Source |
|---|---|---|---|---|
| `user` | Name, email or ID | is, is_not, contains, not_contains, starts_with, ends_with | text | session: `user_id`, `name`, `email`, `user_ids`, `user_emails` |
| `email` | User email | is, is_not, contains, ends_with | text | session: `email`, `user_emails` |
| `url` | Visited URL | contains, not_contains, is, starts_with | text | session: `urls`; `is`/`starts_with` compare the URL path (`path(url)`), `contains` the full URL |
| `browser` | Browser | is, is_not | text | session: `browser` |
| `os` | Operating system | is, is_not | text | session: `os` |
| `device` | Device type | is, is_not | text | session: `device` |
| `length` | Session length | gt, lt | seconds (integer) | session: `last_seen_ms - started_at_ms` |
| `pages` | Pages viewed | gt, lt | integer | session: `pages` |
| `error_count` | Console errors | gt, lt | integer | session: `errors` |
| `has_errors` | Had console errors | did, did_not | none | session: `errors > 0` |
| `has_failed` | Had failed requests | did, did_not | none | session: `failed > 0` |
| `console_error` | Console error message | contains, not_contains | text | event: `logs`, `level = 'error'` |
| `console_text` | Console log text | contains, not_contains | text | event: `logs`, any level |
| `request_status` | Request status | eq, gte, lt | integer 100–599 | event: `network.status` |
| `request_url` | Request URL | contains, not_contains | text | event: `network.url` |
| `request_method` | Request method | is | GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS | event: `network.method` |
| `rage_click` | Rage click | did, did_not, on_page | none, or text for `on_page` | event: `signals`, `kind = 'rage_click'`; `on_page` adds `url` contains |
| `dead_click` | Dead click | did, did_not, on_page | same as rage_click | event: `signals`, `kind = 'dead_click'` |
| `slow_page` | Slow page (poor Web Vitals) | did, did_not | none | event: `signals`, today's `slow` thresholds |
| `event` | Custom event | did, did_not | event name (`model.EventName`) | event: `signals`, `kind = 'custom_event'` |
| `event_property` | Custom event property | is, contains | `k` = property key (`model.EventName` rules), `v` = text | event: `signals`, `kind = 'custom_event'` and `JSONExtractString(properties, {k})`; matches any custom event that has this property, whatever its name |

Negative operators (`is_not`, `not_contains`, `did_not`) on event fields
mean "no matching event in the session": `session_id NOT IN (subquery)`.

Event subqueries:

- `logs` and `network` have no `started_at`, so they use
  `session_id IN (SELECT session_id FROM <table> WHERE project_id = {project}
  AND ts >= from AND <condition>)`, the same pattern as today's `log` key.
- `signals` uses `(started_at, session_id) IN (…)` with the date range on
  `started_at`, as `signalFilters` does today.
- Text `contains` on logs keeps today's `LIKE` with escaped `%`, `_`, `\`, so
  the `msg_ngram` index still helps.

## 5. Server design

New file `internal/api/query.go`:

- `parseQuery(raw string) (*queryGroup, error)` decodes the JSON, rejects
  unknown keys, and checks the limits in section 3.
- A field table maps each field id to its allowed operators, value kind and a
  function that returns one SQL predicate. It is the single source of truth
  on the server.
- `(*queryGroup).sql(params ch.Params, scope) (string, error)` walks the tree.
  Condition number `i` (counted in tree order) binds its values as
  `{qi:String}`, `{qi:Int64}` or `{qik:String}`. Values never enter the SQL
  text. Groups render as `( a AND b )` or `( a OR b )`, `not` as `NOT ( … )`.
- Errors are `fault{400, "condition 3: operator is_not is not allowed for request_status"}`
  style messages, so the UI can point at the row.

`sessionSearch` change: when `q` is present, parse it and append its SQL to
the outer `WHERE` with AND (the outer query already has the grouped session
columns and `session_id`). Paging, ordering and `LIMIT 51` stay as they are.

The project and date-range parameters are shared with the subqueries, as
today.

## 6. UI design

Follows option D of `docs/mockups/13-session-filters.html`; the mockup's
"needs backend" dots are dropped because this work adds that backend.

- `ui/lib/query.ts`: the tree types, `encodeQuery`/`decodeQuery` for the `q`
  key, `describeQuery` for the one-line summary, and the field catalog
  (label, category, operators, value kind) that drives the builder.
- The "More filters" button opens the builder panel under the filter row
  (not a small popover). It has:
  - "Sessions that match **all / any** of these conditions".
  - One row per condition: field picker, operator `Select`, value input, ×.
    Value inputs: text field; number field with a unit (s, pages); a `Select`
    for browser, OS, device and request method; key + value fields for event
    property; none for did / did not.
  - "Add condition" and "Add group". Groups show their own all/any switch, a
    "not" toggle and ×. "Add group" is hidden at depth 3. "Add condition" is
    disabled at 20 conditions.
  - The field picker is a searchable menu grouped by category: User, Page &
    navigation, Interaction, Console & errors, Network, Custom events, Device
    & environment, Session.
  - Cancel and Apply on the right. Apply writes `q` to the URL and runs the
    search.
- When the panel is closed and `q` is set, the row shows the one-line chip
  summary (for example `Visited /checkout AND ( … OR … ) AND NOT Safari +2`)
  with a × to clear it. Clicking the summary opens the builder.
- Old flat keys from the earlier "More filters" popover (`url`, `log`,
  `event`, `browser`, `os`, `min_seconds`) still work in the API. When the
  builder opens, they are turned into conditions and, on Apply, replaced by
  `q`. So old links and saved searches keep working.
- Drag-to-reorder from the mockup is left out: order does not change the
  result.
- Server 400 messages show under the row they name.

## 7. Keeping the two field lists in step

The field ids live in Go (`query.go`) and TypeScript (`lib/query.ts`). Each
side has a unit test that pins the exact sorted id list and the operators per
field. A change to one side fails its test until the other side and both
tests are updated.

## 8. Not in version 1

- "Clicked element text": the recorder does not save click targets yet. It
  belongs to the "record everything" work.
- Several attributes of the same request or event in one condition (for
  example status ≥ 500 **and** URL contains `/api` on the same request).
  Version 1 matches each condition against any request in the session.
- Facet counts, sorting by other columns, user-level (cross-session)
  questions.

## 9. Testing

Go (`internal/api/query_test.go`):

- Parser: valid trees; each limit (depth, count, value size, `q` size);
  unknown field, unknown operator, operator not allowed for the field, wrong
  value type, empty group, extra JSON keys.
- SQL: golden tests for a few trees, including nested `any` inside `all`
  and `not` groups.
- Injection: values such as `'); DROP TABLE sessions; --` and `{q0:String}`
  never appear in the SQL text; they appear only in the parameters.
- ClickHouse integration (runs when `WR_TEST_CLICKHOUSE` is set, like
  `data_test.go`): insert a few sessions with logs, network rows and signals,
  then check AND, OR, NOT and each event field return the right sessions.

UI (vitest):

- `lib/query.ts`: encode/decode round trip, summary text, flat-key
  conversion, catalog id list pin.
- Builder: add and remove conditions and groups, depth and count limits,
  operator list changes with the field, Apply writes the right `q`.

End to end (`ui/e2e/webrerun.spec.ts`): one step builds
`Visited URL contains /` AND (`Had console errors` OR `Request status ≥ 400`)
and expects the recorded demo session in the list.

## 10. Order of work

1. Server: parser, field table, SQL, Go tests.
2. UI: `lib/query.ts`, builder panel, summary row, vitest.
3. Flat-key conversion, e2e step, screenshots of the builder in both themes.
