# Spec Delta

## MODIFIED Requirements

### Requirement: Idle demo loop

The view SHALL automatically cycle through the camera presets when the user
is inactive: after more than 1 minute without user input, the loop SHALL
activate each preset in turn (including Katze follow and Vogelflug), keeping
each preset for about 20 seconds and not advancing before a running preset
animation (e.g. the ~42 s bird flight) has finished. At every camera-view
change the loop SHALL navigate the season day back to the real calendar date
(scene day, slider and readouts), so a display left running for days stays
roughly in sync with local time; the Blitz view is the only exception (its
fixed storm day stays). Each stage change SHALL also dispatch a
`wiese3d:idle-stage` window event (constant `IDLE_STAGE_EVENT` in
`src/idle-events.ts`, payload: the new stage name) so an embedder can reload
its remote data at the loop's cadence.

#### Scenario: Loop starts after idle timeout

- **WHEN** no user input occurs for more than 1 minute
- **THEN** the view begins cycling the presets automatically, starting with
  the first preset after the current view

#### Scenario: Dwell respects running animations

- **WHEN** the loop reaches a preset whose animation runs longer than 20 s
  (e.g. Vogelflug)
- **THEN** the preset stays active until the animation completes and the
  remaining dwell (~20 s) has elapsed before advancing

#### Scenario: Date re-anchored on each view change

- **WHEN** the loop advances to the next camera view
- **THEN** the season day navigates back to the current calendar date
  (readout shows today) and a `wiese3d:idle-stage` event fires with the new
  stage name; only the Blitz view keeps its fixed storm day

### Requirement: Idle loop stops on user input

Any user input (pointer, touch, keyboard, preset or control interaction)
SHALL immediately stop the idle loop and reset its idle timer, and the view
SHALL return to the start view at the Tafel preset. The fly-back to Tafel is
a camera-view change: it SHALL re-anchor the season day to the real calendar
date as well, so an interruption during/after the Blitz view cannot leave the
fixed storm day behind.

#### Scenario: Input interrupts the loop

- **WHEN** the user touches, moves or clicks anything while the loop is
  cycling
- **THEN** the loop stops immediately, the camera flies to the Tafel preset
  and the season day navigates back to the current calendar date

#### Scenario: Idle timer resets on input

- **WHEN** any user input occurs at any time
- **THEN** the idle timer restarts from zero, so the loop only begins again
  after another full idle period
