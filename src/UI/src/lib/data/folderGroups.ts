import type { FolderDto, ListDto } from './types';

export interface FolderGroup {
  folder: FolderDto;
  lists: ListDto[];
}

export interface Grouped {
  /** Folders by name, each with its lists by name (a folder with no lists is still shown). */
  groups: FolderGroup[];
  /** Lists in no folder, by name. This includes lists whose folder was deleted (their stored folder id is stale). */
  loose: ListDto[];
}

const byName = <T extends { name: string; id: string }>(a: T, b: T) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The sidebar's order: folders by name with their lists, then the lists that are in no folder (docs/design.md section 5). */
export function groupLists(folders: FolderDto[], lists: ListDto[]): Grouped {
  const known = new Set(folders.map((f) => f.id));
  const groups = [...folders].sort(byName).map((folder) => ({
    folder,
    lists: lists.filter((l) => l.folderId === folder.id).sort(byName),
  }));
  const loose = lists.filter((l) => l.folderId === null || !known.has(l.folderId)).sort(byName);
  return { groups, loose };
}

/** The list the person would see first in the sidebar, so opening the app and deleting lists land somewhere sensible. */
export function firstList(folders: FolderDto[], lists: ListDto[]): ListDto | undefined {
  const { groups, loose } = groupLists(folders, lists);
  return groups.find((g) => g.lists.length > 0)?.lists[0] ?? loose[0];
}
