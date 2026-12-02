# Week 2 · Day 3 — Search and filters

**Goal:** "errors in the last hour costing more than $0.05" is one click away and one shareable link.

## Done

- [x] Filter bar on `/traces`:
  - **Search** (name or input text, case-insensitive; `/` focuses it; 250 ms debounce)
  - **Status**: All / OK / Errors (a trace counts as an error if any step failed)
  - **Time**: 15 min, 1 h, 24 h, 7 d, 30 d, any
  - **Agent**, **Model**, **Tag** dropdowns filled from the last 30 days of data
  - **Cost ≥ $**, **Time ≥ s**, **User** (apply on Enter or when you leave the field)
  - "Clear N filters"; active filters are highlighted
- [x] All filter state lives in the URL (`/traces?status=error&range=1h&cost=0.05`): reload, back button and shared links all work; pagination keeps the filters
- [x] "No traces match these filters" empty state with a Clear link
- [x] `SpanStore.listTraces` takes `filters`; new `getTraceFacets` for the dropdowns
- [x] Search escapes `%` and `_`, so they match literally
- [x] URL parsing never errors: invalid values (unknown status, negative cost, `range=1y`) are ignored
- [x] Web app now has its own unit tests (`lib/filters.test.ts`)
- [x] 79 tests passing (+9 filter tests against a real database, +5 URL parsing tests)

## Bug found and fixed

The traces page returned 500 in `pnpm dev` after the store gained a new method: the dev server had cached the **old** store object on `globalThis`. Now only the database pool is cached; the store is rebuilt on reload.

## Verified in a real browser (scripted, own test account with 4 example traces)

| Action                      | Rows                                     | URL                           |
| --------------------------- | ---------------------------------------- | ----------------------------- |
| No filters                  | 4                                        | —                             |
| Errors                      | 1                                        | `?status=error`               |
| Search "refund"             | 1 ("Can I get a refund for order 4471?") | `?q=refund`                   |
| Cost ≥ $0.03                | 1                                        | `?cost=0.03`                  |
| + Time ≥ 2.5 s, + Last hour | 1                                        | `?range=1h&cost=0.03&dur=2.5` |
| Reload                      | 1, fields still filled                   | same                          |
| Clear 3 filters             | 4                                        | —                             |
| Cost ≥ $99                  | "No traces match these filters"          | `?cost=99`                    |

Test accounts deleted afterwards.

## Notes for later

- Search uses `ILIKE` on the input JSON. Fine at this size; ClickHouse (week 3) gets a proper text index.
- The filter bar wraps to two lines below ~1400 px wide. Fine for now; revisit with the `⌘K` work.
