# Spec Delta

## MODIFIED Requirements

### Requirement: Data pane cards

The data pane SHALL show seven cards, in this order: CO₂, Lufttemperatur,
Luftfeuchte, Solar, Wind, Boden, Licht & Lichtfarbe. The first six SHALL
render real measurements fetched from the PHP sensor endpoint; each shows a
curve over the data range, a red cursor at the global day and the value at
that day (or "—" where no data exists). The Licht & Lichtfarbe card's
rendering is specified in the Licht card requirements. Card subtitles name
the measuring source delivered by the endpoint.

#### Scenario: Cursor follows the day

- **WHEN** the global day changes to 105
- **THEN** every card's cursor moves to mid-April and the value readouts
  show that day's measured values (the dummy card: its synthetic values)

#### Scenario: Real data with sources

- **WHEN** the page loads with the pipeline database populated
- **THEN** the six real cards render curves from the endpoint (CO₂/temp/hum/
  wind from the Referenz sensor, solar from SensorCity 116, soil from
  SensorCity 002) and each card names its source station

#### Scenario: Series refresh on idle stage changes

- **WHEN** the embedded scene's idle loop advances a camera view and
  dispatches `wiese3d:idle-stage` (the season day is re-anchored to the real
  date on each change, except the Blitz view)
- **THEN** the data pane reloads the daily series without a page reload —
  including the hourly window when the 7-day zoom is active — so a display
  left running for days keeps following the current measurements; a failed
  refresh keeps the previously loaded data on screen
