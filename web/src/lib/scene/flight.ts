import { Vector3, type PerspectiveCamera } from 'three';
import type { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { reducedMotion } from '../motion';

/**
 * A flight to a place (the search box): the point looked at glides from here to there while the camera
 * rises in an arc, higher the further it goes, and comes down at the end view. The ground motion eases in
 * and out, the climb does not, so the camera first goes up, then over, then down. With reduced motion it jumps.
 */
const from = new Vector3(), to = new Vector3(), offFrom = new Vector3(), offTo = new Vector3();

export class Flight {
  private t = -1; // s into the flight, -1: not flying
  private duration = 1;
  private hop = 0;

  /** Fly to look at `target` from `position` (where the camera ends up). */
  start(camera: PerspectiveCamera, controls: MapControls, target: Vector3, position: Vector3) {
    from.copy(controls.target);
    to.copy(target);
    offFrom.subVectors(camera.position, controls.target);
    offTo.subVectors(position, target);
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    const jump = reducedMotion();
    this.duration = jump ? 1e-6 : Math.min(2.6, 1.1 + dist / 2500); // (jump: done in the first update)
    this.hop = jump ? 0 : Math.min(900, dist * 0.3);
    this.t = 0;
  }
  stop() { this.t = -1; }
  get active() { return this.t >= 0; }

  /** Call before controls.update(); returns whether it moved the view this frame. */
  update(dt: number, camera: PerspectiveCamera, controls: MapControls): boolean {
    if (this.t < 0) return false;
    this.t = Math.min(this.duration, this.t + dt);
    const k = this.t / this.duration, ease = k * k * (3 - 2 * k);
    controls.target.lerpVectors(from, to, ease);
    camera.position.lerpVectors(offFrom, offTo, ease).add(controls.target);
    camera.position.y += this.hop * Math.sin(Math.PI * k);
    if (this.t >= this.duration) this.t = -1;
    return true;
  }
}
