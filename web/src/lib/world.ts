import type { VehicleManager } from './live/vehicles';

/** Non-reactive handles shared between the 3D scene and the HUD. */
export const world: {
  vehicles?: VehicleManager;
  focusVehicle?: (id: string) => void;
  resetView?: () => void;
} = {};
