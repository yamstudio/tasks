import type { ApplyResult, WireOp, WireState } from './wire';

/**
 * The sync rules as the engine needs them. In the app this is the C# Core compiled to WebAssembly (`wasmCore.ts`);
 * the engine itself holds no conflict logic, it only calls this.
 */
export interface Core {
  /** Applies one operation to an entity (null: it does not exist yet). Never throws; bad input is a Rejected result. */
  apply(state: WireState | null, op: WireOp, nowMillis: number): ApplyResult;
  /** The clock for this device's next edit, after `lastClock` (empty on a fresh device) and the wall time. */
  tick(lastClock: string, deviceId: string, nowMillis: number): string;
}
