// The address bar remembers which list is open: `#/lists/<id>`. Nothing else is routed.

const LIST = /^#\/lists\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function listIdFromHash(hash: string): string | null {
  return LIST.exec(hash)?.[1] ?? null;
}

export function hashForList(id: string): string {
  return `#/lists/${id}`;
}
