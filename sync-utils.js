(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QrSyncUtils = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TOKEN_STORAGE_KEY = 'qr-saved-token';
  const REMEMBER_TOKEN_KEY = 'qr-remember-token';
  const DEFAULT_REMEMBER_TOKEN = false;

  function normalizeItem(item) {
    return {
      id: String(item.id),
      name: typeof item.name === 'string' ? item.name.slice(0, 200) : '',
      url: typeof item.url === 'string' ? item.url : '',
      enabled: item.enabled !== false
    };
  }

  function itemsEqual(a, b) {
    if (!a || !b) return false;
    const na = normalizeItem(a);
    const nb = normalizeItem(b);
    return (
      na.id === nb.id &&
      na.name === nb.name &&
      na.url === nb.url &&
      na.enabled === nb.enabled
    );
  }

  function itemListsEqual(listA, listB) {
    if (!Array.isArray(listA) || !Array.isArray(listB) || listA.length !== listB.length) {
      return false;
    }
    for (let i = 0; i < listA.length; i++) {
      if (!itemsEqual(listA[i], listB[i])) return false;
    }
    return true;
  }

  function isIdCollision(remoteItem, localItem, baseItem) {
    const bothNonEmptySameUrl = remoteItem.url !== '' && remoteItem.url === localItem.url;
    if (!baseItem) {
      return (remoteItem.url !== localItem.url || remoteItem.name !== localItem.name) && !bothNonEmptySameUrl;
    }
    if (baseItem.url === '') {
      if (bothNonEmptySameUrl) return false;
      if (remoteItem.url !== '' && localItem.url !== '' && remoteItem.url !== localItem.url) {
        return true;
      }
      if (
        remoteItem.name !== '' &&
        localItem.name !== '' &&
        remoteItem.name !== localItem.name &&
        remoteItem.name !== baseItem.name &&
        localItem.name !== baseItem.name
      ) {
        return true;
      }
    }
    return false;
  }

  function mergeDraftWithRemote(remoteItems, localItems, options = {}) {
    const remoteList = Array.isArray(remoteItems) ? remoteItems.map(normalizeItem) : [];
    const localList = Array.isArray(localItems) ? localItems.map(normalizeItem) : [];
    const baseList = Array.isArray(options.baseItems) ? options.baseItems.map(normalizeItem) : null;
    const resolveConflicts = options.resolveConflicts || null; // null | 'local' | 'remote'

    const remoteMap = new Map(remoteList.map(x => [x.id, x]));
    const localMap = new Map(localList.map(x => [x.id, x]));
    const baseMap = baseList ? new Map(baseList.map(x => [x.id, x])) : null;

    const usedIds = new Set();
    for (const x of remoteList) usedIds.add(x.id);
    for (const x of localList) usedIds.add(x.id);
    if (baseList) {
      for (const x of baseList) usedIds.add(x.id);
    }
    let maxNumericId = 0;
    for (const id of usedIds) {
      if (/^\d+$/.test(id)) {
        const num = Number(id);
        if (Number.isSafeInteger(num) && num > maxNumericId) {
          maxNumericId = num;
        }
      }
    }
    function allocateNextId() {
      let candidate = maxNumericId + 1;
      while (usedIds.has(String(candidate).padStart(3, '0'))) {
        candidate++;
      }
      maxNumericId = candidate;
      const nextId = String(candidate).padStart(3, '0');
      usedIds.add(nextId);
      return nextId;
    }

    const merged = [];
    const conflicts = [];
    const renumbered = [];
    const renumberedLocals = [];
    const sharedBlankIds = [];
    let localAddedCount = 0;
    let localModifiedCount = 0;
    let remoteUpdatedCount = 0;
    let resolvedConflictCount = 0;

    for (const remoteItem of remoteList) {
      const localItem = localMap.get(remoteItem.id);
      if (!localItem) {
        merged.push(normalizeItem(remoteItem));
        continue;
      }

      if (itemsEqual(remoteItem, localItem)) {
        merged.push(normalizeItem(remoteItem));
        if (baseMap && !baseMap.has(remoteItem.id) && remoteItem.url === '') {
          sharedBlankIds.push(remoteItem.id);
        }
        continue;
      }

      const baseItem = baseMap ? baseMap.get(remoteItem.id) : null;
      if (baseItem && itemsEqual(remoteItem, baseItem)) {
        merged.push(normalizeItem(localItem));
        localModifiedCount++;
        continue;
      }
      if (baseItem && itemsEqual(localItem, baseItem)) {
        merged.push(normalizeItem(remoteItem));
        remoteUpdatedCount++;
        continue;
      }

      if (isIdCollision(remoteItem, localItem, baseItem)) {
        merged.push(normalizeItem(remoteItem));
        const newId = allocateNextId();
        const movedLocal = normalizeItem({ ...localItem, id: newId });
        renumberedLocals.push(movedLocal);
        renumbered.push({
          from: remoteItem.id,
          to: newId,
          remote: normalizeItem(remoteItem),
          local: normalizeItem(localItem)
        });
        continue;
      }

      conflicts.push({
        id: remoteItem.id,
        remote: normalizeItem(remoteItem),
        local: normalizeItem(localItem)
      });

      if (resolveConflicts === 'local') {
        merged.push(normalizeItem(localItem));
        localModifiedCount++;
        resolvedConflictCount++;
      } else if (resolveConflicts === 'remote') {
        merged.push(normalizeItem(remoteItem));
        resolvedConflictCount++;
      } else {
        merged.push(normalizeItem(remoteItem));
      }
    }

    for (const localItem of localList) {
      if (!remoteMap.has(localItem.id)) {
        merged.push(normalizeItem(localItem));
        localAddedCount++;
      }
    }

    for (const moved of renumberedLocals) {
      merged.push(moved);
    }

    const unresolvedConflicts = resolveConflicts ? [] : conflicts;
    const hasConflicts = unresolvedConflicts.length > 0;
    const hasChanges = !itemListsEqual(merged, remoteList);

    return {
      ok: !hasConflicts,
      hasConflicts,
      hasChanges,
      items: merged,
      conflicts,
      renumbered,
      sharedBlankIds,
      stats: {
        remoteCount: remoteList.length,
        localCount: localList.length,
        mergedCount: merged.length,
        localAddedCount,
        localModifiedCount,
        remoteUpdatedCount,
        conflictCount: conflicts.length,
        resolvedConflictCount,
        renumberedCount: renumbered.length
      }
    };
  }

  function formatItemBrief(item) {
    const name = item.name || '（未命名）';
    const url = item.url || '（待開通）';
    const state = item.enabled === false ? '停用' : '啟用';
    return `${name}｜${url}｜${state}`;
  }

  function formatConflictPrompt(conflicts) {
    const list = Array.isArray(conflicts) ? conflicts : [];
    const ids = list.map(c => c.id);
    const preview = list.slice(0, 6).map(c =>
      `• 編號 ${c.id}\n  遠端：${formatItemBrief(c.remote)}\n  本機：${formatItemBrief(c.local)}`
    ).join('\n');
    const more = list.length > 6 ? `\n…另有 ${list.length - 6} 筆衝突（共 ${list.length} 筆）` : '';
    return [
      `自動合併時偵測到 ${list.length} 筆編號衝突：${ids.join('、')}`,
      '',
      preview + more,
      '',
      '按「確定」將以本機草稿覆蓋上述衝突編號並立即發布（遠端其餘項目與本機新增項目都會保留）。',
      '按「取消」不發布、不改動任何資料。'
    ].join('\n');
  }

  function formatRenumberPrompt(renumbered) {
    const list = Array.isArray(renumbered) ? renumbered : [];
    const mapping = list.map(r => `${r.from} → ${r.to}`).join('、');
    const preview = list.slice(0, 6).map(r =>
      `• ${r.from} → ${r.to}\n  遠端（保留 ${r.from}）：${formatItemBrief(r.remote)}\n  本機（改為 ${r.to}）：${formatItemBrief(r.local)}`
    ).join('\n');
    const more = list.length > 6
      ? `\n…另有 ${list.length - 6} 筆撞號（共 ${list.length} 筆，其餘對應：${list.slice(6).map(r => `${r.from} → ${r.to}`).join('、')}）`
      : '';
    const first = list[0];
    const notice = list.length === 1 && first
      ? `遠端 ${first.from} 保留不動；你這台印過的 ${first.from} 貼紙若是給本機這位客人，必須改印 ${first.to}。按取消不發布。`
      : `遠端原號（${list.map(r => r.from).join('、')}）保留不動；你這台印過的原號貼紙若是給本機這位客人，必須改印對應新號（${mapping}）。按取消不發布。`;
    return [
      `自動合併時偵測到 ${list.length} 筆編號撞號，將保留遠端原號、本機順延新號：${mapping}`,
      '',
      preview + more,
      '',
      notice
    ].join('\n');
  }

  function formatMergeSummary(mergeResult) {
    const s = mergeResult && mergeResult.stats ? mergeResult.stats : {};
    const renumbered = mergeResult && Array.isArray(mergeResult.renumbered) ? mergeResult.renumbered : [];
    const sharedBlankIds = mergeResult && Array.isArray(mergeResult.sharedBlankIds) ? mergeResult.sharedBlankIds : [];
    const parts = [];
    if (s.localAddedCount > 0) parts.push(`本機新增 ${s.localAddedCount} 筆`);
    if (renumbered.length > 0) {
      parts.push(`撞號順延 ${renumbered.map(r => `${r.from}→${r.to}`).join('、')}`);
    }
    if (s.resolvedConflictCount > 0) {
      const cleanMod = Math.max(0, (s.localModifiedCount || 0) - s.resolvedConflictCount);
      if (cleanMod > 0) parts.push(`本機修改 ${cleanMod} 筆`);
      parts.push(`本機覆蓋衝突 ${s.resolvedConflictCount} 筆`);
    } else if (s.localModifiedCount > 0) {
      parts.push(`本機修改 ${s.localModifiedCount} 筆`);
    }
    const blankNote = sharedBlankIds.length > 0
      ? `（提醒：這些空白碼 ${sharedBlankIds.join('、')} 兩台都建立過，若都印出請勿分給不同客人）`
      : '';
    if (parts.length === 0) {
      return `已自動同步遠端 ${s.remoteCount || 0} 筆，沒有待發布的變更。${blankNote}`;
    }
    return `已自動合併遠端 ${s.remoteCount || 0} 筆＋${parts.join('、')}並發布${blankNote}`;
  }

  function findImportChangedUrlIds(currentItems, importedItems) {
    const currentList = Array.isArray(currentItems) ? currentItems.map(normalizeItem) : [];
    const importedList = Array.isArray(importedItems) ? importedItems.map(normalizeItem) : [];
    const importedMap = new Map(importedList.map(x => [x.id, x]));
    const changedIds = [];
    for (const cur of currentList) {
      if (!cur.url) continue;
      const next = importedMap.get(cur.id);
      if (!next || next.url !== cur.url) {
        changedIds.push(cur.id);
      }
    }
    return changedIds;
  }

  function formatImportConfirm(currentItems, importedItems) {
    const changedIds = findImportChangedUrlIds(currentItems, importedItems);
    if (changedIds.length === 0) {
      return '匯入會取代目前草稿，是否繼續？';
    }
    const shown = changedIds.slice(0, 20).join('、');
    const more = changedIds.length > 20 ? `…等共 ${changedIds.length} 組` : `（共 ${changedIds.length} 組）`;
    return `匯入會取代目前草稿，以下目前網址非空的編號在匯入後會變不同（含變空或消失）：\n${shown}${more}\n\n是否繼續？`;
  }

  function createBackupPayload(items) {
    const list = Array.isArray(items) ? items.map(normalizeItem) : [];
    return {
      version: 1,
      items: list
    };
  }

  function restoreTokenState(storage) {
    if (!storage) return { remember: DEFAULT_REMEMBER_TOKEN, token: '' };
    try {
      const remember = storage.getItem(REMEMBER_TOKEN_KEY) === '1';
      if (!remember) {
        return { remember: false, token: '' };
      }
      const raw = storage.getItem(TOKEN_STORAGE_KEY);
      return {
        remember: true,
        token: typeof raw === 'string' ? raw : ''
      };
    } catch {
      return { remember: false, token: '' };
    }
  }

  function setRememberToken(storage, remember, currentToken = '') {
    const enabled = Boolean(remember);
    if (!storage) return { remember: enabled, saved: false };
    try {
      if (!enabled) {
        storage.removeItem(TOKEN_STORAGE_KEY);
        storage.removeItem(REMEMBER_TOKEN_KEY);
        return { remember: false, saved: false };
      }
      storage.setItem(REMEMBER_TOKEN_KEY, '1');
      const trimmed = typeof currentToken === 'string' ? currentToken.trim() : '';
      if (trimmed) {
        storage.setItem(TOKEN_STORAGE_KEY, trimmed);
        return { remember: true, saved: true };
      }
      storage.removeItem(TOKEN_STORAGE_KEY);
      return { remember: true, saved: false };
    } catch {
      return { remember: enabled, saved: false };
    }
  }

  function syncRememberedToken(storage, remember, currentToken = '') {
    if (!storage) return false;
    if (!remember) {
      try { storage.removeItem(TOKEN_STORAGE_KEY); } catch {}
      return false;
    }
    return setRememberToken(storage, true, currentToken).saved;
  }

  function clearSavedToken(storage) {
    if (!storage) return;
    try {
      storage.removeItem(TOKEN_STORAGE_KEY);
      storage.removeItem(REMEMBER_TOKEN_KEY);
    } catch {}
  }

  async function executePublishFlow(deps) {
    const {
      connected,
      sha,
      localItems,
      baseItems,
      config,
      validate,
      createRevision,
      fetchRemote,
      putRemote,
      confirmRenumber,
      confirmConflict
    } = deps;

    const before = await fetchRemote(config);

    if (connected && before.sha === sha) {
      const snapshot = validate({
        version: 1,
        revision: createRevision(),
        items: structuredClone(localItems)
      });
      const response = await putRemote(config, snapshot, sha);
      return {
        status: 'published',
        autoMerged: false,
        snapshot,
        newSha: response.content.sha,
        commitSha: response.commit && response.commit.sha,
        mergeResult: null,
        renumbered: [],
        summary: ''
      };
    }

    // Unconnected path OR connected with remote SHA changed: smart-merge with latest remote
    const remoteData = validate(before.data);
    let mergeResult = mergeDraftWithRemote(remoteData.items, localItems, { baseItems });

    if (mergeResult.renumbered.length > 0) {
      const promptText = formatRenumberPrompt(mergeResult.renumbered);
      const confirmed = confirmRenumber ? await confirmRenumber(promptText, mergeResult.renumbered) : false;
      if (!confirmed) {
        return {
          status: 'cancelled',
          autoMerged: false,
          renumbered: mergeResult.renumbered,
          conflicts: mergeResult.conflicts,
          summary: `已取消發布，未改動任何資料。撞號順延：${mergeResult.renumbered.map(r => `${r.from}→${r.to}`).join('、')}`
        };
      }
    }

    if (mergeResult.hasConflicts) {
      const promptText = formatConflictPrompt(mergeResult.conflicts);
      const confirmed = confirmConflict ? await confirmConflict(promptText, mergeResult.conflicts) : false;
      if (!confirmed) {
        return {
          status: 'cancelled',
          autoMerged: false,
          renumbered: mergeResult.renumbered,
          conflicts: mergeResult.conflicts,
          summary: `已取消發布，未改動任何資料。衝突編號：${mergeResult.conflicts.map(c => c.id).join('、')}`
        };
      }
      mergeResult = mergeDraftWithRemote(remoteData.items, localItems, {
        baseItems,
        resolveConflicts: 'local'
      });
    }

    if (!mergeResult.hasChanges) {
      return {
        status: 'synced_no_changes',
        autoMerged: true,
        items: mergeResult.items,
        newSha: before.sha,
        mergeResult,
        renumbered: [],
        summary: formatMergeSummary(mergeResult)
      };
    }

    const snapshot = validate({
      version: 1,
      revision: createRevision(),
      items: structuredClone(mergeResult.items)
    });
    const response = await putRemote(config, snapshot, before.sha);
    return {
      status: 'published',
      autoMerged: true,
      snapshot,
      newSha: response.content.sha,
      commitSha: response.commit && response.commit.sha,
      mergeResult,
      renumbered: mergeResult.renumbered,
      summary: formatMergeSummary(mergeResult)
    };
  }

  return {
    TOKEN_STORAGE_KEY,
    REMEMBER_TOKEN_KEY,
    DEFAULT_REMEMBER_TOKEN,
    normalizeItem,
    itemsEqual,
    itemListsEqual,
    isIdCollision,
    mergeDraftWithRemote,
    formatRenumberPrompt,
    formatConflictPrompt,
    formatMergeSummary,
    findImportChangedUrlIds,
    formatImportConfirm,
    createBackupPayload,
    restoreTokenState,
    setRememberToken,
    syncRememberedToken,
    clearSavedToken,
    executePublishFlow
  };
});
