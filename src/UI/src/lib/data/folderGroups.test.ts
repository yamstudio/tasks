import { describe, expect, it } from 'vitest';

import { firstList, groupLists } from './folderGroups';
import type { FolderDto, ListDto } from './types';

const stamp = '2027-01-01T00:00:00.000Z';
const folder = (id: string, name: string): FolderDto => ({ id, name, createdAt: stamp, updatedAt: stamp });
const list = (id: string, name: string, folderId: string | null = null): ListDto => ({
  id,
  name,
  folderId,
  createdAt: stamp,
  updatedAt: stamp,
});

const names = (rows: { name: string }[]) => rows.map((r) => r.name);

describe('groupLists', () => {
  it('puts folders by name first, each with its lists by name, then the lists in no folder', () => {
    const { groups, loose } = groupLists(
      [folder('f2', 'Work'), folder('f1', 'Home')],
      [
        list('l1', 'Zed', 'f1'),
        list('l2', 'Loose B'),
        list('l3', 'Alpha', 'f1'),
        list('l4', 'Memo', 'f2'),
        list('l5', 'Loose A'),
      ],
    );

    expect(groups.map((g) => g.folder.name)).toEqual(['Home', 'Work']);
    expect(names(groups[0]!.lists)).toEqual(['Alpha', 'Zed']);
    expect(names(groups[1]!.lists)).toEqual(['Memo']);
    expect(names(loose)).toEqual(['Loose A', 'Loose B']);
  });

  it('still shows a folder with no lists', () => {
    const { groups } = groupLists([folder('f1', 'Empty')], []);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.lists).toEqual([]);
  });

  it('treats a list whose folder is gone as being in no folder', () => {
    const { groups, loose } = groupLists(
      [folder('f1', 'Home')],
      [list('l1', 'Orphan', 'deleted-folder'), list('l2', 'Kept', 'f1')],
    );

    expect(names(groups[0]!.lists)).toEqual(['Kept']);
    expect(names(loose)).toEqual(['Orphan']);
  });

  it('breaks ties between equal names by id, so the order never flickers', () => {
    const { loose } = groupLists([], [list('b', 'Same'), list('a', 'Same')]);

    expect(loose.map((l) => l.id)).toEqual(['a', 'b']);
  });
});

describe('firstList', () => {
  it('is the first list of the first folder that has one, else the first loose list', () => {
    const folders = [folder('f1', 'Empty'), folder('f2', 'Home')];

    expect(firstList(folders, [list('l1', 'Loose'), list('l2', 'Inside', 'f2')])?.name).toBe('Inside');
    expect(firstList(folders, [list('l1', 'Loose')])?.name).toBe('Loose');
    expect(firstList(folders, [])).toBeUndefined();
  });
});
