import type { VehicleManager } from './live/vehicles';

/** Non-reactive handles shared between the 3D scene and the HUD. */
export const world: {
  vehicles?: VehicleManager;
  focusVehicle?: (id: string) => void;
  resetView?: () => void;
  /** Write the current view to the address bar now (it otherwise follows within a second). */
  syncUrl?: () => void;
} = {};
