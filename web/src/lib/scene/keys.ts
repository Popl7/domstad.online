import { Spherical, Vector3, type PerspectiveCamera } from 'three';
import type { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { ui } from '../state.svelte';
import { world } from '../world';

/**
 * Keyboard camera: WASD / arrows move over the ground (relative to where the camera looks), Q/E turn
 * around the point looked at, R/F tilt, +/− zoom, Shift goes faster. Esc closes the panel, Home jumps
 * back to the Dom view, N turns it to north up. Keys are read by position (e.code), so WASD sits under the same fingers on
 * AZERTY; zoom by character, since + and − move around between layouts.
 * Riding along (ride.ts): Q/E/R/F turn your head instead, WASD and zoom do nothing, and Esc first gets you
 * out of the seat.
 * Keys go to a focused text field instead, and the arrows to the focused time slider; nothing happens
 * with Ctrl/Cmd/Alt held (browser shortcuts).
 */
const MOVE: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1],
  KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};
const TURN: Record<string, number> = { KeyQ: 1, KeyE: -1 };
const TILT: Record<string, number> = { KeyR: -1, KeyF: 1 };
const ZOOM: Record<string, number> = { '+': -1, '=': -1, '-': 1, '_': 1 };

const PAN_SPEED = 0.8;  // view distances per second
const TURN_SPEED = 1.6; // rad/s
const TILT_SPEED = 0.9; // rad/s
const ZOOM_SPEED = 1.4; // e-folds of the view distance per second
const FAST = 2.5;       // with Shift
const MIN_POLAR = 0.05;

export class KeyControls {
  private held = new Set<string>();
  private zoomHeld = new Map<string, number>(); // e.code -> zoom direction, so a release ends it whatever the layout
  private shift = false;
  private offset = new Vector3();
  private sph = new Spherical();
  private fwd = new Vector3();

  constructor(private camera: PerspectiveCamera, private controls: MapControls) {
    addEventListener('keydown', this.onDown);
    addEventListener('keyup', this.onUp);
    addEventListener('blur', this.clear);
  }

  dispose() {
    removeEventListener('keydown', this.onDown);
    removeEventListener('keyup', this.onUp);
    removeEventListener('blur', this.clear);
  }

  private clear = () => { this.held.clear(); this.zoomHeld.clear(); this.shift = false; };

  private onDown = (e: KeyboardEvent) => {
    this.shift = e.shiftKey;
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target, e.code)) return;
    if (ui.info) return; // the info dialog is open: its own Esc closes it, nothing moves behind it
    if (e.key === '?' || e.code === 'KeyI') { ui.info = e.key === '?' ? 'controls' : 'about'; e.preventDefault(); return; }
    if (e.key === 'Escape') {
      if (ui.ride) { ui.ride = null; e.preventDefault(); return; }
      if (ui.selection) { ui.selection = null; ui.follow = false; e.preventDefault(); }
      return;
    }
    if (e.key === 'Home') { world.resetView?.(); e.preventDefault(); return; }
    if (e.code === 'KeyN' && !ui.ride) { world.north?.(); e.preventDefault(); return; }
    const zoom = ZOOM[e.key];
    if (zoom) { this.zoomHeld.set(e.code, zoom); e.preventDefault(); return; }
    if (MOVE[e.code] || TURN[e.code] || TILT[e.code]) {
      this.held.add(e.code);
      e.preventDefault(); // arrows would otherwise scroll a panel
    }
  };

  private onUp = (e: KeyboardEvent) => {
    this.shift = e.shiftKey;
    this.held.delete(e.code);
    this.zoomHeld.delete(e.code);
  };

  /** Riding along: the head turn the keys held ask for, -1..1 each (yaw: left +, pitch: up +). */
  head(): { yaw: number; pitch: number } {
    let yaw = 0, pitch = 0;
    for (const c of this.held) { yaw += TURN[c] ?? 0; pitch -= TILT[c] ?? 0; }
    const k = this.shift ? FAST : 1;
    return { yaw: yaw * k, pitch: pitch * k };
  }

  /** Moves the camera for the keys held; returns whether it moved. Call before controls.update(). */
  update(dt: number): boolean {
    if (ui.ride || (!this.held.size && !this.zoomHeld.size)) return false;
    const { camera, controls } = this;
    const target = controls.target;
    const k = this.shift ? FAST : 1;
    let mx = 0, mz = 0, turn = 0, tilt = 0, zoom = 0;
    for (const c of this.held) {
      const m = MOVE[c];
      if (m) { mx += m[0]; mz += m[1]; }
      turn += TURN[c] ?? 0;
      tilt += TILT[c] ?? 0;
    }
    for (const z of this.zoomHeld.values()) zoom += z;
    if (!mx && !mz && !turn && !tilt && !zoom) return false;
    // moving away lets go of the followed vehicle; turning, tilting and zooming keep circling it
    if (mx || mz) ui.follow = false;

    this.offset.subVectors(camera.position, target);
    this.sph.setFromVector3(this.offset);
    if (mx || mz) {
      // forward is where the camera looks, flattened onto the ground
      this.fwd.set(-this.offset.x, 0, -this.offset.z).normalize();
      const len = Math.hypot(mx, mz), step = (PAN_SPEED * k * this.sph.radius * dt) / len;
      target.x += (this.fwd.x * mz - this.fwd.z * mx) * step;
      target.z += (this.fwd.z * mz + this.fwd.x * mx) * step;
    }
    this.sph.theta += turn * TURN_SPEED * k * dt;
    this.sph.phi = Math.min(controls.maxPolarAngle, Math.max(MIN_POLAR, this.sph.phi + tilt * TILT_SPEED * k * dt));
    this.sph.radius = Math.min(controls.maxDistance,
      Math.max(controls.minDistance, this.sph.radius * Math.exp(zoom * ZOOM_SPEED * k * dt)));
    camera.position.setFromSpherical(this.sph).add(target);
    return true;
  }
}

/** Is this key meant for a focused field? Text fields take every key, the time slider the arrows. */
function typing(t: EventTarget | null, code: string) {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (!(t instanceof HTMLInputElement)) return false;
  if (t.type === 'checkbox' || t.type === 'radio' || t.type === 'button') return false;
  return t.type !== 'range' || code.startsWith('Arrow') || code === 'Home' || code === 'End';
}
