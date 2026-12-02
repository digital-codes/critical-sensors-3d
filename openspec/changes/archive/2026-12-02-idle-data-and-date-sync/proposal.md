# Proposal: Idle-loop data and date sync

## Why

The dashboard is an unattended kiosk page that runs for days without a page reload. Sensor data is only fetched once on mount, and the idle demo loop's date re-anchor only happened as a side effect of a concluding Blitz stage (with an off-by-one against the store's day index). Left running overnight, the data pane becomes a snapshot: the cursor moves to "today" but no new measurement rows ever arrive, and the season day can drift from local time.

## What Changes

- **Data reload at the idle cadence** (`www/src/components/DataPane.vue`): the scene's idle demo loop dispatches a `wiese3d:idle-stage` window event at every camera-view change; DataPane listens and re-fetches the daily series (plus the hourly window while the 7-day zoom is active). A failed refresh keeps the last loaded data on screen and self-heals on the next tick.
- **Date re-anchor on every view change** (`orchard/src/main.ts`): each idle-loop stage now re-anchors the season day to the real calendar date up front (Blitz keeps its fixed storm day — the old "conclude previous Blitz" reset block is gone); stopping the loop re-anchors via the fly-back to Tafel as well. Fixed the off-by-one in `applyCurrentDate` (slider takes the 0-based day index, doy − 1).
- **Shared event contract** (`orchard/src/idle-events.ts`, new): exported `IDLE_STAGE_EVENT` constant (`wiese3d:idle-stage`) + detail type, imported by both main.ts and DataPane.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `orchard-3d-view`: The idle demo-loop requirement gains the per-view-change date re-anchor (Blitz exception), the stop fly-back re-anchor, and the `wiese3d:idle-stage` event dispatch.
- `dashboard-web`: The data-pane cards requirement gains the idle-stage-driven series refresh (daily + zoomed hourly) with keep-last-data failure semantics.

## Impact

- `orchard/src/main.ts` (idle loop scheduler, applyCurrentDate, stopLoop)
- `orchard/src/idle-events.ts` (new, tiny shared module)
- `orchard/src/config.ts` (IDLE comment)
- `www/src/components/DataPane.vue` (loadDaily extraction, event listener, error semantics)
- Docs: `orchard/README.md`, `www/README.md`, OpenSpec main specs (updated in the same session)
