import * as THREE from 'three';
import { createTerrain, getHeightSampler } from './terrain';
import { createCameraRig, logPose } from './camera';
import { createOrchard, type Orchard } from './trees';
import { nearestSeason, snowAmount } from './seasons';
import { createStructures } from './structures';
import { createGrass, type Grass } from './grass';
import { createBuildings } from './buildings';
import { createThicket } from './thicket';
import { createStueckle } from './stueckle';
import { createPanel, utm32 } from './panel';
import { createLochstein } from './lochstein';
import { createSky, type Sky } from './sky';
import site from './site';
import { createComparePanel } from './compare';
import { createBirdFlight } from './flight';
import { createCameraUI } from './cameraui';
import { createCat, type Cat } from './cat';
import { createSparks, type Sparks } from './sparks';
import { CONFIG, type SkyCondition } from './config';
import { IDLE_STAGE_EVENT, type IdleStageDetail } from './idle-events';
import { sceneRng } from './rng';

function monthDay(day: number): string {
  const { MONTHS, MONTH_LENGTHS } = CONFIG.UI;
  let m = 0;
  let d = day;
  while (d >= MONTH_LENGTHS[m]) {
    d -= MONTH_LENGTHS[m];
    m++;
  }
  return `${MONTHS[m]} ${d + 1}`;
}

/** month index (0 = Jan) for a season day — mirrors monthDay's split */
function monthIndex(day: number): number {
  const { MONTH_LENGTHS } = CONFIG.UI;
  let m = 0;
  let d = day;
  while (m < 11 && d >= MONTH_LENGTHS[m]) {
    d -= MONTH_LENGTHS[m];
    m++;
  }
  return m;
}

/** sky condition preset for a season day (CONFIG.SKY.MONTH_CONDITIONS) */
function skyForDay(day: number): string {
  const cond = CONFIG.SKY.MONTH_CONDITIONS[monthIndex(Math.max(0, Math.min(364, day)))];
  return CONFIG.SKY.CONDITIONS[cond as keyof typeof CONFIG.SKY.CONDITIONS] ? cond : CONFIG.SKY.DEFAULT_CONDITION;
}

/** day-of-year of the real calendar date (Jan 1 = 1) */
function todayDay(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  return Math.floor((now.getTime() - start.getTime()) / 86400000);
}

/** season day of the configured lightning strike day closest to the real
 *  calendar date — its month must be `gewitter` (Blitz preset). Distance
 *  wraps over the year seam; null if no strike day qualifies. */
function nearestStrikeDay(): number | null {
  const yearDays = CONFIG.SUN.YEAR_DAYS;
  const today = todayDay();
  let best: number | null = null;
  let bestDist = Infinity;
  for (const d of CONFIG.SPARKS.STRIKE_DAYS as number[]) {
    if (CONFIG.SKY.MONTH_CONDITIONS[monthIndex(d)] !== 'gewitter') continue;
    const dist = Math.min(Math.abs(d - today), yearDays - Math.abs(d - today));
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

/** Handle returned to an embedder (the www dashboard). `scene3` is a live
 *  getter — the underlying window.__scene3 object is replaced (spread) as
 *  scene parts finish loading, so always read it fresh. */
export type OrchardController = {
  setDay(day: number): void;
  onDay(fn: (day: number) => void): () => void;
  /** performance toggles (CONFIG.PERFORMANCE defaults) — runtime switches
   *  without reload; initial state readable for dashboard UI wiring */
  setGrass(enabled: boolean): void;
  setTreeWind(enabled: boolean): Promise<void>;
  get grass(): boolean;
  get treeWind(): boolean;
  rig: import('./camera').CameraRig;
  scene3: Record<string, unknown>;
};

/**
 * Build the orchard scene into `host` (standalone: null → document.body).
 *
 * embed mode mounts into the given container with its OWN in-scene chrome
 * (preset buttons, day slider + readout, sky dropdown, cat toggle, compass)
 * positioned absolutely inside the host; the standalone fixed chrome
 * (compare panel, Kamera panel, footer) is skipped. The standalone path is
 * byte-for-byte the old behaviour: chrome comes from index.html, canvas is
 * appended to document.body and sized to the window.
 */
export async function mountOrchard(
  host: HTMLElement | null,
  opts: { embed?: boolean } = {},
): Promise<OrchardController> {
  const embed = opts.embed === true;
  const root: HTMLElement = host ?? document.body;

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const initialW = embed ? root.clientWidth : window.innerWidth;
  const initialH = embed ? root.clientHeight : window.innerHeight;
  renderer.setSize(initialW, initialH);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  root.appendChild(renderer.domElement);
  if (embed) {
    // the pane keeps its own layout; the canvas fills it absolutely
    renderer.domElement.style.cssText = 'position:absolute;inset:0;display:block;';
  }

  const scene = new THREE.Scene();
  // sky/fog colour starts at the default sky condition's fog value
  const skyColor = new THREE.Color(CONFIG.SKY.CONDITIONS[CONFIG.SKY.DEFAULT_CONDITION].FOG);
  scene.background = skyColor;
  scene.fog = new THREE.Fog(skyColor, CONFIG.SCENE.FOG_NEAR, CONFIG.SCENE.FOG_FAR);

  // active sky condition (CONFIG.SKY.CONDITIONS) — its light factors scale
  // the seasonal light bases so dark clouds come with dimmed lights
  let skyConditionKey: string = CONFIG.SKY.DEFAULT_CONDITION;

  // soft overcast lighting; the sun's midday elevation follows the season
  const hemi = new THREE.HemisphereLight(
    CONFIG.SCENE.HEMI.SKY,
    CONFIG.SCENE.HEMI.GROUND,
    CONFIG.SCENE.HEMI.INTENSITY,
  );
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(CONFIG.SUN.COLOR, CONFIG.SUN.BASE_INTENSITY);
  sun.castShadow = true;
  sun.shadow.mapSize.set(CONFIG.SUN.SHADOW.MAP_SIZE, CONFIG.SUN.SHADOW.MAP_SIZE);
  sun.shadow.camera.left = -CONFIG.SUN.SHADOW.EXTENT;
  sun.shadow.camera.right = CONFIG.SUN.SHADOW.EXTENT;
  sun.shadow.camera.top = CONFIG.SUN.SHADOW.EXTENT;
  sun.shadow.camera.bottom = -CONFIG.SUN.SHADOW.EXTENT;
  sun.shadow.camera.near = CONFIG.SUN.SHADOW.NEAR;
  sun.shadow.camera.far = CONFIG.SUN.SHADOW.FAR;
  sun.shadow.bias = CONFIG.SUN.SHADOW.BIAS;
  scene.add(sun);
  scene.add(sun.target);

  // Midday sun over the orchard (lat ~49 N): azimuth due south (+z), the
  // elevation follows the solar declination of the day — high in summer,
  // low in winter, so the generated trees' shadows lengthen and swing with
  // the season instead of the baked-in DOP shadows.
  function updateSun(day: number): void {
    const lat = CONFIG.SUN.LATITUDE_DEG;
    const decl =
      CONFIG.SUN.DECL_OBLIQUITY_DEG *
      Math.sin((2 * Math.PI * (day + CONFIG.SUN.DECL_PHASE_DAYS)) / CONFIG.SUN.YEAR_DAYS); // deg
    const alt = ((90 - lat + decl) * Math.PI) / 180; // rad above horizon
    const [cx, cy, cz] = CONFIG.SUN.ANCHOR; // orchard centre
    const R = CONFIG.SUN.ORBIT_R;
    sun.position.set(cx, cy + Math.sin(alt) * R, cz + Math.cos(alt) * R);
    sun.target.position.set(cx, cy, cz);
    sun.intensity =
      (CONFIG.SUN.INTENSITY_BASE + CONFIG.SUN.INTENSITY_AMP * Math.sin(alt)) *
      (CONFIG.SKY.CONDITIONS as Record<string, SkyCondition>)[skyConditionKey]
        .SUN_FACTOR;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const ambient = new THREE.AmbientLight(CONFIG.SCENE.AMBIENT.COLOR, CONFIG.SCENE.AMBIENT.INTENSITY);
  scene.add(ambient);

  // ------------------------------------------------------------------
  // chrome resolution — standalone reads the fixed elements from
  // index.html; embed builds an in-scene panel inside the host (the ids
  // keep the capture-ready verification waits working: #dayofyear,
  // #seasonvalue, #treeprogress are unique per page since www has none).
  let seasonInput: HTMLInputElement | null = null;
  let seasonValue: HTMLElement | null = null;
  let seasonPanel: HTMLElement | null = null;
  let progressEl: HTMLElement | null = null;
  let presetsEl: HTMLElement | null = null;

  if (embed) {
    if (!document.getElementById('w3d-embed-styles')) {
      const st = document.createElement('style');
      st.id = 'w3d-embed-styles';
      st.textContent = [
        '.w3d-panel{position:absolute;top:10px;right:10px;z-index:10;display:flex;',
        'flex-direction:column;align-items:flex-end;gap:8px;font:13px system-ui,sans-serif;',
        'color:#eef2f5;pointer-events:none;max-width:calc(100% - 20px);}',
        '.w3d-panel>*{pointer-events:auto;}',
        '.w3d-presets{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;}',
        '.w3d-presets button{font:13px system-ui,sans-serif;padding:6px 12px;',
        'border:1px solid rgba(255,255,255,.25);border-radius:6px;',
        'background:rgba(20,24,28,.65);color:#eef2f5;cursor:pointer;}',
        '.w3d-presets button:hover{background:rgba(50,60,70,.75);}',
        '.w3d-presets button.active{background:rgba(154,201,94,.55);}',
        '.w3d-season{display:flex;align-items:center;gap:8px;padding:6px 12px;',
        'border:1px solid rgba(255,255,255,.25);border-radius:6px;background:rgba(20,24,28,.65);}',
        ".w3d-season input[type='range']{width:160px;accent-color:#9ac95e;}",
        '.w3d-season .value{width:232px;white-space:nowrap;overflow:hidden;',
        'font-variant-numeric:tabular-nums;text-align:right;}',
        '.w3d-progress{font-size:11px;color:rgba(255,255,255,.75);',
        'background:rgba(0,0,0,.45);padding:3px 8px;border-radius:6px;}',
        // small canvases (mobile tab view): HUD spans the pane width and
        // wraps instead of overflowing over everything
        '@media (max-width:560px){.w3d-panel{top:6px;right:6px;left:6px;',
        'max-width:none;align-items:stretch;}.w3d-presets{justify-content:center;}',
        '.w3d-presets button{padding:5px 8px;font-size:12px;}',
        '.w3d-season{flex-wrap:wrap;justify-content:center;}',
        ".w3d-season input[type='range']{width:min(160px,40vw);}",
        '.w3d-season .value{width:auto;max-width:46vw;font-size:12px;}',
        // close the small-canvas media query, then: tablet/phone
        // (<=1023px, incl. iPad Mini portrait) — the www header already
        // carries the day slider, so drop the duplicated in-scene
        // season slider and tree status there too; the cat is triggered
        // solely by the "Katze folgen" preset
        '}',
        '@media (max-width:1023px){.w3d-season,.w3d-progress{display:none !important;}}',
      ].join('');
      document.head.appendChild(st);
    }
    const panel = document.createElement('div');
    panel.className = 'w3d-panel';
    const presetsRow = document.createElement('div');
    presetsRow.className = 'w3d-presets';
    panel.appendChild(presetsRow);
    const seasonRow = document.createElement('div');
    seasonRow.className = 'w3d-season';
    const dayLabel = document.createElement('label');
    dayLabel.htmlFor = 'dayofyear';
    dayLabel.textContent = 'Tag';
    seasonInput = document.createElement('input');
    seasonInput.type = 'range';
    seasonInput.min = '0';
    seasonInput.max = '364';
    seasonInput.step = '1';
    seasonInput.value = '190';
    seasonInput.id = 'dayofyear';
    seasonInput.title = 'Jahreszeit (Tag des Jahres)';
    seasonValue = document.createElement('span');
    seasonValue.className = 'value';
    seasonValue.id = 'seasonvalue';
    seasonValue.textContent = 'Tag 190';
    seasonRow.append(dayLabel, seasonInput, seasonValue);
    panel.appendChild(seasonRow);
    progressEl = document.createElement('div');
    progressEl.className = 'w3d-progress';
    progressEl.id = 'treeprogress';
    panel.appendChild(progressEl);
    root.appendChild(panel);
    // no in-scene controls row in the embed: the www dashboard already
    // drives the weather from the global date and triggers the cat via the
    // "Katze" preset — a sky select / cat checkbox would duplicate both.
    // seasonPanel stays null so the standalone-only blocks below are skipped
    presetsEl = presetsRow;
  } else {
    seasonInput = document.getElementById('dayofyear') as HTMLInputElement | null;
    seasonValue = document.getElementById('seasonvalue');
    seasonPanel = document.getElementById('season');
    progressEl = document.getElementById('treeprogress');
    presetsEl = document.getElementById('presets');
  }

  const rig = createCameraRig(renderer.domElement, initialW / initialH, presetsEl);
  // camera-pose console log on every orbit gesture end (presets + Kamera
  // panel log from their own apply paths)
  rig.controls.addEventListener('end', () => logPose(rig, ' orbit'));
  // debug/testing hook: lets tooling move the camera programmatically
  (window as unknown as Record<string, unknown>).__rig = rig;

  const terrain = await createTerrain();
  scene.add(terrain.mesh);
  terrain.mesh.receiveShadow = true;

  // lightning strikes (sparks.ts): day-gated scheduler + 200 ms bolt —
  // created after the terrain so ground heights are samplable; the day gate
  // is driven from the slider handler below and once after the initial sky
  // condition is applied
  const sparks: Sparks = createSparks(scene, await getHeightSampler());
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...((window as unknown as Record<string, unknown>).__scene3 as object), sparks };

  const sky: Sky = createSky(sceneRng());
  scene.add(sky.group);

  // Apply a sky condition everywhere at once: dome + clouds (sky), fog and
  // background colour, hemisphere/ambient levels, and the sun via updateSun.
  const applySkyCondition = (key: string): void => {
    if (!(key in CONFIG.SKY.CONDITIONS)) return;
    skyConditionKey = key;
    // sparks kill-switch: leaving 'gewitter' cancels a pending/live strike
    // (before the light levels are re-applied, so the strike restore runs
    // against the old base and is immediately overwritten here)
    sparks.setCondition(key);
    sky.setCondition(key);
    const cond = (CONFIG.SKY.CONDITIONS as Record<string, SkyCondition>)[key];
    skyColor.set(cond.FOG);
    (scene.fog as THREE.Fog).color.set(cond.FOG);
    hemi.intensity = CONFIG.SCENE.HEMI.INTENSITY * cond.HEMI_FACTOR;
    ambient.intensity = CONFIG.SCENE.AMBIENT.INTENSITY * cond.AMBIENT_FACTOR;
    updateSun(Number(seasonInput?.value ?? 190));
  };
  // debug/dashboard hook: programmatic sky control without the UI
  (window as unknown as Record<string, unknown>).__scene3 = {
    ...(window as unknown as Record<string, unknown>).__scene3 as object,
    sky: {
      setCondition: applySkyCondition,
      get condition() {
        return skyConditionKey;
      },
    },
  };
  // sky condition dropdown next to the day slider (hoisted so the season
  // handler can keep its selection in sync with the month condition)
  let skySelect: HTMLSelectElement | null = null;
  if (seasonPanel) {
    skySelect = document.createElement('select');
    skySelect.id = 'skycondition';
    skySelect.title = 'Himmelszustand';
    for (const [key, cond] of Object.entries(CONFIG.SKY.CONDITIONS)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = cond.LABEL;
      if (key === CONFIG.SKY.DEFAULT_CONDITION) opt.selected = true;
      skySelect.appendChild(opt);
    }
    const sel = skySelect;
    sel.addEventListener('change', () => applySkyCondition(sel.value));
    seasonPanel.appendChild(sel);
  }
  // initial sky = month condition of the initial day (day 190 Jul -> klar
  // standalone; the www embed sets the current date via setDay -> 'input')
  applySkyCondition(skyForDay(Number(seasonInput?.value ?? 190)));
  // sparks day gate init (design: setDay once after creation)
  sparks.setDay(Number(seasonInput?.value ?? 190));

  const thicket = await createThicket(await getHeightSampler());
  scene.add(thicket.group);
  const stueckle = await createStueckle();
  scene.add(stueckle.group);

  // the real information board at the meadow (position from CONFIG.PANEL)
  const panel = await createPanel(await getHeightSampler());
  scene.add(panel.group);
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...((window as unknown as Record<string, unknown>).__scene3 as object), panel };

  // the Lochstein artwork at the NE path junction (position/azimuth from
  // CONFIG.LOCHSTEIN), ground-set on the terrain
  const lochstein = createLochstein(await getHeightSampler());
  scene.add(lochstein.group);
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...((window as unknown as Record<string, unknown>).__scene3 as object), lochstein };

  // preset pose overrides (CONFIG-driven, replacing the generated site.json
  // vantages): drop Südende/Nordwest; "Fotostandpunkt" = the initial pose;
  // "Erhöht" = elevated vantage (CONFIG.CAMERA.PRESETS.ERHOEHT) looking down
  // at the initial view's focus. Runs before the "Tafel" registration below.
  for (const name of ['southEnd', 'nordwest', 'erhoeht', 'vergleich']) {
    rig.removePreset(name);
  }
  rig.addPreset('vergleich', CONFIG.CAMERA.START.POS, CONFIG.CAMERA.START.TARGET);
  {
    const e = CONFIG.CAMERA.PRESETS.ERHOEHT;
    const [ue, un] = utm32(e.LAT, e.LON);
    const x = ue - site.origin.utmE;
    const z = site.origin.utmN - un;
    const ground = await getHeightSampler();
    // look at the initial camera position (the Fotostandpunkt spot), so the
    // elevated view sweeps across the meadow down onto that vantage
    rig.addPreset('erhoeht', [x, ground(x, z) + e.EYE_ABOVE_GROUND, z], CONFIG.CAMERA.START.POS);
  }

  // "Tafel" preset: fly to the reading side of the board (camera on the
  // face normal, offsets from CONFIG.PANEL.VIEW) — the board is hard to
  // spot from the overview distances otherwise
  {
    const n = new THREE.Vector3(0, 0, 1).applyEuler(panel.group.rotation).normalize();
    const g = panel.group.position;
    rig.addPreset(
      'tafel',
      [g.x + n.x * CONFIG.PANEL.VIEW.DIST, g.y + CONFIG.PANEL.VIEW.EYE_H, g.z + n.z * CONFIG.PANEL.VIEW.DIST],
      [g.x, g.y + CONFIG.PANEL.BOARD_CENTRE_H, g.z],
    );

    // the app STARTS on the board: same reading-side view, but closer
    // (CONFIG.PANEL.VIEW.START_DIST) — overrides the boot pose from
    // CONFIG.CAMERA.START (which remains the "Fotostandpunkt" preset)
    rig.camera.position.set(
      g.x + n.x * CONFIG.PANEL.VIEW.START_DIST,
      g.y + CONFIG.PANEL.VIEW.EYE_H,
      g.z + n.z * CONFIG.PANEL.VIEW.START_DIST,
    );
    rig.controls.target.set(g.x, g.y + CONFIG.PANEL.BOARD_CENTRE_H, g.z);
    rig.controls.update();
    logPose(rig, ' start');

    // small warm spot on the board only — keeps the panel text readable
    // when the board sits in shade (CONFIG.PANEL.LIGHT)
    {
      const L = CONFIG.PANEL.LIGHT;
      const spot = new THREE.SpotLight(
        new THREE.Color(L.COLOR), L.INTENSITY, L.DISTANCE,
        (L.ANGLE_DEG * Math.PI) / 180, L.PENUMBRA, 2,
      );
      spot.position.set(g.x + n.x * L.OUT, g.y + L.HEIGHT, g.z + n.z * L.OUT);
      spot.target.position.set(g.x, g.y + CONFIG.PANEL.BOARD_CENTRE_H, g.z);
      scene.add(spot, spot.target);
    }
  }

  const structures = await createStructures();
  scene.add(structures.group);
  structures.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      (o as THREE.Mesh).receiveShadow = true;
    }
  });

  const grass: Grass = await createGrass(sceneRng(), { enabled: CONFIG.PERFORMANCE.GRASS });
  (window as unknown as Record<string, unknown>).__buildId = CONFIG.DEBUG.BUILD_ID;
  // mesh is null while PERFORMANCE.GRASS is off (blades are created on the
  // first runtime enable instead) — the lawn mask below is always present
  if (grass.mesh) scene.add(grass.mesh);

  // runtime performance toggles (defaults from CONFIG.PERFORMANCE). Grass:
  // blades are created/shown lazily inside grass.ts; the mask-based snow
  // gate is untouched either way. Wind: the flag is read by every tree
  // build, so a switch after generation rebuilds the season groups.
  let orchard: Orchard | null = null;
  let windEnabled: boolean = CONFIG.PERFORMANCE.TREE_WIND;
  const setGrassEnabled = (v: boolean): void => {
    grass.setBladesEnabled(v);
    if (grass.mesh && !grass.mesh.parent) scene.add(grass.mesh);
  };
  const setTreeWind = async (v: boolean): Promise<void> => {
    if (v === windEnabled) return;
    windEnabled = v;
    if (orchard) await orchard.setWind(v);
  };
  // dashboard/tooling hook following the sky-condition pattern
  (window as unknown as Record<string, unknown>).__scene3 = {
    ...((window as unknown as Record<string, unknown>).__scene3 as object),
    performance: {
      setGrass: setGrassEnabled,
      setTreeWind: setTreeWind,
      get grass() {
        return grass.bladesEnabled;
      },
      get treeWind() {
        return windEnabled;
      },
    },
  };

  const buildings = await createBuildings();
  scene.add(buildings.group);
  // debug/testing hook: direct access to the snow-driven scene parts
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...((window as unknown as Record<string, unknown>).__scene3 as object), terrain, grass, structures, buildings, thicket, stueckle };
  // hand the lawn mask to the terrain so winter snow covers exactly the
  // grass region (same cells the blades are placed on) — minus the thicket
  // strip and the Stückle garden plot: both are green in the DOP (so the
  // lawn mask includes them) but must not carry ground snow
  const lm = grass.getLawnMask();
  const cellW = (site.window.eMax - site.window.eMin) / lm.w;
  const cellD = (site.window.nMax - site.window.nMin) / lm.h;
  const EXCLUDE_POLYGONS = [CONFIG.THICKET.POLYGON, CONFIG.STUECKLE.POLYGON];
  const inExcludedPolygon = (x: number, z: number): boolean => {
    for (const poly of EXCLUDE_POLYGONS) {
      for (const [dx, dz] of [[0, 0], [cellW * 4, 0], [-cellW * 4, 0], [0, cellD * 4], [0, -cellD * 4]]) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
          if (zi > z + dz !== zj > z + dz && x + dx < ((xj - xi) * (z + dz - zi)) / (zj - zi) + xi) inside = !inside;
        }
        if (inside) return true;
      }
    }
    return false;
  };
  // RGBA so each 250 px row stays 4-byte aligned (RedFormat rows of 250 B
  // need unpackAlignment tricks); luminance replicated into all channels
  const maskData = new Uint8Array(lm.w * lm.h * 4);
  for (let gz = 0; gz < lm.h; gz++) {
    for (let gx = 0; gx < lm.w; gx++) {
      const k = gz * lm.w + gx;
      const cx = site.window.eMin - site.origin.utmE + (gx + 0.5) * cellW;
      const cz = site.origin.utmN - site.window.nMax + (gz + 0.5) * cellD;
      const v = lm.data[k] && !inExcludedPolygon(cx, cz) ? 255 : 0;
      maskData[k * 4] = v;
      maskData[k * 4 + 1] = v;
      maskData[k * 4 + 2] = v;
      maskData[k * 4 + 3] = 255;
    }
  }
  const maskTex = new THREE.DataTexture(maskData, lm.w, lm.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  maskTex.needsUpdate = true;
  terrain.setSnowMask(maskTex);

  // walking cat (hidden by default; "Katze" toggle below)
  const cat: Cat = await createCat(stueckle.fencePosts);
  scene.add(cat.group);
  scene.add(cat.stillLife);
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...((window as unknown as Record<string, unknown>).__scene3 as object), cat };

  // season UI (hidden until the orchard is ready)
  if (seasonPanel) seasonPanel.style.display = 'none';
  if (seasonValue && seasonInput) {
    const day = Number(seasonInput.value);
    seasonValue.textContent = `Tag ${day} (${monthDay(day)})`;
  }
  grass.setSeason(Number(seasonInput?.value ?? 190));
  terrain.setSnow(snowAmount(Number(seasonInput?.value ?? 190)));
  structures.setSnow(snowAmount(Number(seasonInput?.value ?? 190)));
  thicket.setSeason(Number(seasonInput?.value ?? 190));
  updateSun(Number(seasonInput?.value ?? 190));

  // standalone only: the compare panel and the Kamera panel live in the
  // fixed page chrome; embed mode renders its own in-scene controls
  if (!embed) {
    createComparePanel(renderer, rig, seasonInput);
    createCameraUI(rig);
  }

  // "Katze" toggle in the season panel (hidden default, no page reload)
  if (seasonPanel) {
    const catToggle = document.createElement('input');
    catToggle.type = 'checkbox';
    catToggle.id = 'showcat';
    catToggle.title = 'Katze zeigen';
    catToggle.checked = CONFIG.CAT.ENABLED;
    const catLabel = document.createElement('label');
    catLabel.htmlFor = 'showcat';
    catLabel.textContent = 'Katze';
    catToggle.addEventListener('change', () => {
      if (catToggle.checked) {
        // follow cam and Vogelflug are mutually exclusive; a fresh session
        // always starts with the jump from the post
        if (flight.active) flight.stop();
        startCatJump();
      } else {
        cat.setVisible(false);
        setFollow(false);
      }
    });
    seasonPanel.appendChild(catToggle);
    seasonPanel.appendChild(catLabel);
  }

  // "Katze folgen" chase cam: tracks the walking cat, cancels on user
  // interaction (same UX as the Vogelflug). Activating snaps to the pose
  // on the first frame (no lerp from wherever the camera was).
  let followActive = false;
  let followSnap = false;
  let followBtn: HTMLButtonElement | null = null;
  function setFollow(v: boolean): void {
    const on = v && cat.group.visible;
    if (on && !followActive) followSnap = true;
    followActive = on;
    if (followBtn) followBtn.classList.toggle('active', followActive);
  }
  // Katze follow and Vogelflug both drive the camera — keep them mutually
  // exclusive: enabling one fully stops the other (both the runtime paths
  // and the idle loop stages)
  function stopFollow(showNothing: boolean): void {
    if (followActive) setFollow(false);
    if (showNothing) cat.setVisible(false);
  }
  /** start a fresh cat session: always with the jump from the initial
   *  position (post top), whatever the previous patrol state was */
  function startCatJump(): void {
    cat.restart();
    cat.setVisible(true);
    setFollow(true);
  }
  if (presetsEl) {
    followBtn = document.createElement('button');
    followBtn.textContent = 'Katze';
    followBtn.dataset.preset = 'katze';
    // single cat control: shows the cat AND starts the walk AND follows it;
    // pressing again stops following and hides it (the separate "Katze"
    // checkbox stays desktop-only and is hidden on tablet/phone via CSS)
    followBtn.addEventListener('click', () => {
      const on = !followActive;
      if (flight.active) flight.stop();
      if (on) {
        startCatJump();
      } else {
        cat.setVisible(false);
        setFollow(false);
      }
    });
    presetsEl.appendChild(followBtn);
  }
  renderer.domElement.addEventListener('pointerdown', () => setFollow(false));

  // "Vogelflug": bird's-eye flight from the elevated NE tree over the
  // orchard; cancels on user interaction, hands the camera back to OrbitControls
  const flight = await createBirdFlight(rig, await getHeightSampler());
  if (presetsEl) {
    const btn = document.createElement('button');
    btn.textContent = 'Flug';
    btn.dataset.preset = 'vogelflug';
    btn.addEventListener('click', () => {
      if (flight.active) {
        flight.stop();
      } else {
        stopFollow(true);
        flight.start();
      }
    });
    presetsEl.appendChild(btn);
  }
  (window as unknown as Record<string, unknown>).__scene3 =
    { ...(window as unknown as Record<string, unknown>).__scene3 as object, flight };

  createOrchard(
    (done, total) => {
      if (progressEl) progressEl.textContent = `Bäume: ${done}/${total} …`;
    },
    { wind: windEnabled },
  ).then((o) => {
    orchard = o;
    scene.add(o.group);
    (window as unknown as Record<string, unknown>).__scene3 =
      { ...((window as unknown as Record<string, unknown>).__scene3 as object), orchard: o };
    // a wind toggle racing the staggered generation: re-apply the flag
    if (o.windEnabled !== windEnabled) void o.setWind(windEnabled);
    o.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) obj.castShadow = true;
    });
    if (progressEl) {
      progressEl.textContent = `${o.treeCount} Bäume generiert (${CONFIG.SEASONS.length} Jahreszeiten-Varianten)`;
    }
    if (seasonPanel) seasonPanel.style.display = '';
    if (seasonValue && seasonInput) {
      const day = Number(seasonInput.value);
      // sync the tree season with the slider so day 0 labels "Winter"
      seasonValue.textContent = `Tag ${String(day).padStart(3, '0')} (${monthDay(day)}) · ${labelFor(o.setSeason(day))}`;
    }
  });

  function labelFor(key: string): string {
    return CONFIG.UI.SEASON_LABELS[key as keyof typeof CONFIG.UI.SEASON_LABELS] ?? 'Sommer';
  }

  // fixed-format season label (3-digit day) so the slider panel never reflows
  const seasonLabel = (day: number): string =>
    `Tag ${String(day).padStart(3, '0')} (${monthDay(day)})${orchard ? ` · ${labelFor(orchard.setSeason(day))}` : ''}`;

  // global-day subscribers (embed controller); the in-scene slider emits here
  const dayListeners = new Set<(day: number) => void>();
  seasonInput?.addEventListener('input', () => {
    const day = Number(seasonInput.value);
    grass.setSeason(day);
    terrain.setSnow(snowAmount(day));
    structures.setSnow(snowAmount(day));
    thicket.setSeason(day);
    updateSun(day);
    // sky follows the month (CONFIG.SKY.MONTH_CONDITIONS); a manual
    // dropdown choice overrides until the next day change
    if (skyConditionKey !== skyForDay(day)) {
      applySkyCondition(skyForDay(day));
    }
    if (skySelect) skySelect.value = skyConditionKey;
    // sparks day gate follows the slider (after the condition sync so a
    // condition kill lands before the gate re-arms)
    sparks.setDay(day);
    if (seasonValue) {
      seasonValue.textContent = seasonLabel(day);
    }
    for (const fn of dayListeners) fn(day);
  });

  // "Blitz" preset: jump the season day to the strike day nearest the real
  // calendar date (currently day 232, Aug 20, in the gewitter month Aug) —
  // the slider handler applies the storm sky and arms the spark gate
  function applyBlitz(): void {
    const day = nearestStrikeDay();
    if (day === null) return;
    setDayDirect(day);
  }

  /** set the season day via the slider without user input; the dispatch is
   *  deliberately untrusted so the idle timer does not count it as activity */
  function setDayDirect(day: number): void {
    if (!seasonInput) return;
    if (Number(seasonInput.value) !== day) seasonInput.value = String(day);
    seasonInput.dispatchEvent(new Event('input'));
  }

  /** navigate the season day back to the real calendar date (idle loop);
   *  the season slider takes the 0-based day index (doy − 1, matching the
   *  www store seed set via ctrl.setDay), so the readout shows today */
  function applyCurrentDate(): void {
    setDayDirect(todayDay() - 1);
  }
  if (presetsEl) {
    const btn = document.createElement('button');
    btn.textContent = 'Blitz';
    btn.dataset.preset = 'blitz';
    btn.addEventListener('click', applyBlitz);
    presetsEl.appendChild(btn);
    // Tafel first in the row: it is the initial preset (the view starts
    // on the board); the rig registers it after the site.json vantages
    const tafelBtn = presetsEl.querySelector('button[data-preset="tafel"]');
    if (tafelBtn) presetsEl.prepend(tafelBtn);
  }

  // idle demo loop (CONFIG.IDLE): after 60 s without user input the view
  // cycles the presets (incl. Katze and Flug); dwell ~20 s per preset after
  // a running animation finished; any input stops the loop, resets the
  // idle timer and flies back to the Tafel preset. Every camera-view change
  // re-anchors the season day to the real calendar date (only the Blitz
  // view keeps its fixed storm day) and dispatches IDLE_STAGE_EVENT so an
  // embedder can reload its remote data in step (www DataPane);
  // applyCurrentDate/setDayDirect keep this untrusted — moving the day is
  // not user input.
  const IDLE = CONFIG.IDLE;
  const idleStages = ['tafel', 'vergleich', 'erhoeht', 'blitz', 'katze', 'vogelflug'] as const;
  let lastInput = performance.now();
  let loopActive = false;
  let loopStage = -1; // last stage visited (reset to -1 → next loop starts at Tafel)
  let loopTimer: number | undefined;

  function runStage(name: string): void {
    switch (name) {
      case 'tafel':
        rig.applyPreset('tafel');
        break;
      case 'vergleich':
        rig.applyPreset('vergleich');
        break;
      case 'erhoeht':
        rig.applyPreset('erhoeht');
        break;
      case 'blitz':
        applyBlitz();
        break;
      case 'katze':
        if (flight.active) flight.stop();
        startCatJump();
        break;
      case 'vogelflug':
        if (!flight.active) {
          stopFollow(true);
          flight.start();
        }
        break;
    }
  }

  function loopTick(): void {
    loopStage = (loopStage + 1) % idleStages.length;
    const stage = idleStages[loopStage];
    // multi-day runs: each camera-view change brings the season back to the
    // real calendar date so scene, slider and readouts cannot drift from
    // local time; only the Blitz view holds its fixed strike day
    if (stage !== 'blitz') applyCurrentDate();
    runStage(stage);
    // announce the view change for embedders (www DataPane reloads the
    // sensor series on it, keeping the dashboard in step with the loop)
    window.dispatchEvent(
      new CustomEvent<IdleStageDetail>(IDLE_STAGE_EVENT, { detail: { stage } }),
    );
    // animated stages: the dwell only counts once the stage's animation
    // finished — Vogelflug until the flight ends, Katze until the cat's
    // patrol reaches its stop point (phase 'idle')
    const animRunning = (): boolean =>
      (stage === 'vogelflug' && flight.active) ||
      (stage === 'katze' && cat.phase !== 'idle');
    // dwell anchor: for an animated stage it re-anchors the moment the
    // animation finishes — the ~20 s are spent AFTER the animation done
    let stageStart = performance.now();
    let animWasRunning = animRunning();
    const advance = (): void => {
      const running = animRunning();
      if (running) {
        animWasRunning = true;
      } else if (animWasRunning) {
        // animation just finished: the dwell starts now
        animWasRunning = false;
        stageStart = performance.now();
      }
      if (running || performance.now() - stageStart < IDLE.DWELL_S * 1000) {
        loopTimer = window.setTimeout(advance, 500);
        return;
      }
      loopTick();
    };
    loopTimer = window.setTimeout(advance, 500);
  }

  function startLoop(): void {
    loopActive = true;
    loopTick();
  }

  function stopLoop(): void {
    loopActive = false;
    window.clearTimeout(loopTimer);
    // return the loop's scene side effects: leave the follow cam, hide the
    // cat again (its pre-loop default) and end a running Vogelflug, then
    // fly back to the info board
    if (followActive) {
      setFollow(false);
      cat.setVisible(false);
    }
    if (flight.active) flight.stop();
    rig.applyPreset('tafel');
    // the fly-back to Tafel is a camera-view change too: re-anchor the
    // season day, so leaving the loop during/after Blitz does not leave
    // the fixed storm date behind
    applyCurrentDate();
    loopStage = -1;
  }

  function onUserInput(): void {
    if (loopActive) stopLoop();
    lastInput = performance.now();
  }

  // real user gestures only (isTrusted guard keeps the embed controller's
  // programmatic setDay from resetting the idle timer)
  const trackTrusted = (e: Event): void => {
    if (e.isTrusted) onUserInput();
  };
  let lastMove = 0;
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!e.isTrusted) return;
      const now = performance.now();
      if (now - lastMove >= 1000) {
        lastMove = now;
        onUserInput();
      }
    },
    { capture: true },
  );
  window.addEventListener('pointerdown', trackTrusted, { capture: true });
  window.addEventListener('wheel', trackTrusted, { capture: true, passive: true });
  window.addEventListener('keydown', trackTrusted, { capture: true });
  seasonInput?.addEventListener('input', trackTrusted);
  if (skySelect) skySelect.addEventListener('change', trackTrusted);
  // loop driver: arm the timeout check once a second (starts only after
  // all preset buttons/handlers above exist)
  window.setInterval(() => {
    if (!loopActive && performance.now() - lastInput >= IDLE.TIMEOUT_S * 1000) {
      startLoop();
    }
  }, 1000);
  // tooling hook: drive the idle loop from verification scripts
  (window as unknown as Record<string, unknown>).__scene3 = {
    ...((window as unknown as Record<string, unknown>).__scene3 as object),
    idle: {
      start: startLoop,
      stop: stopLoop,
      /** reset the idle timer without moving the camera (tooling keepalive) */
      touch: () => {
        if (loopActive) stopLoop();
        lastInput = performance.now();
      },
      get active() {
        return loopActive;
      },
    },
  };

  // sizing: standalone follows the window; embed follows the host element
  if (embed) {
    const ro = new ResizeObserver(() => {
      const w = root.clientWidth;
      const h = root.clientHeight;
      if (w === 0 || h === 0) return;
      rig.camera.aspect = w / h;
      rig.camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(root);
  } else {
    window.addEventListener('resize', () => {
      rig.camera.aspect = window.innerWidth / window.innerHeight;
      rig.camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  }

  // Compass HUD: the needle always points toward geographic north (−z),
  // so the view orientation is verifiable in any orbit position.
  const compass = document.createElement('div');
  compass.id = 'compass';
  compass.innerHTML =
    '<svg viewBox="0 0 40 40" width="40" height="40">' +
    '<circle cx="20" cy="20" r="18" fill="rgba(0,0,0,0.45)"/>' +
    '<g id="compass-needle">' +
    '<path d="M20 5 L25 26 L20 22 L15 26 Z" fill="#e05555"/>' +
    '<text x="20" y="15" text-anchor="middle" font-size="7" font-family="sans-serif" fill="#fff">N</text></g></svg>';
  compass.style.cssText = embed
    ? 'position:absolute;left:12px;top:12px;width:40px;height:40px;z-index:20;pointer-events:none;'
    : 'position:fixed;left:12px;top:12px;width:40px;height:40px;z-index:20;pointer-events:none;';
  root.appendChild(compass);
  const needle = compass.querySelector('#compass-needle') as SVGGraphicsElement | null;
  const camDir = new THREE.Vector3();

  const clock = new THREE.Clock();
  const followBehind = new THREE.Vector3();
  const followTarget = new THREE.Vector3();
  const followCam = new THREE.Vector3();
  const camGround = await getHeightSampler();
  renderer.setAnimationLoop(() => {
    const dt = clock.getDelta();
    const t = clock.elapsedTime;
    flight.update(dt);
    cat.update(dt);
    if (followActive && cat.group.visible) {
      // chase pose: BACK metres behind (opposite the cat's heading), UP above.
      // Exponential smoothing with dt (not per-frame lerp) so convergence is
      // frame-rate independent — SwiftShader runs at a handful of fps.
      const fp = cat.followPose();
      followBehind.set(-Math.sin(fp.heading), 0, -Math.cos(fp.heading));
      followCam.copy(fp.position).addScaledVector(followBehind, CONFIG.CAT.FOLLOW.BACK);
      followCam.y += CONFIG.CAT.FOLLOW.UP;
      followTarget.copy(fp.position);
      followTarget.y += 0.3;
      if (followSnap) {
        // first frame after activation: jump straight to the pose
        rig.camera.position.copy(followCam);
        rig.controls.target.copy(followTarget);
        followSnap = false;
      } else {
        const k = 1 - Math.exp(-5 * dt);
        rig.camera.position.lerp(followCam, k);
        rig.controls.target.lerp(followTarget, Math.min(1, k * 2));
      }
    }
    rig.controls.update();
    // never see the orchard from below: keep the camera above the terrain
    // (orbit/presets/dolly can otherwise dip under the heightmap on slopes)
    const cp = rig.camera.position;
    const minY = camGround(cp.x, cp.z) + CONFIG.CAMERA.GROUND_MARGIN;
    if (cp.y < minY) cp.y = minY;
    if (needle) {
      rig.camera.getWorldDirection(camDir);
      // needle points toward geographic north (−z): rotate the tip by minus
      // the camera's Azimut — the SAME convention as the Kamera panel
      // (cameraui: 0° = north, 90° = east). Looking north → tip up,
      // east → tip left, south → tip down. The pivot (20, 20) is the dial
      // centre — a bare rotate() would orbit the needle around (0, 0).
      const az = Math.atan2(camDir.x, -camDir.z);
      needle.setAttribute('transform', `rotate(${(-az * 180) / Math.PI}, 20, 20)`);
    }
    orchard?.update(t);
    grass.update(t);
    sky.update(dt);
    sparks.update(dt);
    renderer.render(scene, rig.camera);
  });

  return {
    setDay(day: number): void {
      if (!seasonInput) return;
      const d = Math.max(0, Math.min(364, Math.round(day)));
      if (Number(seasonInput.value) === d) return;
      seasonInput.value = String(d);
      seasonInput.dispatchEvent(new Event('input'));
    },
    onDay(fn: (day: number) => void): () => void {
      dayListeners.add(fn);
      return () => dayListeners.delete(fn);
    },
    setGrass: setGrassEnabled,
    setTreeWind: setTreeWind,
    get grass() {
      return grass.bladesEnabled;
    },
    get treeWind() {
      return windEnabled;
    },
    rig,
    // live getter: __scene3 is replaced (spread) while scene parts load
    get scene3() {
      return (window as unknown as Record<string, unknown>).__scene3 as Record<string, unknown>;
    },
  };
}

// standalone entry: the orchard page (index.html) auto-mounts on load.
// The www dashboard defines VITE_WIESE_EMBED=1 so importing this module
// there does NOT start a second, body-attached scene.
if (!import.meta.env.VITE_WIESE_EMBED) {
  void mountOrchard(null, { embed: false });
}
