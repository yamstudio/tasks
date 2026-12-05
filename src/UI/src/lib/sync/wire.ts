// The JSON the Core speaks (src/Core/Sync/SyncJson.cs) and the body of POST /api/sync (src/WebApi/Api/SyncEndpoint.cs).
// Written by hand: the OpenAPI spec cannot describe these payloads, they are the Core's own wire format.

export type Kind = 'Folder' | 'List' | 'Task' | 'Step';

export type Field =
  | 'Name'
  | 'ListId'
  | 'Title'
  | 'Notes'
  | 'DueDate'
  | 'Starred'
  | 'CompletedAt'
  | 'TaskId'
  | 'FolderId'
  | 'Rank';

export type WireValue =
  | { t: 'null' }
  | { t: 'text'; v: string }
  | { t: 'flag'; v: boolean }
  | { t: 'date'; v: string } // yyyy-MM-dd
  | { t: 'instant'; v: string } // ISO 8601, UTC
  | { t: 'id'; v: string };

export type Fields = Partial<Record<Field, WireValue>>;

export interface WireOp {
  opId: string;
  deviceId: string;
  /** Hybrid logical clock, fixed width so that comparing the strings compares the clocks. */
  clock: string;
  baseSeq: number;
  kind: 'Create' | 'Set' | 'Delete';
  entity: Kind;
  entityId: string;
  field?: Field;
  value?: WireValue;
  values?: Fields;
}

export interface WireState {
  kind: Kind;
  id: string;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
  fields: Fields;
  /** Field name to clock; `_life` is the clock of the register that says whether the entity is deleted. */
  clocks: Record<string, string>;
}

export type ApplyStatus = 'Applied' | 'Unchanged' | 'Rejected';

export interface ApplyResult {
  status: ApplyStatus;
  reason: string;
  detail: string;
  changedFields: Field[];
  state: WireState | null;
}

export interface SyncRequest {
  deviceId: string;
  cursor: number;
  ops: WireOp[];
}

export type OpOutcome = 'Applied' | 'Unchanged' | 'Duplicate' | 'Rejected';

export interface SyncOpResult {
  opId: string;
  status: OpOutcome;
  reason: string;
  detail: string;
}

export interface SyncChange {
  seq: number;
  state: WireState;
}

export interface SyncResponse {
  schemaVersion: number;
  results: SyncOpResult[];
  changes: SyncChange[];
  cursor: number;
  hasMore: boolean;
}

/** The newest schema this build of the app understands; a server reporting a higher one means "update the app". */
export const SCHEMA_VERSION = 3;
