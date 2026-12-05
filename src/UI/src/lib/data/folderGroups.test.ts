import { describe, expect, it } from 'vitest';

import { firstList, groupLists } from './folderGroups';
import type { FolderDto, ListDto } from './types';

const stamp = '2027-01-01T00:00:00.000Z';
const folder = (id: string, name: string, rank: string | null = null): FolderDto => ({
  id,
  name,
  rank,
  createdAt: stamp,
  updatedAt: stamp,
});
const list = (
  id: string,
  name: string,
  folderId: string | null = null,
  rank: string | null = null,
): ListDto => ({
  id,
  name,
  folderId,
  rank,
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

describe('manual order', () => {
  it('orders folders, the lists in each, and the loose lists by their keys, not their names', () => {
    const { groups, loose } = groupLists(
      [folder('f1', 'Alpha', 'M'), folder('f2', 'Zulu', 'F')],
      [
        list('l1', 'A', 'f1', 'T'),
        list('l2', 'B', 'f1', 'F'),
        list('l3', 'Y', null, 'g'),
        list('l4', 'Z', null, 'B'),
      ],
    );

    expect(names(groups.map((g) => g.folder))).toEqual(['Zulu', 'Alpha']);
    expect(names(groups[1]!.lists)).toEqual(['B', 'A']);
    expect(names(loose)).toEqual(['Z', 'Y']);
  });

  it('puts what was never placed after what was, by name', () => {
    const { groups, loose } = groupLists(
      [folder('f1', 'Alpha'), folder('f2', 'Zulu', 'F'), folder('f3', 'Mid')],
      [list('l1', 'B'), list('l2', 'A'), list('l3', 'Z', null, 'F')],
    );

    expect(names(groups.map((g) => g.folder))).toEqual(['Zulu', 'Alpha', 'Mid']);
    expect(names(loose)).toEqual(['Z', 'A', 'B']);
  });

  it('keeps a list whose folder was deleted among the loose lists by its own key', () => {
    const { loose } = groupLists([], [list('l1', 'Orphan', 'gone', 'B'), list('l2', 'Plain', null, 'A')]);

    expect(names(loose)).toEqual(['Plain', 'Orphan']);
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
