import { compareRanked } from './rank';
import type { FolderDto, ListDto } from './types';

export interface FolderGroup {
  folder: FolderDto;
  lists: ListDto[];
}

export interface Grouped {
  /** Folders in their order, each with its lists in theirs (a folder with no lists is still shown). */
  groups: FolderGroup[];
  /** Lists in no folder, in their order. This includes lists whose folder was deleted (their stored folder id is stale). */
  loose: ListDto[];
}

/** The sidebar's order: folders with their lists, then the lists that are in no folder (docs/design.md section 5). Each group is in the order the person set by hand; whatever they never placed follows, by name. */
export function groupLists(folders: FolderDto[], lists: ListDto[]): Grouped {
  const known = new Set(folders.map((f) => f.id));
  const groups = [...folders].sort(compareRanked).map((folder) => ({
    folder,
    lists: lists.filter((l) => l.folderId === folder.id).sort(compareRanked),
  }));
  const loose = lists.filter((l) => l.folderId === null || !known.has(l.folderId)).sort(compareRanked);
  return { groups, loose };
}

/** The list the person would see first in the sidebar, so opening the app and deleting lists land somewhere sensible. */
export function firstList(folders: FolderDto[], lists: ListDto[]): ListDto | undefined {
  const { groups, loose } = groupLists(folders, lists);
  return groups.find((g) => g.lists.length > 0)?.lists[0] ?? loose[0];
}
