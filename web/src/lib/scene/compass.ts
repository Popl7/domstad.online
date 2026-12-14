import { Spherical, Vector3, type PerspectiveCamera } from 'three';
import type { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { reducedMotion } from '../motion';

/**
 * Compass: which way the map looks, and a smooth turn back to north up. Scene axes: x east, z south, so
 * north is -z. Around the point looked at, the camera's spherical theta is atan2(dx, dz): 0 when the
 * camera stands south of it looking north, which is north up.
 */
const DURATION = 0.6; // s for a turn to north

const offset = new Vector3();

/** Compass bearing the camera looks in, degrees 0..360 (0 north, 90 east). */
export function heading(camera: PerspectiveCamera, target: Vector3): number {
  const theta = Math.atan2(camera.position.x - target.x, camera.position.z - target.z);
  return (((-theta * 180) / Math.PI) % 360 + 360) % 360;
}

/** Turns the view to north up around the point looked at, keeping its distance and tilt. */
export class NorthTurn {
  private t = -1; // s into the turn, -1: not turning
  private from = 0;
  private sph = new Spherical();

  start() { this.t = 0; this.from = NaN; }
  stop() { this.t = -1; }

  /** Call before controls.update(); returns whether it turned the view this frame. */
  update(dt: number, camera: PerspectiveCamera, controls: MapControls): boolean {
    if (this.t < 0) return false;
    offset.subVectors(camera.position, controls.target);
    this.sph.setFromVector3(offset);
    if (Number.isNaN(this.from)) this.from = this.sph.theta; // read here: the camera may move after start()
    const duration = reducedMotion() ? 1e-6 : DURATION; // reduced motion: north up at once
    this.t = Math.min(duration, this.t + dt);
    const k = this.t / duration, ease = k * k * (3 - 2 * k);
    // the shorter way round: theta 0 from wherever it is (atan2 keeps it within ±π)
    this.sph.theta = this.from * (1 - ease);
    camera.position.setFromSpherical(this.sph).add(controls.target);
    if (this.t >= duration) this.t = -1;
    return true;
  }
}
