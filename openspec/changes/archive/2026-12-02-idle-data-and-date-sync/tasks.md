# Tasks

## 1. Scene side (orchard)

- [x] 1.1 Add `orchard/src/idle-events.ts` with the shared `IDLE_STAGE_EVENT` constant (`wiese3d:idle-stage`) + detail type — verify both main.ts and DataPane import it (typecheck)
- [x] 1.2 Re-anchor the season day on every idle stage change: per-stage `applyCurrentDate()` for non-Blitz stages in `loopTick()`, remove the old post-Blitz conclusion reset — verify: stage entries set the slider to the 0-based today index
- [x] 1.3 Fix the `applyCurrentDate` off-by-one (slider day index = doy − 1) — verify after a stage change the header date readout shows today
- [x] 1.4 Dispatch `wiese3d:idle-stage` with the new stage name at each stage change — verify with a window listener while `__scene3.idle.start()` runs
- [x] 1.5 Re-anchor on loop stop: `stopLoop()` calls `applyCurrentDate()` with the Tafel fly-back — verify after an interruption during the Blitz view the storm day does not stick
- [x] 1.6 Update the CONFIG.IDLE comment in `orchard/src/config.ts`

## 2. Dashboard side (www)

- [x] 2.1 Extract `loadDaily()` from DataPane's `onMounted`; keep the first-failure error panel behavior — verify initial failure without PHP still shows the error state
- [x] 2.2 Add the `IDLE_STAGE_EVENT` listener: refresh daily series (plus hourly when zoomed) per stage change; remove the listener on unmount — verify `/php/api.php` calls fire on each stage event, hourly only while zoomed
- [x] 2.3 Refresh failure after data is loaded keeps the previous series (warn only) and the next tick self-heals — verify transient failure keeps the cards on screen

## 3. Docs + verification

- [x] 3.1 Update docs in the same session: `www/README.md` (DataPane row, State section), `orchard/README.md` (embed section), OpenSpec main specs (`orchard-3d-view`, `dashboard-web`) — documentation consistency crosscheck
- [x] 3.2 Run `npm run build` in orchard (tsc + vite) and vue-tsc + vite build in www — both clean
- [x] 3.3 End-to-end Playwright verification (headless via xvfb, live dev server + PHP API): 15/15 checks — stage events, date re-anchor across stages, Blitz fixed day, stop re-anchor, daily + hourly refetch, no unexpected console errors
