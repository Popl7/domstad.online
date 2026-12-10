import type { VehicleManager } from './live/vehicles';
import type { StopGroup } from './live/transit';
import type { PlaceHit } from './live/bag';

/** Non-reactive handles shared between the 3D scene and the HUD. */
export const world: {
  vehicles?: VehicleManager;
  focusVehicle?: (id: string) => void;
  /** Fly to an address or street from the search box; an address also selects its building. */
  focusPlace?: (hit: PlaceHit) => void;
  /** Select a stop or station and bring the camera to it. */
  focusStop?: (key: string) => void;
  resetView?: () => void;
  /** Fly to the track an NS disruption affects (by its id), when it lies in the scene. */
  focusDisruption?: (id: string) => void;
  /** Turn the view to north up, keeping where it looks, its distance and tilt (compass rose, N key). */
  north?: () => void;
  /** A stop or station by its key (StopGroup.key). */
  stop?: (key: string) => StopGroup | undefined;
  /** Write the current view to the address bar now (it otherwise follows within a second). */
  syncUrl?: () => void;
} = {};
