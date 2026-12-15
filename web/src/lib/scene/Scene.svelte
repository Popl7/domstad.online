<script lang="ts">
  import { T, useTask, useThrelte } from '@threlte/core';
  import {
    BufferAttribute, BufferGeometry, Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera,
    Raycaster, Vector2, Vector3, type Intersection,
  } from 'three';
  import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { createCityMaterial } from './cityMaterial';
  import { CROWN_SNOW, LEAVES, palette } from './palette';
  import { TileManager, type Tile } from './tiles';
  import { Environment } from './environment';
  // import { createFacadeText } from './facadeText';
  import { VehicleManager, vehicleSpan } from '../live/vehicles';
  import { liveryStyle } from '../live/livery';
  import { RouteOverlay } from './route';
  import { DisruptionLayer } from './disruptionLayer';
  import { stretches, watchDisruptions, type Stretch } from '../live/disruptions';
  import { StopLayer } from './stops';
  import { Festive } from './festive';
  import { StreetLamps } from './streetLamps';
  import { SCENE_HALF } from '../area';
  import { Fireworks } from './fireworks';
  import { DomLights } from './domLights';
  import { KingsDay } from './kingsDay';
  import { KeyControls } from './keys';
  import { NorthTurn, heading } from './compass';
  import { Flight } from './flight';
  import { reducedMotion } from '../motion';
  import { RideCamera, type SeatPose } from './ride';
  import { Pigeons } from './pigeons';
  import { SkyLink, type Cam } from '../live/sky';
  import { buildingOf } from '../live/bag';
  import { decemberLights, fireworks, kingsDay, smoke } from '../calendar';
  import {
    autoEco, currentSeason, ecoChosen, noAutoEco, initialCam, initialPick, initialSeat, initialStop, initialVehicle, photoRoofs, pickKey,
    disruptionState, DOMKERK, sceneDate, stats, ui, view, type Mode, type Seat,
  } from '../state.svelte';
  import { watchIdle } from '../idle';
  import { writeView } from '../url';
  import { world } from '../world';

  const { scene, renderer, advance } = useThrelte();

  // HOME is the Dom view (the Dom button); ?cam= only sets where the camera starts
  const HOME = { pos: new Vector3(-620, 560, 820), target: new Vector3(-150, 0, 60) };
  const START = { pos: HOME.pos.clone(), target: HOME.target.clone() };
  const camFromUrl = initialCam?.length === 5 && initialCam.every(Number.isFinite);
  if (camFromUrl && initialCam) {
    START.pos.set(initialCam[0], initialCam[1], initialCam[2]);
    START.target.set(initialCam[3], 0, initialCam[4]);
  }
  const camera = new PerspectiveCamera(38, 1, 4, 30000);
  camera.position.copy(START.pos);

  const controls = new MapControls(camera, renderer.domElement);
  controls.target.copy(START.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;
  controls.minDistance = 35;
  controls.maxDistance = 7000;
  controls.maxPolarAngle = (78 * Math.PI) / 180;
  controls.zoomToCursor = true;
  const north = new NorthTurn();
  const flight = new Flight();
  controls.addEventListener('start', () => { ui.follow = false; north.stop(); flight.stop(); }); // a drag takes over
  const keys = new KeyControls(camera, controls);
  world.north = () => { flight.stop(); north.start(); };
  const ride = new RideCamera(camera, controls, renderer.domElement);

  const { material: cityMat, depth: cityDepth, uniforms } = createCityMaterial();
  const tiles = new TileManager(cityMat, cityDepth);
  const canvasSize = new Vector2();
  const vehicles = new VehicleManager();
  const env = new Environment(scene);
  const DEBUG = new URLSearchParams(location.search).get('debug');
  if (DEBUG) Object.assign(window, { __u: { scene, camera, controls, env, tiles, vehicles, renderer, ui, stats } });
  // Disabled: the 'DEVS PLZ INFI' window letters (facadeText.ts). Re-enable the four commented facadeText lines.
  // const facadeText = createFacadeText();
  const route = new RouteOverlay();
  scene.add(tiles.group, vehicles.group, /* facadeText.mesh, */ route.group);
  // NS disruptions: the affected track glows; rebuilt when the list or the timetable changes
  const disruptionLayer = new DisruptionLayer();
  scene.add(disruptionLayer.group);
  let disruptionStretches: Stretch[] = [];
  let builtFor: { list: unknown; net: unknown } = { list: null, net: null };
  function updateDisruptions() {
    const list = disruptionState.list, net = vehicles.network;
    if (list === builtFor.list && net === builtFor.net) return;
    builtFor = { list, net };
    disruptionStretches = net ? stretches(net, list) : [];
    disruptionLayer.set(disruptionStretches);
    disruptionState.onMap = [...new Set(disruptionStretches.map((st) => st.id))];
  }
  world.vehicles = vehicles;

  // stop and station signs; their departure boards open in the HUD
  const stopLayer = new StopLayer();
  scene.add(stopLayer.group);
  world.stop = (key) => stopLayer.byKey(key);

  // December: canal lights, the Neude Christmas tree, more windows lit
  const festive = new Festive((x, z) => vehicles.ground(x, z), () => vehicles.groundReady());
  scene.add(festive.group);
  // street lamps: posts close by, lit after dark
  const lamps = new StreetLamps((x, z) => vehicles.ground(x, z), () => vehicles.groundReady());
  scene.add(lamps.group);
  const drawSize = new Vector2();
  let festiveTime = 0;
  // New Year's Eve: fireworks from the streets, smoke hanging over the city after midnight
  const fw = new Fireworks();
  scene.add(fw.group);
  const SMOKE = new Color('#3a3637');
  // the Dom tower lit at night
  const domLights = new DomLights(uniforms.uDomFlood.value);
  scene.add(domLights.group);
  // King's Day: bunting across the canals, the flag on the Dom
  const kings = new KingsDay((x, z) => vehicles.ground(x, z), () => vehicles.groundReady());
  scene.add(kings.group);
  // other visitors, as pigeons circling the Dom (not in eco mode, nor while the tab is hidden or idle)
  const sky = new SkyLink();
  const pigeons = new Pigeons();
  scene.add(pigeons.mesh);
  let tabVisible = !document.hidden;
  const onVisibility = () => (tabVisible = !document.hidden);
  const myCam: Cam = [0, 0, 0, 0, 0];
  vehicles.onNetwork = () => {
    stopLayer.setGroups(vehicles.network?.stopGroups ?? [], (x, z) => vehicles.ground(x, z));
    fw.setLines(vehicles.network?.lines ?? []);
    resolveStop();
  };

  // eco mode: no sun shadows (three.js switches the shaders when the light stops casting), slower polling;
  // Eco 2 also: detailed tiles only close by, no headlight beams, street lamps without posts (the fog and the
  // fireworks are in the frame loop). The frame cap is in the frame loop, the resolution and anti-aliasing in App.svelte.
  $effect(() => {
    env.sun.castShadow = !ui.eco && DEBUG !== 'noshadow';
    vehicles.setEco(ui.eco > 0);
    vehicles.lights.setBeams(ui.eco < 2);
    tiles.lean = ui.eco >= 2;
    lamps.setLean(ui.eco >= 2);
    if (!tiles.lean) tiles.far = Infinity;
    envTimer = 0; // the fog now
  });
  // idle (no input for a while): no polling
  $effect(() => vehicles.setIdle(stats.idle));

  // A slow device switches eco mode on by itself: once the city has loaded, the times between rendered
  // frames over AUTO_ECO_S seconds are measured; a median under AUTO_ECO_FPS turns Eco on. Then Eco is
  // measured the same way, and a median under AUTO_ECO2_FPS (of its 30) turns Eco 2 on. Not when an eco
  // level was ever chosen in this browser or by the address (that choice stands); once per visit. A level
  // found earlier is remembered for a week (state.svelte.ts): the visit opens at it and measures from there.
  const AUTO_ECO_S = 8, AUTO_ECO_FPS = 25, AUTO_ECO2_FPS = 20, AUTO_ECO_WARMUP_S = 2;
  let autoEcoDone = ui.eco >= 2 || ecoChosen();
  let autoEcoT = 0;
  const frameTimes: number[] = [];
  function measureFrame(dt: number) {
    if (autoEcoDone) return;
    if (ecoChosen()) { autoEcoDone = true; return; }
    // only a visible tab with the city in, and not across a pause (a hidden tab, a stalled frame)
    if (!tabVisible || stats.tilesLoaded === 0 || stats.tilesLoading > 0 || dt > 0.5) {
      autoEcoT = 0;
      frameTimes.length = 0;
      return;
    }
    autoEcoT += dt;
    if (autoEcoT < AUTO_ECO_WARMUP_S) return;
    frameTimes.push(dt);
    if (autoEcoT < AUTO_ECO_WARMUP_S + AUTO_ECO_S) return;
    const median = frameTimes.sort((a, b) => a - b)[frameTimes.length >> 1];
    const fps = Math.round(1 / median);
    autoEcoT = 0;
    frameTimes.length = 0;
    if (ui.eco === 0 && fps < AUTO_ECO_FPS) { autoEco(1, fps); return; } // measure Eco next
    if (ui.eco === 0) noAutoEco(); // fast enough at full quality
    if (ui.eco === 1 && fps < AUTO_ECO2_FPS) autoEco(2, fps);
    autoEcoDone = true;
  }

  // palette follows the season selection
  $effect(() => {
    const cols = palette(currentSeason());
    uniforms.uPalette.value.forEach((c, k) => c.copy(cols[k]));
    uniforms.uPhotoRoof.value = photoRoofs && currentSeason() !== 'snow' ? 1 : 0; // snow still covers them
    uniforms.uBare.value = 1 - LEAVES[currentSeason()]; // thin or leafless crowns: you see through them
    uniforms.uSnowTop.value = currentSeason() === 'snow' ? 1 : 0;
    uniforms.uAutumn.value = currentSeason() === 'autumn' ? 1 : 0;
    uniforms.uCrownSnow.value.copy(CROWN_SNOW);
  });

  // the Domkerk's nave, as it stood until 1674: its mesh, and the trees where it stood hidden
  $effect(() => {
    tiles.setNave(ui.nave);
    uniforms.uNave.value = ui.nave ? 1 : 0;
    const s = untrack(() => ui.selection);
    if (!ui.nave && s?.kind === 'building' && s.id === DOMKERK.nave) ui.selection = null;
  });

  // ---------------------------------------------------------------- selection highlight
  const hlMat = new MeshBasicMaterial({
    color: '#ffe066', transparent: true, opacity: 0.55, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  let highlight: Mesh | undefined;
  // the selected building or tree, highlighted on whichever of its tile's meshes is drawn: the
  // detailed and the far mesh swap as the camera moves, and a shared link's tile may not be loaded yet
  let hlWant: { tile: Tile; mid: number } | null = null;
  let hlSrc: Mesh | undefined;
  function clearHighlight() {
    hlSrc = undefined;
    if (!highlight) return;
    scene.remove(highlight);
    highlight.geometry.dispose();
    highlight = undefined;
  }
  /** Highlights feature `id` of a tile mesh; returns its centre, or null if the mesh doesn't have it
   *  (low trees are left out of the far mesh). */
  function highlightBuilding(src: Mesh, id: number): Vector3 | null {
    clearHighlight();
    hlSrc = src;
    const g = src.geometry as BufferGeometry;
    const attr = g.getAttribute('_attr') as BufferAttribute;
    const pos = g.getAttribute('position') as BufferAttribute;
    const idx = g.getIndex()!;
    const out: number[] = [];
    const lo = new Vector3(Infinity, Infinity, Infinity), hi = new Vector3(-Infinity, -Infinity, -Infinity), p = new Vector3();
    for (let k = 0; k < idx.count; k += 3) {
      const a = idx.getX(k);
      if (attr.getZ(a) + attr.getW(a) * 256 !== id) continue;
      out.push(a, idx.getX(k + 1), idx.getX(k + 2));
      p.fromBufferAttribute(pos, a);
      lo.min(p);
      hi.max(p);
    }
    const hg = new BufferGeometry();
    hg.setAttribute('position', g.getAttribute('position'));
    hg.setIndex(out);
    highlight = new Mesh(hg, hlMat);
    highlight.matrixAutoUpdate = false;
    highlight.matrix.copy(src.matrix);
    highlight.renderOrder = 2;
    scene.add(highlight);
    return out.length ? lo.add(hi).multiplyScalar(0.5).applyMatrix4(src.matrix) : null;
  }
  $effect(() => {
    if (ui.selection?.kind !== 'building' && ui.selection?.kind !== 'tree') { hlWant = null; clearHighlight(); }
  });
  /** Every frame: (re)draw the highlight on the shown mesh, and fly to a shared link's building or tree. */
  function updateHighlight() {
    if (!hlWant) return;
    const m = tiles.shownMesh(hlWant.tile, hlWant.mid);
    if (!m || m === hlSrc) return;
    const centre = highlightBuilding(m, hlWant.mid);
    if (!flyToPick) return;
    // no camera in the link: look at it, or first at its tile, so the detailed mesh loads
    const p = centre ?? new Vector3(hlWant.tile.x, 0, hlWant.tile.z);
    controls.target.copy(p);
    camera.position.set(p.x - 110, p.y + 150, p.z + 140);
    if (centre) flyToPick = false;
  }

  function select(tile: Tile, mid: number, info: (string | number | null)[]) {
    const name = `${tile.i}_${tile.j}`;
    if (info[0] === 't') {
      const area = typeof info[6] === 'number' ? tiles.areas[info[6]] : undefined;
      ui.selection = { kind: 'tree', tile: name, mid, nr: info[1] as number | null, year: info[2] as number | null,
        height: info[3] as number, species: info[4] as string | null, sci: (info[5] ?? null) as string | null,
        buurt: area?.[0] ?? null, wijk: area?.[1] ?? null };
    } else {
      ui.selection = { kind: 'building', tile: name, mid, id: info[0] as string, year: info[1] as number | null,
        height: info[2] as number, roof: info[3] as string | null };
    }
  }

  // ---------------------------------------------------------------- picking
  /** Is this hit drawn? The trees where the nave stood (classes 24-26) are left out by the shader while it is shown. */
  function drawn(h: Intersection) {
    if (!ui.nave || !h.face) return true;
    const attr = (h.object as Mesh).geometry.getAttribute('_attr') as BufferAttribute | undefined;
    const cls = attr?.getX(h.face.a) ?? 0;
    return cls < 24 || cls > 26;
  }
  const ray = new Raycaster();
  const ndc = new Vector2();
  let down: { x: number; y: number } | null = null;
  function onDown(e: PointerEvent) { down = { x: e.clientX, y: e.clientY }; }
  async function onUp(e: PointerEvent) {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    down = null;
    if (ride.active) return; // riding along, a click (or a drag) only looks around
    pendingVid = null; // a click of your own wins over the shared link
    pendingPick = null;
    pendingStop = null;
    flyToPick = false;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const vehicleMeshes = Object.values(vehicles.meshes).filter((m) => m.count > 0);
    // three.js caches an InstancedMesh's bounding sphere from the first raycast and tests the ray
    // against it before any instance: vehicles that have since driven out of it couldn't be hit
    for (const m of vehicleMeshes) m.computeBoundingSphere();
    const targets = [...vehicleMeshes, ...tiles.visibleMeshes()];
    const hit = ray.intersectObjects(targets, false).find(drawn);
    if (hit && (hit.object as InstancedMesh).isInstancedMesh && hit.instanceId != null) {
      const vid = vehicles.ownerOf(hit.object.userData.mode as Mode, hit.instanceId);
      if (vid) { ui.selection = { kind: 'vehicle', vid }; ui.follow = true; }
      return;
    }
    // a stop sign (the click on or right next to it) opens its departure board
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const sign = stopLayer.pick(px, py, rect, camera, 4);
    if (sign && (!hit || sign.dist < hit.distance + 15)) {
      ui.selection = { kind: 'stop', key: sign.group.key };
      ui.follow = false;
      return;
    }
    // vehicles are tiny at city scale: also accept a click within ~16 px of one, unless a building is
    // clearly in front of it; a vehicle under a roof (a station hall, a canopy, a tree) counts anyway
    const near = nearestVehicleOnScreen(e.clientX - rect.left, e.clientY - rect.top, rect, 16);
    if (near && (!hit || near.dist < hit.distance + 25 || underRoof(near.id))) {
      ui.selection = { kind: 'vehicle', vid: near.id };
      ui.follow = true;
      return;
    }
    if (!hit) { ui.selection = null; return; }
    const mesh = hit.object as Mesh;
    const attr = (mesh.geometry as BufferGeometry).getAttribute('_attr') as BufferAttribute;
    const a = hit.face!.a;
    const id = attr.getZ(a) + attr.getW(a) * 256;
    if (!id) { ui.selection = null; return; }
    const tile = mesh.userData.tile as Tile;
    hlWant = { tile, mid: id };
    highlightBuilding(mesh, id);
    const info = await tiles.info(tile, id);
    if (info) select(tile, id, info);
  }

  /** Is there a roof (or a tree crown) right above this vehicle? Cast down from above: the tiles are
   *  single-sided, so a ray from below would pass through the underside of a roof. */
  const ROOF_PROBE = 60;
  const downRay = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, ROOF_PROBE);
  function underRoof(id: string) {
    const v = vehicles.vehicles.get(id);
    if (!v) return false;
    downRay.ray.origin.set(v.x, v.y + ROOF_PROBE, v.z);
    const first = downRay.intersectObjects(tiles.visibleMeshes(), false).find(drawn);
    return !!first && first.point.y > v.y + 4.6; // above the tallest vehicle
  }

  const front = new Vector3(), back = new Vector3();
  /** The vehicle closest to a screen point, measured to the whole vehicle (front of the first car
   *  to the back of the last), not just to the middle of its first car. */
  function nearestVehicleOnScreen(px: number, py: number, rect: DOMRect, maxPx: number) {
    let best: { id: string; dist: number } | null = null, bestPx = maxPx;
    const toScreen = (p: Vector3) => [((p.x + 1) / 2) * rect.width, ((1 - p.y) / 2) * rect.height];
    for (const v of vehicles.vehicles.values()) {
      if (!v.visible || v.filtered) continue;
      // (x, z) is the middle of the first car; the cars trail behind it along the heading
      const dir = v.trip || v.line ? v.dir : 1;
      const ux = Math.sin(v.h) * dir, uz = Math.cos(v.h) * dir;
      const { ahead, behind } = vehicleSpan(v);
      front.set(v.x + ux * ahead, v.y + 1.8, v.z + uz * ahead).project(camera);
      back.set(v.x - ux * behind, v.y + 1.8, v.z - uz * behind).project(camera);
      if (front.z > 1 && back.z > 1) continue;
      const [ax, ay] = toScreen(front), [bx, by] = toScreen(back);
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const u = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
      const d = Math.hypot(ax + u * dx - px, ay + u * dy - py);
      if (d < bestPx) { bestPx = d; best = { id: v.id, dist: camera.position.distanceTo(front.set(v.x, v.y + 1.8, v.z)) }; }
    }
    return best;
  }

  world.focusVehicle = (id) => { ui.selection = { kind: 'vehicle', vid: id }; ui.follow = true; };
  world.focusStop = (key) => {
    const g = stopLayer.byKey(key);
    if (!g) return;
    ui.follow = false;
    const y = vehicles.ground(g.x, g.z);
    // keep the direction the camera looks in; come down to a distance where the sign shows
    const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z;
    const flat = Math.hypot(dx, dz) || 1;
    controls.target.set(g.x, y, g.z);
    camera.position.set(g.x + (dx / flat) * 250, y + 260, g.z + (dz / flat) * 250);
    ui.selection = { kind: 'stop', key: g.key };
  };
  let placeSeq = 0;
  world.focusPlace = async (hit) => {
    const seq = ++placeSeq;
    leaveSeat();
    ui.follow = false;
    ui.selection = null;
    // keep the direction the camera looks in; an address close enough to see its building, a street wider
    const y = vehicles.ground(hit.x, hit.z), back = hit.kind === 'street' ? 380 : 220;
    const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z;
    const flat = Math.hypot(dx, dz) || 1;
    north.stop();
    flight.start(camera, controls, new Vector3(hit.x, y, hit.z),
      new Vector3(hit.x + (dx / flat) * back, y + back * 1.05, hit.z + (dz / flat) * back));
    if (hit.kind !== 'address' || !hit.vbo) return;
    const building = await buildingOf(hit.vbo).catch(() => null);
    // the building is in the info of the tile its middle is in: the address's tile, or a neighbour
    for (const tile of building ? tiles.around(hit.x, hit.z) : []) {
      const found = await tiles.find(tile, 'building', building!);
      if (seq !== placeSeq || ui.selection) return; // searched or clicked something else meanwhile
      if (!found) continue;
      ui.searchedAddress = { label: hit.label, building: building! };
      hlWant = { tile, mid: found.mid };
      select(tile, found.mid, found.row);
      return;
    }
  };
  /** Fly to the middle of the track a disruption affects, far enough back to see all of it. */
  world.focusDisruption = (id) => {
    const mine = disruptionStretches.filter((st) => st.id === id);
    if (!mine.length) return;
    const long = mine.reduce((a, b) => (b.s1 - b.s0 > a.s1 - a.s0 ? b : a));
    const p = long.line.at((long.s0 + long.s1) / 2, { x: 0, z: 0, h: 0, y: 0 });
    const y = p.y ?? vehicles.ground(p.x, p.z);
    const back = Math.max(300, Math.min(1600, (long.s1 - long.s0) * 0.7));
    const dx = camera.position.x - controls.target.x, dz = camera.position.z - controls.target.z;
    const flat = Math.hypot(dx, dz) || 1;
    leaveSeat();
    ui.follow = false;
    north.stop();
    flight.start(camera, controls, new Vector3(p.x, y, p.z),
      new Vector3(p.x + (dx / flat) * back, y + back * 1.05, p.z + (dz / flat) * back));
  };
  world.resetView = () => {
    flight.stop();
    leaveSeat();
    ui.follow = false;
    camera.position.copy(HOME.pos);
    controls.target.copy(HOME.target);
  };

  onMount(() => {
    const el = renderer.domElement;
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    tiles.init().then(() => {
      // a bigger map: farther to zoom out, a farther far plane, the ground frame at its edge
      controls.maxDistance = Math.max(7000, 1.8 * SCENE_HALF);
      camera.far = Math.max(30000, 4.5 * SCENE_HALF);
      camera.updateProjectionMatrix();
      env.setExtent(SCENE_HALF);
      tiles.update(camera.position);
      resolvePick();
    });
    vehicles.start();
    document.addEventListener('visibilitychange', onVisibility);
    const unwatchIdle = watchIdle();
    const unwatchDisruptions = watchDisruptions();
    return () => {
      unwatchIdle();
      unwatchDisruptions();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
  onDestroy(() => { vehicles.stop(); sky.setActive(false); controls.dispose(); keys.dispose(); ride.dispose(); });

  // ---------------------------------------------------------------- shared links
  // A ?v= link names a vehicle that only exists once the live data (or the timetable) is in:
  // look for it every frame for a while, then follow it.
  let pendingVid = initialVehicle;
  const pendingSince = performance.now();
  function resolvePending() {
    if (!pendingVid) return;
    const v = vehicles.find(pendingVid);
    if (v?.visible) {
      if (!camFromUrl) {
        // no camera in the link: start close behind the vehicle instead of at the Dom view
        controls.target.set(v.x, v.y, v.z);
        camera.position.set(v.x - 90, v.y + 170, v.z + 120); // steep enough to see over the buildings
      }
      ui.selection = { kind: 'vehicle', vid: v.id };
      ui.follow = true;
      ui.ride = initialSeat; // ?seat=: ride along
      pendingVid = null;
    } else if (performance.now() - pendingSince > 20_000) {
      ui.selection = { kind: 'vehicle', vid: pendingVid }; // the panel says it's no longer in view
      pendingVid = null;
    }
  }

  // A ?b= or ?t= link names a building or tree: select it once its tile's info is in; the highlight
  // follows when a mesh of the tile is (updateHighlight).
  let pendingPick = initialPick;
  let flyToPick = !camFromUrl && !!initialPick;
  async function resolvePick() {
    const p = pendingPick;
    const found = p ? await tiles.locate(p.tile, p.kind, p.key) : null;
    if (pendingPick !== p) return; // clicked something else meanwhile
    pendingPick = null;
    if (!found) { flyToPick = false; return; } // gone since the link was made (or a rebake)
    if (found.row[0] === DOMKERK.nave) ui.nave = true; // a link to the nave shows it
    hlWant = { tile: found.tile, mid: found.mid };
    select(found.tile, found.mid, found.row);
  }

  // A ?s= link names a stop or station: open its board once the timetable (and so the stops) is in.
  let pendingStop = initialStop;
  function resolveStop() {
    const g = pendingStop ? stopLayer.byKey(pendingStop) : undefined;
    pendingStop = null;
    if (!g) return;
    if (!camFromUrl) {
      const y = vehicles.ground(g.x, g.z);
      controls.target.set(g.x, y, g.z);
      camera.position.set(g.x - 150, y + 260, g.z + 200);
    }
    ui.selection = { kind: 'stop', key: g.key };
  }

  const r = Math.round;
  const HOME_CAM = [HOME.pos.x, HOME.pos.y, HOME.pos.z, HOME.target.x, HOME.target.z].map(r).join(',');
  world.syncUrl = () => {
    const c = camera.position, t = controls.target;
    const cam = [c.x, c.y, c.z, t.x, t.z].map(r).join(',');
    const sel = ui.selection;
    const pick = pendingPick ? { kind: pendingPick.kind, key: `${pendingPick.tile}:${pendingPick.key}` }
      : sel && (sel.kind === 'building' || sel.kind === 'tree') ? { kind: sel.kind, key: pickKey(sel) } : null;
    writeView({
      cam: cam === HOME_CAM || seatTaken || (pendingVid && initialSeat) ? null : cam, // riding: the seat is the view
      v: pendingVid ?? (sel?.kind === 'vehicle' ? sel.vid : null),
      seat: pendingVid ? initialSeat : seatTaken,
      hour: ui.timeMode === 'manual' ? String(ui.hour) : null,
      b: pick?.kind === 'building' ? pick.key : null,
      t: pick?.kind === 'tree' ? pick.key : null,
      s: pendingStop ?? (sel?.kind === 'stop' ? sel.key : null),
      modes: ui.show.bus && ui.show.tram && ui.show.train ? null
        : (['bus', 'tram', 'train'] as Mode[]).filter((m) => ui.show[m]).join(',') || 'none',
      line: ui.line,
      nave: ui.nave ? '1' : null,
      season: ui.season === 'auto' ? null : ui.season,
    });
  };

  // ---------------------------------------------------------------- riding along
  // ui.ride (the seat buttons, ?seat=) puts the camera in the selected vehicle; it gets out when the seat
  // is cleared (Esc, the active seat again), when something else is selected, or when the vehicle is gone
  const STREET_VIEW = 40; // m: the view distance riding along counts as (sizes of signs, markers, shadows)
  const seat: SeatPose = { x: 0, y: 0, z: 0, yaw: 0 };
  let seatTaken: Seat | null = null, seatForward = 0;
  /** Riding along this frame? Then the camera is placed here and the map controls rest. */
  function updateRide(dt: number) {
    const sel = ui.selection;
    const v = ui.ride && sel?.kind === 'vehicle' ? vehicles.find(sel.vid) : undefined;
    if (ui.ride && v?.visible) {
      vehicles.seatPose(v, ui.ride, seat);
      seatForward = seat.yaw - (ui.ride === 'left' ? Math.PI / 2 : ui.ride === 'right' ? -Math.PI / 2 : 0);
      if (seatTaken !== ui.ride) { ride.enter(seat); seatTaken = ui.ride; }
      const head = keys.head();
      ride.turnHead(head.yaw, head.pitch, dt);
      ride.update(dt, seat);
      vehicles.riding = v.id;
      vehicles.eye = camera.position;
      return true;
    }
    if (seatTaken) {
      // the vehicle is gone, or something else is selected: back to the map, above where it was
      leaveSeat({ x: seat.x, y: seat.y - 2, z: seat.z, yaw: seatForward });
      ui.follow = sel?.kind === 'vehicle';
    }
    ui.ride = null;
    return false;
  }
  /** Get out of the seat; `at` places the map view behind and above that point, otherwise it stays. */
  function leaveSeat(at?: SeatPose) {
    ui.ride = null;
    if (!seatTaken) return;
    ride.exit(at);
    seatTaken = null;
    vehicles.riding = undefined;
    vehicles.eye = undefined;
  }

  // ---------------------------------------------------------------- frame loop
  let tileTimer = 0, envTimer = 1, urlTimer = 1;
  // vehicles out of view get no cars placed: the view, a little wider than the camera's, so nothing pops
  // in at the edges while the camera turns (the camera moves after the vehicles in this loop)
  const viewCam = new PerspectiveCamera(), viewMatrix = new Matrix4();
  function updateView() {
    viewCam.fov = Math.min(150, camera.fov * 1.3);
    viewCam.aspect = camera.aspect;
    viewCam.near = camera.near;
    viewCam.far = camera.far;
    viewCam.updateProjectionMatrix();
    camera.updateMatrixWorld();
    vehicles.view.setFromProjectionMatrix(viewMatrix.multiplyMatrices(viewCam.projectionMatrix, camera.matrixWorldInverse));
  }
  const followTarget = new Vector3();
  // eco mode renders at most 30 frames a second (the canvas is in manual render mode then): skip
  // animation frames until 1/30 s has gathered (a little less, so a 60 Hz screen doesn't drop to 20)
  const ECO_FRAME = 1 / 30 - 0.004;
  let ecoGathered = 0;
  useTask((frameDt) => {
    let rawDt = frameDt;
    if (ui.eco) {
      ecoGathered += frameDt;
      if (ecoGathered < ECO_FRAME) return;
      rawDt = ecoGathered;
      ecoGathered = 0;
      advance();
    }
    measureFrame(rawDt); // the time between rendered frames
    // riding along, the view is at street level: signs and the shadows sized for that
    vehicles.viewDist = ride.active ? STREET_VIEW : camera.position.distanceTo(controls.target);
    if (!ride.active) {
      // the near plane follows the distance, so the ground doesn't flicker when far out (24-bit depth)
      const near = Math.max(4, vehicles.viewDist * 0.004);
      if (Math.abs(near / camera.near - 1) > 0.1) { camera.near = near; camera.updateProjectionMatrix(); }
    }
    updateView();
    vehicles.update(Math.min(rawDt, 1)); // real time, so vehicles keep pace on slow devices
    const dt = Math.min(rawDt, 0.1);
    resolvePending();

    if (!updateRide(dt)) {
      if (keys.update(dt)) { north.stop(); flight.stop(); }
      if (ui.follow && ui.selection?.kind === 'vehicle') {
        flight.stop();
        const v = vehicles.vehicles.get(ui.selection.vid);
        if (v) {
          followTarget.set(v.x, v.y, v.z);
          // catches up over about a second; with reduced motion it stays right on the vehicle (no glide to it)
          const delta = followTarget.sub(controls.target).multiplyScalar(reducedMotion() ? 1 : Math.min(1, dt * 3));
          controls.target.add(delta);
          camera.position.add(delta);
        }
      }
      north.update(dt, camera, controls);
      flight.update(dt, camera, controls);
      controls.enableDamping = !reducedMotion(); // reduced motion: the map stops when the drag does, no sliding on
      controls.update(dt);
      const deg = Math.round(heading(camera, controls.target)) % 360;
      if (deg !== view.heading) view.heading = deg; // the compass rose turns with it
    }
    updateHighlight();
    renderer.getSize(canvasSize);

    // route of the selected vehicle
    const sel = ui.selection?.kind === 'vehicle' ? vehicles.find(ui.selection.vid) : undefined;
    const rt = sel?.visible ? vehicles.routeOf(sel) : undefined;
    route.show(rt?.line, rt?.stops ?? [], sel ? liveryStyle(sel.livery).route : '#ffffff');
    if (rt && sel) route.update(sel.s, sel.trip ? 1 : sel.dir, vehicles.viewDist, ride.active);
    stopLayer.update(camera.quaternion, vehicles.viewDist, ui.selection?.kind === 'stop' ? ui.selection.key : undefined, ride.active);

    tiles.flush();
    tileTimer -= dt;
    if (tileTimer <= 0) { tileTimer = 0.25; tiles.update(camera.position); lamps.update(camera.position); }

    envTimer -= dt;
    if (envTimer <= 0) {
      envTimer = 0.5;
      const date = sceneDate();
      env.update(date, currentSeason(), controls.target, vehicles.viewDist);
      const haze = smoke(date);
      // the fog thins out with the zoom, so a wide view over a big map isn't all haze
      env.fog.near = Math.max(3500, 0.5 * vehicles.viewDist) - 2900 * haze;
      env.fog.far = Math.max(14000, 2 * vehicles.viewDist) - 10000 * haze;
      if (ui.eco >= 2) {
        // Eco 2: the fog closes in (less so zoomed out, where the whole city should show) and the tiles
        // beyond its far end are not drawn
        env.fog.far = Math.min(env.fog.far, Math.max(3500, 4 * vehicles.viewDist));
        env.fog.near = Math.min(env.fog.near, 0.45 * env.fog.far);
        tiles.far = env.fog.far;
      }
      if (haze > 0) { env.fog.color.lerp(SMOKE, 0.55 * haze); env.sky.lerp(SMOKE, 0.55 * haze); }
      fw.setState(ui.eco >= 2 || reducedMotion() ? 0 : fireworks(date), controls.target, vehicles.viewDist);
      uniforms.uNight.value = env.night;
      vehicles.setNight(env.night);
      lamps.setNight(env.night);
      pigeons.setNight(env.night);
      // facadeText.update(env.night, camera.position);
      const december = decemberLights(date);
      festive.setState(december, env.night, currentSeason() === 'snow');
      const kd = kingsDay(date);
      kings.setState(kd !== null, env.night);
      domLights.setState(env.night, december ? 'december' : kd ? 'kingsday' : 'normal');
      uniforms.uLit.value = december ? 0.45 : 0.58;
      uniforms.uWinColor.value.setRGB(1.0, december ? 0.68 : 0.78, december ? 0.34 : 0.45);
    }
    festiveTime += rawDt;
    updateDisruptions();
    disruptionLayer.update(festiveTime, vehicles.viewDist, ride.active);
    renderer.getDrawingBufferSize(drawSize);
    const pxPerMetre = drawSize.y / (2 * Math.tan((camera.fov * Math.PI) / 360));
    festive.update(festiveTime, pxPerMetre);
    domLights.update(festiveTime, pxPerMetre);
    kings.update(festiveTime);
    vehicles.lights.setScale(pxPerMetre);
    lamps.setScale(pxPerMetre);
    fw.update(rawDt, pxPerMetre);

    sky.setActive(tabVisible && !ui.eco && !stats.idle);
    myCam[0] = camera.position.x; myCam[1] = camera.position.y; myCam[2] = camera.position.z;
    myCam[3] = controls.target.x; myCam[4] = controls.target.z;
    sky.update(rawDt, myCam);
    pigeons.update(Math.min(rawDt, 0.25), sky.others, camera.position, pxPerMetre / renderer.getPixelRatio());

    urlTimer -= dt;
    if (urlTimer <= 0) { urlTimer = 1; world.syncUrl?.(); }
  });
</script>

<T is={camera} makeDefault />
