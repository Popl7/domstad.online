import type { VehicleManager } from './live/vehicles';
import type { StopGroup } from './live/transit';

/** Non-reactive handles shared between the 3D scene and the HUD. */
export const world: {
  vehicles?: VehicleManager;
  focusVehicle?: (id: string) => void;
  /** Select a stop or station and bring the camera to it. */
  focusStop?: (key: string) => void;
  resetView?: () => void;
  /** A stop or station by its key (StopGroup.key). */
  stop?: (key: string) => StopGroup | undefined;
  /** Write the current view to the address bar now (it otherwise follows within a second). */
  syncUrl?: () => void;
} = {};
