<script lang="ts">
  import { T, useTask, useThrelte } from '@threlte/core';
  import {
    BufferAttribute, BufferGeometry, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera,
    Raycaster, Vector2, Vector3,
  } from 'three';
  import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
  import { onDestroy, onMount } from 'svelte';
  import { createCityMaterial } from './cityMaterial';
  import { palette } from './palette';
  import { TileManager } from './tiles';
  import { Environment } from './environment';
  import { createFacadeText } from './facadeText';
  import { VehicleManager } from '../live/vehicles';
  import { currentSeason, initialCam, photoRoofs, sceneDate, ui, type Mode } from '../state.svelte';
  import { world } from '../world';

  const { scene, renderer } = useThrelte();

  const HOME = { pos: new Vector3(-620, 560, 820), target: new Vector3(-150, 0, 60) };
  const camera = new PerspectiveCamera(38, 1, 4, 30000);
  camera.position.copy(HOME.pos);
  if (initialCam?.length === 5 && initialCam.every(Number.isFinite)) {
    HOME.pos.set(initialCam[0], initialCam[1], initialCam[2]);
    HOME.target.set(initialCam[3], 0, initialCam[4]);
    camera.position.copy(HOME.pos);
  }

  const controls = new MapControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.screenSpacePanning = false;
  controls.minDistance = 35;
  controls.maxDistance = 7000;
  controls.maxPolarAngle = (78 * Math.PI) / 180;
  controls.zoomToCursor = true;
  controls.addEventListener('start', () => (ui.follow = false));

  const { material: cityMat, uniforms } = createCityMaterial();
  const tiles = new TileManager(cityMat);
  const vehicles = new VehicleManager();
  const env = new Environment(scene);
  const DEBUG = new URLSearchParams(location.search).get('debug');
  if (DEBUG === 'noshadow') env.sun.castShadow = false;
  if (DEBUG) Object.assign(window, { __u: { scene, camera, controls, env, tiles, vehicles, renderer, ui } });
  const facadeText = createFacadeText();
  scene.add(tiles.group, vehicles.group, facadeText.mesh);
  world.vehicles = vehicles;

  // palette follows the season selection
  $effect(() => {
    const cols = palette(currentSeason());
    uniforms.uPalette.value.forEach((c, k) => c.copy(cols[k]));
    uniforms.uPhotoRoof.value = photoRoofs && currentSeason() !== 'snow' ? 1 : 0; // snow still covers them
  });

  // ---------------------------------------------------------------- selection highlight
  const hlMat = new MeshBasicMaterial({
    color: '#ffe066', transparent: true, opacity: 0.55, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  let highlight: Mesh | undefined;
  function clearHighlight() {
    if (!highlight) return;
    scene.remove(highlight);
    highlight.geometry.dispose();
    highlight = undefined;
  }
  function highlightBuilding(src: Mesh, id: number) {
    clearHighlight();
    const g = src.geometry as BufferGeometry;
    const attr = g.getAttribute('_attr') as BufferAttribute;
    const idx = g.getIndex()!;
    const out: number[] = [];
    for (let k = 0; k < idx.count; k += 3) {
      const a = idx.getX(k);
      if (attr.getZ(a) + attr.getW(a) * 256 === id) out.push(a, idx.getX(k + 1), idx.getX(k + 2));
    }
    const hg = new BufferGeometry();
    hg.setAttribute('position', g.getAttribute('position'));
    hg.setIndex(out);
    highlight = new Mesh(hg, hlMat);
    highlight.matrixAutoUpdate = false;
    highlight.matrix.copy(src.matrix);
    highlight.renderOrder = 2;
    scene.add(highlight);
  }
  $effect(() => { if (ui.selection?.kind !== 'building' && ui.selection?.kind !== 'tree') clearHighlight(); });

  // ---------------------------------------------------------------- picking
  const ray = new Raycaster();
  const ndc = new Vector2();
  let down: { x: number; y: number } | null = null;
  function onDown(e: PointerEvent) { down = { x: e.clientX, y: e.clientY }; }
  async function onUp(e: PointerEvent) {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    down = null;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const targets = [...Object.values(vehicles.meshes).filter((m) => m.count > 0), ...tiles.visibleMeshes()];
    const hit = ray.intersectObjects(targets, false)[0];
    if (hit && (hit.object as InstancedMesh).isInstancedMesh && hit.instanceId != null) {
      const vid = vehicles.ownerOf(hit.object.userData.mode as Mode, hit.instanceId);
      if (vid) { ui.selection = { kind: 'vehicle', vid }; ui.follow = true; }
      return;
    }
    // vehicles are tiny at city scale: also accept a click within ~16 px of one,
    // unless a building is clearly in front of it
    const near = nearestVehicleOnScreen(e.clientX - rect.left, e.clientY - rect.top, rect, 16);
    if (near && (!hit || near.dist < hit.distance + 25)) {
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
    highlightBuilding(mesh, id);
    const info = await tiles.info(mesh.userData.tile, id);
    if (info?.[0] === 't') {
      ui.selection = { kind: 'tree', nr: info[1] as number | null, year: info[2] as number | null,
        height: info[3] as number, species: info[4] as string | null };
    } else if (info) {
      ui.selection = { kind: 'building', id: info[0] as string, year: info[1] as number | null,
        height: info[2] as number, roof: info[3] as string | null };
    }
  }

  const projected = new Vector3();
  function nearestVehicleOnScreen(px: number, py: number, rect: DOMRect, maxPx: number) {
    let best: { id: string; dist: number } | null = null, bestPx = maxPx;
    for (const v of vehicles.vehicles.values()) {
      projected.set(v.x, v.y + 1.8, v.z).project(camera);
      if (projected.z > 1) continue;
      const d = Math.hypot(((projected.x + 1) / 2) * rect.width - px, ((1 - projected.y) / 2) * rect.height - py);
      if (d < bestPx) { bestPx = d; best = { id: v.id, dist: camera.position.distanceTo(projected.set(v.x, v.y + 1.8, v.z)) }; }
    }
    return best;
  }

  world.focusVehicle = (id) => { ui.selection = { kind: 'vehicle', vid: id }; ui.follow = true; };
  world.resetView = () => {
    ui.follow = false;
    camera.position.copy(HOME.pos);
    controls.target.copy(HOME.target);
  };

  onMount(() => {
    const el = renderer.domElement;
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    tiles.init().then(() => tiles.update(camera.position));
    vehicles.start();
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  });
  onDestroy(() => { vehicles.stop(); controls.dispose(); });

  // ---------------------------------------------------------------- frame loop
  let tileTimer = 0, envTimer = 1;
  const followTarget = new Vector3();
  useTask((rawDt) => {
    vehicles.update(Math.min(rawDt, 1)); // real time, so vehicles keep pace on slow devices
    const dt = Math.min(rawDt, 0.1);

    if (ui.follow && ui.selection?.kind === 'vehicle') {
      const v = vehicles.vehicles.get(ui.selection.vid);
      if (v) {
        followTarget.set(v.x, v.y, v.z);
        const delta = followTarget.sub(controls.target).multiplyScalar(Math.min(1, dt * 3));
        controls.target.add(delta);
        camera.position.add(delta);
      }
    }
    controls.update(dt);

    tileTimer -= dt;
    if (tileTimer <= 0) { tileTimer = 0.25; tiles.update(camera.position); }

    envTimer -= dt;
    if (envTimer <= 0) {
      envTimer = 0.5;
      env.update(sceneDate(), currentSeason(), controls.target, camera.position.distanceTo(controls.target));
      uniforms.uNight.value = env.night;
      vehicles.setNight(env.night);
      facadeText.update(env.night, camera.position);
    }
  });
</script>

<T is={camera} makeDefault />
