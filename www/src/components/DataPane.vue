<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { fetchSeries, todayIso, isoShift, type ChannelSeries, type ChannelKey } from '../api';
import { IDLE_STAGE_EVENT } from '../../../orchard/src/idle-events';
import { useZoom } from '../store';
import SeriesCard from './SeriesCard.vue';
import LightCard from './LightCard.vue';
import MapCard from './MapCard.vue';

const loading = ref(true);
const error = ref<string | null>(null);
const series = ref<Partial<Record<ChannelKey, ChannelSeries>>>({});
const hourly = ref<Partial<Record<ChannelKey, ChannelSeries>>>({});

const CARD_ORDER: ChannelKey[] = ['co2', 'temperature', 'humidity', 'solar', 'wind'];

/** Load (or reload) the daily series. The first attempt decides whether the
 *  pane shows its error message; once data is on screen, a failed refresh
 *  keeps the previous block and only logs — the next idle tick retries. */
async function loadDaily(): Promise<void> {
  try {
    const data = await fetchSeries();
    series.value = data.channels;
    error.value = null;
  } catch (e) {
    if (Object.keys(series.value).length === 0) {
      error.value =
        'Sensorwerte nicht erreichbar. Läuft der PHP-Sensorserver? ' +
        '(Entwicklung: `php -S 127.0.0.1:9000 -t ../orchard/public/php ../orchard/public/php/router.php`)';
      console.error(e);
    } else {
      console.warn('Update der Sensorwerte fehlgeschlagen — zeige die letzten Messwerte weiter.', e);
    }
  } finally {
    loading.value = false;
  }
}

/** Idle-loop tick: reload the daily series (plus the hourly window when the
 *  7-day zoom is active) so the page stays roughly in sync with the current
 *  measurements while it runs for days on end. */
async function refreshAll(): Promise<void> {
  console.log('Refreshing all series'); 
  await loadDaily();
  if (zoom.zoomed) await loadHourly();
}

onMounted(() => {
  void loadDaily();
  // the scene's idle loop announces every camera-view change; refetching on
  // it keeps the dashboard current without a page reload. Registered on a
  // window handler once (useZoom state is stable), torn down on unmount.
  window.addEventListener(IDLE_STAGE_EVENT, refreshAll);
});

onBeforeUnmount(() => {
  window.removeEventListener(IDLE_STAGE_EVENT, refreshAll);
});

const got = (k: ChannelKey) => series.value[k]?.days ?? [];
const gotH = (k: ChannelKey) => hourly.value[k]?.days ?? [];

const zoom = useZoom();

/** hourly series for the 7-day window; an empty result falls back to the
 *  daily rows (windowPoints handles both) */
async function loadHourly(): Promise<void> {
  try {
    const to = todayIso();
    const from = isoShift(to, -6);
    const data = await fetchSeries({ res: 'hourly', from, to });
    hourly.value = data.channels;
  } catch (e) {
    console.error('Stundenwerte nicht erreichbar — 7-Tage-Ansicht nutzt Tageswerte.', e);
    hourly.value = {};
  }
}

watch(
  () => zoom.zoomed,
  (z) => {
    if (z) void loadHourly();
  },
);

/** short source codes for the mobile card subtitles … */
const SHORT: Partial<Record<ChannelKey, string>> = {
  co2: 'ICOS/CO₂',
  temperature: 'DWD/Temp',
  humidity: 'DWD/Feuchte',
  solar: 'City/Solar',
  wind: 'DWD/Wind',
  soilMoist: 'City/Boden',
};

/** … and the matching full descriptions, one paragraph per card below the
 *  data pane on mobile (same order as the cards) */
const DESCS: Array<{ short: string; full: string }> = [
  { short: 'ICOS/CO₂', full: 'ICOS Atmosphärenstation AS_KIT (KIT), Karlsruhe — CO₂-Konzentration in ppm' },
  { short: 'DWD/Temp', full: 'DWD Klimastation Rheinstetten — Lufttemperatur in °C' },
  { short: 'DWD/Feuchte', full: 'DWD Klimastation Rheinstetten — relative Luftfeuchte in %' },
  { short: 'City/Solar', full: 'SensorCity 116 Breite Straße (212 m N), Stadt Karlsruhe — Solar in W/m²' },
  { short: 'DWD/Wind', full: 'DWD Klimastation Rheinstetten (FF_10) — Wind in m/s' },
  { short: 'City/Boden', full: 'SensorCity 002 Hohenzollernstraße (457 m N), Stadt Karlsruhe — Bodenfeuchte in % und Bodentemperatur in °C' },
  { short: 'Wiese/Licht', full: 'Wiese2 (eigene Wiese) — gemessene Lichtintensität (0–255) und Lichtfarbe; ohne frische Messwerte (über einen Monat) Demo-Daten' },
];
</script>

<template>
  <aside class="data-pane" aria-label="Messwerte">
    <div v-if="loading" class="data-loading">Messwerte werden geladen …</div>
    <div v-else-if="error" class="data-error">{{ error }}</div>

    <template v-else>
      <SeriesCard
        title="CO₂"
        :subtitle="series.co2?.source ?? ''"
        :short="SHORT.co2"
        unit="ppm"
        :days="got('co2')"
        :hourly="gotH('co2')"
        color="#6b6428"
        :decimals="0"
      />
      <SeriesCard
        title="Lufttemperatur"
        :subtitle="series.temperature?.source ?? ''"
        :short="SHORT.temperature"
        unit="°C"
        :days="got('temperature')"
        :hourly="gotH('temperature')"
        color="#c23a2b"
      />
      <SeriesCard
        title="Luftfeuchte"
        :subtitle="series.humidity?.source ?? ''"
        :short="SHORT.humidity"
        unit="%"
        :days="got('humidity')"
        :hourly="gotH('humidity')"
        color="#3f6fa8"
        :decimals="0"
      />
      <SeriesCard
        title="Solar"
        :subtitle="series.solar?.source ?? ''"
        :short="SHORT.solar"
        unit="W/m²"
        :days="got('solar')"
        :hourly="gotH('solar')"
        color="#d9a410"
        :decimals="0"
      />
      <SeriesCard
        title="Wind"
        :subtitle="series.wind?.source ?? ''"
        :short="SHORT.wind"
        unit="m/s"
        :days="got('wind')"
        :hourly="gotH('wind')"
        color="#4a7a5f"
      />
      <SeriesCard
        title="Boden"
        :subtitle="series.soilMoist?.source ?? ''"
        :short="SHORT.soilMoist"
        unit="%"
        label="Bodenfeuchte"
        :days="got('soilMoist')"
        :hourly="gotH('soilMoist')"
        color="#5b7fb5"
        :secondary="{
          days: got('soilTemp'),
          hourly: gotH('soilTemp'),
          unit: '°C',
          color: '#c97b3d',
          label: 'Bodentemperatur',
        }"
      />
      <LightCard
        short="Wiese/Licht"
        :wiese="{
          wieseLight: series.wieseLight,
          wieseR: series.wieseR,
          wieseG: series.wieseG,
          wieseB: series.wieseB,
        }"
        :wiese-h="{
          wieseLight: hourly.wieseLight,
          wieseR: hourly.wieseR,
          wieseG: hourly.wieseG,
          wieseB: hourly.wieseB,
        }"
      />
    </template>
  </aside>

  <!-- mobile-only: one description paragraph per card below the data pane
       (multi-root: becomes a sibling of the aside inside the tab wrapper) -->
  <div v-if="!loading && !error" class="data-descs" aria-label="Quellen-Beschreibungen">
    <p v-for="d in DESCS" :key="d.short">
      <b>{{ d.short }}</b>
      <span>{{ d.full }}</span>
    </p>
  </div>

  <!-- map card: after the descriptions on mobile (DOM order in the
       scrolling tab pane); on desktop the grid lifts it next to the photo
       streak (see .map-card rules in styles.css) -->
  <MapCard class="map-card" />
</template>
