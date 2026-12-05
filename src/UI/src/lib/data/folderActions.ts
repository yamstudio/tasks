import type { Api } from './api';
import { groupLists } from './folderGroups';
import { canMove as canMoveRanked, planMove, planPlace, type Move, type RankChange } from './rank';
import { sortedByName, type AppState } from './state';
import type { ListDto, PatchFolderRequest, PatchListRequest } from './types';

// Everything about organising folders and lists (renaming, putting a list in a folder, manual order). Split out of
// the store: it needs only the api and four hooks into the store's state, and does not touch tasks or the open list.

/** What the actions need from the store that owns the state. */
export interface StoreContext {
  api: Api;
  getState: () => AppState;
  set: (change: Partial<AppState>) => void;
  fail: (error: unknown) => void;
  /** Called after every change to the lists or folders made here, so an older fetch cannot overwrite it. */
  touchLists: () => void;
}

export function createFolderActions({ api, getState, set, fail, touchLists }: StoreContext) {
  // The groups a folder or a list can be reordered within, in the order the sidebar shows them.
  const folderOrder = () => {
    const state = getState();
    return groupLists(state.folders, state.lists).groups.map((g) => g.folder);
  };
  const listGroupOf = (id: string): ListDto[] | undefined => {
    const state = getState();
    const { groups, loose } = groupLists(state.folders, state.lists);
    return [...groups.map((g) => g.lists), loose].find((group) => group.some((l) => l.id === id));
  };

  async function patchListInPlace(id: string, patch: PatchListRequest) {
    try {
      const saved = await api.patchList(id, patch);
      touchLists();
      set({ lists: sortedByName(getState().lists.map((l) => (l.id === id ? saved : l))) });
    } catch (error) {
      fail(error);
    }
  }

  async function writeFolderRanks(changes: RankChange[]) {
    try {
      for (const change of changes) {
        const saved = await api.patchFolder(change.id, { rank: change.rank });
        touchLists();
        set({ folders: sortedByName(getState().folders.map((f) => (f.id === change.id ? saved : f))) });
      }
    } catch (error) {
      fail(error);
    }
  }

  /** Writes the new keys, one edit per list; `moved` also puts that list in its new folder, in its own edit. */
  async function writeListChanges(changes: RankChange[], moved?: { id: string; folderId: string | null }) {
    const edits = new Map<string, PatchListRequest>(changes.map((c) => [c.id, { rank: c.rank }]));
    if (moved) edits.set(moved.id, { ...edits.get(moved.id), folderId: moved.folderId });
    try {
      for (const [id, patch] of edits) {
        const saved = await api.patchList(id, patch);
        touchLists();
        set({ lists: sortedByName(getState().lists.map((l) => (l.id === id ? saved : l))) });
      }
    } catch (error) {
      fail(error);
    }
  }

  return {
    renameList: (id: string, name: string) => patchListInPlace(id, { name }),

    /**
     * Puts a list in a folder, or (with null) takes it out of its folder. It lands last there: its old place among
     * the lists of another folder means nothing, so its key is dropped and it sorts after the ones placed by hand.
     */
    moveList(id: string, folderId: string | null) {
      const current = getState().lists.find((l) => l.id === id);
      return patchListInPlace(id, current?.rank != null ? { folderId, rank: null } : { folderId });
    },

    /** Whether the folder can move that way (false at the edge of its group), so a menu can leave the choice out. */
    canMoveFolder: (id: string, move: Move) => canMoveRanked(folderOrder(), id, move),
    canMoveList: (id: string, move: Move) => canMoveRanked(listGroupOf(id) ?? [], id, move),

    /** Moves a folder up, down, to the top or to the bottom among the folders. */
    moveFolderTo: (id: string, move: Move) => writeFolderRanks(planMove(folderOrder(), id, move)),

    /** Moves a list up, down, to the top or to the bottom among the lists in the same folder (or outside any). */
    moveListTo: (id: string, move: Move) => writeListChanges(planMove(listGroupOf(id) ?? [], id, move)),

    /** Puts a folder at `index` among the folders (what dropping it there means). */
    async placeFolder(id: string, index: number) {
      const folder = getState().folders.find((f) => f.id === id);
      if (folder) await writeFolderRanks(planPlace(folderOrder(), folder, index));
    },

    /**
     * Puts a list at `index` among the lists of `folderId` (null: outside any folder). Dropping it where it already
     * is does nothing; dropping it into another folder changes its folder and its place in one edit.
     */
    async placeList(id: string, folderId: string | null, index: number) {
      const state = getState();
      const list = state.lists.find((l) => l.id === id);
      if (!list) return;
      const current = state.folders.some((f) => f.id === list.folderId) ? list.folderId : null;
      const { groups, loose } = groupLists(state.folders, state.lists);
      const destination =
        folderId === null ? loose : (groups.find((g) => g.folder.id === folderId)?.lists ?? []);
      await writeListChanges(
        planPlace(destination, list, index),
        current === folderId ? undefined : { id, folderId },
      );
    },

    async createFolder(name: string) {
      const text = name.trim();
      if (!text) return;
      try {
        const folder = await api.createFolder(text);
        touchLists();
        set({ folders: sortedByName([...getState().folders, folder]) });
      } catch (error) {
        fail(error);
      }
    },

    async renameFolder(id: string, name: string) {
      const patch: PatchFolderRequest = { name };
      try {
        const saved = await api.patchFolder(id, patch);
        touchLists();
        set({ folders: sortedByName(getState().folders.map((f) => (f.id === id ? saved : f))) });
      } catch (error) {
        fail(error);
      }
    },

    /** Deletes the folder only. Its lists stay, with their tasks, and show up outside any folder. */
    async deleteFolder(id: string) {
      try {
        await api.deleteFolder(id);
      } catch (error) {
        fail(error);
        return;
      }
      touchLists();
      set({ folders: getState().folders.filter((f) => f.id !== id) });
    },
  };
}
