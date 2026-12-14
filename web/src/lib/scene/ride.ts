import { MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { reducedMotion } from '../motion';

/**
 * Riding along: the camera sits at a seat in a vehicle (VehicleManager.seatPose) and turns with it.
 * Dragging (and Q/E/R/F, see keys.ts) turns your head; after LOOK_HOLD s without that, the head eases back
 * to straight ahead (driver) or straight out of the window (passenger). Entering and leaving glide over
 * GLIDE_S; the map controls are off meanwhile.
 */
export interface SeatPose { x: number; y: number; z: number; yaw: number }

const NEAR_RIDING = 0.5;     // m: the windscreen is ~1 m ahead of your eyes; the map view uses 4 m
const YAW_EASE = 0.3;        // s: time constant of turning with the vehicle
const LOOK_HOLD = 1.5;       // s without looking around before the head turns back
const LOOK_RETURN = 1;       // s: time constant of turning back
const MAX_PITCH = MathUtils.degToRad(60);
const DRAG_SPEED = 0.005;    // rad per CSS px dragged
const GLIDE_S = 0.8;

export class RideCamera {
  active = false;
  private yaw = 0;           // smoothed direction of the seat
  private lookYaw = 0;       // head turned relative to it
  private lookPitch = 0;
  private sinceLook = Infinity;
  private glide = 0;         // 1 at the start of a glide in, counting down to 0
  private fromPos = new Vector3();
  private fromQuat = new Quaternion();
  private mapNear: number;
  private drag: { x: number; y: number; id: number } | null = null;
  private dir = new Vector3();
  private eye = new Vector3();
  private quat = new Quaternion();

  constructor(private camera: PerspectiveCamera, private controls: MapControls, private dom: HTMLElement) {
    this.mapNear = camera.near;
    dom.addEventListener('pointerdown', this.onDown);
    addEventListener('pointermove', this.onMove);
    addEventListener('pointerup', this.onUp);
    addEventListener('pointercancel', this.onUp);
  }

  dispose() {
    this.dom.removeEventListener('pointerdown', this.onDown);
    removeEventListener('pointermove', this.onMove);
    removeEventListener('pointerup', this.onUp);
    removeEventListener('pointercancel', this.onUp);
  }

  /** Get in (or change seats) at this pose. */
  enter(pose: SeatPose) {
    if (!this.active) {
      this.active = true;
      this.controls.enabled = false;
      this.camera.near = NEAR_RIDING;
      this.camera.updateProjectionMatrix();
      this.yaw = pose.yaw;
    }
    this.fromPos.copy(this.camera.position);
    this.fromQuat.copy(this.camera.quaternion);
    this.glide = reducedMotion() ? 0 : 1; // reduced motion: in the seat at once
    this.lookYaw = this.lookPitch = 0;
    this.sinceLook = Infinity;
  }

  /** Get out: back to the map, looking down at `at` from behind (heading `yaw`) and above. */
  exit(at?: { x: number; y: number; z: number; yaw: number }) {
    if (!this.active) return;
    this.active = false;
    this.drag = null;
    this.camera.near = this.mapNear;
    this.camera.updateProjectionMatrix();
    if (at) {
      this.controls.target.set(at.x, at.y, at.z);
      this.camera.position.set(at.x - Math.sin(at.yaw) * 120, at.y + 80, at.z - Math.cos(at.yaw) * 120);
    }
    this.controls.enabled = true;
  }

  /** Turn the head (keys): rad/s held, as -1..1 for yaw (left +) and pitch (up +). */
  turnHead(yaw: number, pitch: number, dt: number) {
    if (!yaw && !pitch) return;
    this.lookYaw += yaw * 1.6 * dt;
    this.lookPitch = MathUtils.clamp(this.lookPitch + pitch * 0.9 * dt, -MAX_PITCH, MAX_PITCH);
    this.sinceLook = 0;
  }

  /** Each frame while riding: put the camera at the seat. */
  update(dt: number, pose: SeatPose) {
    // turn with the vehicle along the shortest way round
    const dy = Math.atan2(Math.sin(pose.yaw - this.yaw), Math.cos(pose.yaw - this.yaw));
    this.yaw += dy * Math.min(1, dt / YAW_EASE);
    this.sinceLook += dt;
    if (this.sinceLook > LOOK_HOLD && !this.drag) {
      const k = Math.min(1, dt / LOOK_RETURN);
      // the shortest way back, also after turning round more than once
      this.lookYaw = Math.atan2(Math.sin(this.lookYaw), Math.cos(this.lookYaw)) * (1 - k);
      this.lookPitch *= 1 - k;
    }
    const yaw = this.yaw + this.lookYaw, pitch = this.lookPitch;
    this.eye.set(pose.x, pose.y, pose.z);
    this.dir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const cam = this.camera;
    cam.position.copy(this.eye);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.dir.add(this.eye));
    if (this.glide > 0) {
      this.glide = Math.max(0, this.glide - dt / GLIDE_S);
      const t = 1 - this.glide, e = t * t * (3 - 2 * t); // smoothstep
      this.quat.copy(cam.quaternion);
      cam.position.lerpVectors(this.fromPos, this.eye, e);
      cam.quaternion.slerpQuaternions(this.fromQuat, this.quat, e);
    }
    // keep the map controls' target where you are, for when you get out
    this.controls.target.set(pose.x, pose.y - 2, pose.z);
  }

  private onDown = (e: PointerEvent) => {
    if (!this.active || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  private onMove = (e: PointerEvent) => {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    // drag the world: moving right turns the head left, as when dragging a photo sphere
    this.lookYaw += (e.clientX - this.drag.x) * DRAG_SPEED;
    this.lookPitch = MathUtils.clamp(this.lookPitch + (e.clientY - this.drag.y) * DRAG_SPEED, -MAX_PITCH, MAX_PITCH);
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    this.sinceLook = 0;
  };
  private onUp = (e: PointerEvent) => {
    if (this.drag && e.pointerId === this.drag.id) this.drag = null;
  };
}
