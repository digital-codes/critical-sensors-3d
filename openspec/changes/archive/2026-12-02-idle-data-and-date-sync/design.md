# Design

## Context

The www dashboard mounts the orchard scene via `mountOrchard(…, { embed: true })` and
owns a Vue-level day store (`www/src/store.ts`, 0-based day index, `doy = day + 1`),
while the scene itself drives the day through the in-scene slider (`#dayofyear`).
The idle demo loop (`CONFIG.IDLE`, in `orchard/src/main.ts`) already cycles presets
after 60 s of inactivity; a previous iteration reset the date only when a Blitz
stage concluded.

## Goals / Non-Goals

**Goals:**
- An unattended display stays in step with local time and fresh measurements over
  multi-day runs, without a page reload.
- Data updates ride the idle loop's cadence (one stage change ≈ every ~20–60 s while
  idle), instead of adding an independent polling timer.

**Non-Goals:**
- Continuous polling while a user is actively interacting (loop only runs while idle).
- Midnight-rollover or `visibilitychange` refetch — the idle cadence is close enough
  for roughly-synced aggregates; can be added later if needed.
- Changes to the PHP API or its aggregation.

## Decisions

- **Window event as the bridge, not polling:** `loopTick()` dispatches
  `wiese3d:idle-stage` (detail: the new stage name) synchronously after the stage is
  applied. The constant lives in the new tiny module `orchard/src/idle-events.ts` so
  scene and dashboard can't drift on the event name. Alternatives (a shared polling
  interval in DataPane, or a callback through the controller) add coupling or
  duplicate the idle-timeout knowledge; the event keeps the scene the single source
  of the cadence.
- **Per-stage date re-anchor up front, not post-Blitz cleanup:** on tick, every
  non-Blitz stage calls `applyCurrentDate()` before its preset is applied — the old
  "previous stage was blitz → reset" block is removed, Blitz keeps its fixed strike
  day via `applyBlitz()`. The synthetic slider `input` event stays untrusted, so the
  loop does not count as user activity.
- **Off-by-one fix in `applyCurrentDate`:** it now applies `todayDay() - 1` — the
  slider/store take the 0-based day index, so the date readout matches the
  startup seed (`OrchardPane` sets `ctrl.setDay(store index)`).
- **Stop-loop re-anchor:** the fly-back to Tafel is a camera-view change like any
  other; re-anchoring there means an interruption during/after Blitz can't leave the
  storm day behind.
- **Refresh failure semantics (DataPane):** the extracted `loadDaily()` clears a
  previous error on success; a failed refresh after data is on screen only
  `console.warn`s and keeps the last block, so a transient PHP outage never blanks
  the cards — the next idle tick retries automatically.
- **Hourly window rides along:** `refreshAll()` refetches the hourly series only
  when the 7-day zoom is currently active.

## Risks / Trade-offs

- [Refetch cost while idle] → one `GET` per stage change (~3 req/min worst case);
  the endpoint answers from daily aggregates.
- [Store day jumps to today on loop entry] → intentional: the loop starts the sync
  the moment the display goes idle.
- [Event fires even for the Blitz stage] → DataPane refresh is stage-agnostic;
  the date exception is scene-side only.

## Open Questions

None.
