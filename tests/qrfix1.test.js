'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SyncUtils = require(path.join(ROOT, 'sync-utils.js'));
const StickerLayout = require(path.join(ROOT, 'sticker-layout.js'));
const SwUpdate = require(path.join(ROOT, 'sw-update.js'));

const CFG = {
  owner: 'example',
  repo: 'qr-links',
  branch: 'main',
  base: 'https://example.github.io/qr-links/'
};

function validateFixture(data) {
  if (!data || !Array.isArray(data.items) || data.items.length > 2000) {
    throw new Error('清單格式錯誤或超過 2,000 組。');
  }
  const ids = new Set();
  return {
    ...data,
    items: data.items.map(x => {
      if (!x || typeof x.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(x.id) || ids.has(x.id)) {
        throw new Error('編號格式錯誤或重複。');
      }
      ids.add(x.id);
      if (typeof x.name !== 'string' || typeof x.url !== 'string') {
        throw new Error('名稱與網址格式錯誤。');
      }
      if (x.url) {
        const u = new URL(x.url);
        if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) {
          throw new Error('目的網址只接受 http/https，不能包含帳號密碼。');
        }
      }
      return { id: x.id, name: x.name.slice(0, 200), url: x.url, enabled: x.enabled !== false };
    })
  };
}

function makeBaseRange(count) {
  return Array.from({ length: count }, (_, i) => {
    const id = String(i + 1).padStart(3, '0');
    return { id, name: `貼圖 ${id}`, url: `https://example.com/${id}`, enabled: true };
  });
}

// =========================================================================
// Fix A: Collision auto-renumbering (Spec Section 2 & 5 tests 1–11)
// =========================================================================

test('qrfix1 #1: base 001-038, remote adds 039=A, local adds 039=B -> confirmRenumber keeps 039=A and moves local to 040=B with 1 PUT', async () => {
  const base = makeBaseRange(38);
  const remote = [...base, { id: '039', name: '客人 A', url: 'https://example.com/a', enabled: true }];
  const local = [...base, { id: '039', name: '客人 B', url: 'https://example.com/b', enabled: true }];

  let putCount = 0;
  let putSnapshot = null;
  let receivedPrompt = '';
  let receivedRenumbered = null;

  const res = await SyncUtils.executePublishFlow({
    connected: false,
    sha: null,
    localItems: local,
    baseItems: base,
    config: CFG,
    validate: validateFixture,
    createRevision: () => 'rev-1',
    fetchRemote: async () => ({ sha: 'sha-r1', data: { version: 1, items: remote } }),
    putRemote: async (_c, snapshot, targetSha) => {
      putCount++;
      putSnapshot = { snapshot, targetSha };
      return { content: { sha: 'sha-r2' }, commit: { sha: 'c-2' } };
    },
    confirmRenumber: (promptText, renumbered) => {
      receivedPrompt = promptText;
      receivedRenumbered = renumbered;
      return true;
    },
    confirmConflict: () => {
      throw new Error('should not call confirmConflict for collision');
    }
  });

  assert.equal(res.status, 'published');
  assert.equal(putCount, 1);
  assert.equal(putSnapshot.targetSha, 'sha-r1');
  assert.equal(receivedRenumbered.length, 1);
  assert.equal(receivedRenumbered[0].from, '039');
  assert.equal(receivedRenumbered[0].to, '040');
  assert(receivedPrompt.includes('039 → 040'));
  assert(receivedPrompt.includes('遠端 039 保留不動'));
  assert(receivedPrompt.includes('必須改印 040'));
  assert(receivedPrompt.includes('按取消不發布'));
  assert(res.summary.includes('撞號順延 039→040'));

  const item039 = putSnapshot.snapshot.items.find(x => x.id === '039');
  const item040 = putSnapshot.snapshot.items.find(x => x.id === '040');
  assert.deepEqual(item039, { id: '039', name: '客人 A', url: 'https://example.com/a', enabled: true });
  assert.deepEqual(item040, { id: '040', name: '客人 B', url: 'https://example.com/b', enabled: true });
  assert.equal(putSnapshot.snapshot.items[putSnapshot.snapshot.items.length - 1].id, '040');
});

test('qrfix1 #2: collision cancelled or missing confirmRenumber -> cancelled, 0 PUTs, inputs untouched', async () => {
  const base = makeBaseRange(38);
  const remote = [...base, { id: '039', name: '客人 A', url: 'https://example.com/a', enabled: true }];
  const local = [...base, { id: '039', name: '客人 B', url: 'https://example.com/b', enabled: true }];
  const localSnapshotBefore = structuredClone(local);
  const remoteSnapshotBefore = structuredClone(remote);

  // User cancels
  {
    let putCount = 0;
    const res = await SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: local,
      baseItems: base,
      config: CFG,
      validate: validateFixture,
      createRevision: () => 'rev-cancel',
      fetchRemote: async () => ({ sha: 'sha-1', data: { version: 1, items: remote } }),
      putRemote: async () => {
        putCount++;
        return { content: { sha: 'sha-2' } };
      },
      confirmRenumber: () => false
    });
    assert.equal(res.status, 'cancelled');
    assert.equal(putCount, 0);
    assert.deepEqual(local, localSnapshotBefore);
    assert.deepEqual(remote, remoteSnapshotBefore);
  }

  // confirmRenumber omitted
  {
    let putCount = 0;
    const res = await SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: local,
      baseItems: base,
      config: CFG,
      validate: validateFixture,
      createRevision: () => 'rev-missing',
      fetchRemote: async () => ({ sha: 'sha-1', data: { version: 1, items: remote } }),
      putRemote: async () => {
        putCount++;
        return { content: { sha: 'sha-2' } };
      }
    });
    assert.equal(res.status, 'cancelled');
    assert.equal(putCount, 0);
    assert.deepEqual(local, localSnapshotBefore);
  }
});

test('qrfix1 #3: local also has non-colliding 040 -> 039 moves to 041; multiple collisions get consecutive unique IDs without backfilling holes', () => {
  // Hole at 002 in base/remote/local must NOT be backfilled
  const base = [
    { id: '001', name: '一', url: 'https://example.com/1', enabled: true },
    { id: '003', name: '三', url: 'https://example.com/3', enabled: true }
  ];
  const remote = [
    ...base,
    { id: '039', name: '遠端 39', url: 'https://example.com/r39', enabled: true }
  ];
  const local = [
    ...base,
    { id: '039', name: '本機 39', url: 'https://example.com/l39', enabled: true },
    { id: '040', name: '本機 40', url: 'https://example.com/l40', enabled: true }
  ];

  const m1 = SyncUtils.mergeDraftWithRemote(remote, local, { baseItems: base });
  assert.equal(m1.conflicts.length, 0);
  assert.equal(m1.renumbered.length, 1);
  assert.equal(m1.renumbered[0].from, '039');
  assert.equal(m1.renumbered[0].to, '041');
  assert.equal(m1.stats.renumberedCount, 1);
  assert.deepEqual(m1.items.map(x => x.id), ['001', '003', '039', '040', '041']);

  // Two collisions (039 and 040) plus local 041 -> consecutive 042 and 043
  const remote2 = [
    ...base,
    { id: '039', name: '遠端 39', url: 'https://example.com/r39', enabled: true },
    { id: '040', name: '遠端 40', url: 'https://example.com/r40', enabled: true }
  ];
  const local2 = [
    ...base,
    { id: '039', name: '本機 39', url: 'https://example.com/l39', enabled: true },
    { id: '040', name: '本機 40', url: 'https://example.com/l40', enabled: true },
    { id: '041', name: '本機 41', url: 'https://example.com/l41', enabled: true }
  ];

  const m2 = SyncUtils.mergeDraftWithRemote(remote2, local2, { baseItems: base });
  assert.equal(m2.renumbered.length, 2);
  assert.deepEqual(m2.renumbered.map(r => [r.from, r.to]), [['039', '042'], ['040', '043']]);
  assert.deepEqual(m2.items.map(x => x.id), ['001', '003', '039', '040', '041', '042', '043']);
});

test('qrfix1 #4: blank QR code filled with different URLs on both sides -> collision; only one side filled -> clean 3-way merge', () => {
  const base = [{ id: '010', name: '', url: '', enabled: true }];

  // Both filled different URLs -> collision
  const both = SyncUtils.mergeDraftWithRemote(
    [{ id: '010', name: 'A', url: 'https://example.com/a', enabled: true }],
    [{ id: '010', name: 'B', url: 'https://example.com/b', enabled: true }],
    { baseItems: base }
  );
  assert.equal(both.conflicts.length, 0);
  assert.equal(both.renumbered.length, 1);
  assert.equal(both.renumbered[0].from, '010');
  assert.equal(both.renumbered[0].to, '011');
  assert.equal(both.items[0].url, 'https://example.com/a');
  assert.equal(both.items[1].id, '011');
  assert.equal(both.items[1].url, 'https://example.com/b');

  // Only local filled URL, remote untouched -> clean merge, no collision
  const localOnly = SyncUtils.mergeDraftWithRemote(
    [{ id: '010', name: '', url: '', enabled: true }],
    [{ id: '010', name: 'B', url: 'https://example.com/b', enabled: true }],
    { baseItems: base }
  );
  assert.equal(localOnly.conflicts.length, 0);
  assert.equal(localOnly.renumbered.length, 0);
  assert.equal(localOnly.items.length, 1);
  assert.equal(localOnly.items[0].url, 'https://example.com/b');

  // Only remote filled URL, local untouched -> clean merge, no collision
  const remoteOnly = SyncUtils.mergeDraftWithRemote(
    [{ id: '010', name: 'A', url: 'https://example.com/a', enabled: true }],
    [{ id: '010', name: '', url: '', enabled: true }],
    { baseItems: base }
  );
  assert.equal(remoteOnly.conflicts.length, 0);
  assert.equal(remoteOnly.renumbered.length, 0);
  assert.equal(remoteOnly.items.length, 1);
  assert.equal(remoteOnly.items[0].url, 'https://example.com/a');
});

test('qrfix1 #5: on blank base, one side changes only name and other side fills only URL -> general conflict', () => {
  const base = [{ id: '010', name: '空白碼', url: '', enabled: true }];
  const remote = [{ id: '010', name: '改名而已', url: '', enabled: true }];
  const local = [{ id: '010', name: '空白碼', url: 'https://example.com/only-url', enabled: true }];

  const res = SyncUtils.mergeDraftWithRemote(remote, local, { baseItems: base });
  assert.equal(res.renumbered.length, 0);
  assert.equal(res.hasConflicts, true);
  assert.deepEqual(res.conflicts.map(c => c.id), ['010']);
});

test('qrfix1 #6: base.url non-empty and both sides modified -> general conflict with normal overwrite flow', async () => {
  const base = [{ id: '005', name: '舊名', url: 'https://example.com/orig', enabled: true }];
  const remote = [{ id: '005', name: '遠端改', url: 'https://example.com/r', enabled: true }];
  const local = [{ id: '005', name: '本機改', url: 'https://example.com/l', enabled: true }];

  const merged = SyncUtils.mergeDraftWithRemote(remote, local, { baseItems: base });
  assert.equal(merged.renumbered.length, 0);
  assert.equal(merged.hasConflicts, true);
  assert.deepEqual(merged.conflicts.map(c => c.id), ['005']);

  let conflictAsked = false;
  let putSnapshot = null;
  const pub = await SyncUtils.executePublishFlow({
    connected: false,
    sha: null,
    localItems: local,
    baseItems: base,
    config: CFG,
    validate: validateFixture,
    createRevision: () => 'rev-6',
    fetchRemote: async () => ({ sha: 'sha-6', data: { version: 1, items: remote } }),
    putRemote: async (_c, snapshot) => {
      putSnapshot = snapshot;
      return { content: { sha: 'sha-6b' }, commit: { sha: 'c-6' } };
    },
    confirmRenumber: () => {
      throw new Error('should not call confirmRenumber for general conflict');
    },
    confirmConflict: () => {
      conflictAsked = true;
      return true;
    }
  });
  assert.equal(conflictAsked, true);
  assert.equal(pub.status, 'published');
  assert.equal(putSnapshot.items.length, 1);
  assert.equal(putSnapshot.items[0].url, 'https://example.com/l');
});

test('qrfix1 #7: base=null -> different URLs is collision; same non-empty URL differing only in name is general conflict', () => {
  // Different URL -> collision
  const diffUrl = SyncUtils.mergeDraftWithRemote(
    [{ id: '007', name: 'A', url: 'https://example.com/a', enabled: true }],
    [{ id: '007', name: 'B', url: 'https://example.com/b', enabled: true }],
    { baseItems: null }
  );
  assert.equal(diffUrl.conflicts.length, 0);
  assert.equal(diffUrl.renumbered.length, 1);
  assert.equal(diffUrl.renumbered[0].from, '007');
  assert.equal(diffUrl.renumbered[0].to, '008');

  // Same non-empty URL, different name -> general conflict
  const sameUrlDiffName = SyncUtils.mergeDraftWithRemote(
    [{ id: '007', name: 'A', url: 'https://example.com/same', enabled: true }],
    [{ id: '007', name: 'B', url: 'https://example.com/same', enabled: true }],
    { baseItems: null }
  );
  assert.equal(sameUrlDiffName.renumbered.length, 0);
  assert.equal(sameUrlDiffName.hasConflicts, true);
  assert.deepEqual(sameUrlDiffName.conflicts.map(c => c.id), ['007']);
});

test('qrfix1 #8: resolveConflicts="local" with both collision and general conflict never overwrites colliding remote item', () => {
  const base = [
    { id: '001', name: '原始一', url: 'https://example.com/orig1', enabled: true }
  ];
  const remote = [
    { id: '001', name: '遠端改一', url: 'https://example.com/r1', enabled: true },
    { id: '002', name: '遠端撞號二', url: 'https://example.com/r2', enabled: true }
  ];
  const local = [
    { id: '001', name: '本機改一', url: 'https://example.com/l1', enabled: true },
    { id: '002', name: '本機撞號二', url: 'https://example.com/l2', enabled: true }
  ];

  const resolved = SyncUtils.mergeDraftWithRemote(remote, local, {
    baseItems: base,
    resolveConflicts: 'local'
  });

  assert.equal(resolved.ok, true);
  assert.equal(resolved.hasConflicts, false);
  assert.equal(resolved.conflicts.length, 1);
  assert.equal(resolved.conflicts[0].id, '001');
  assert.equal(resolved.renumbered.length, 1);
  assert.deepEqual(resolved.renumbered[0].from, '002');
  assert.deepEqual(resolved.renumbered[0].to, '003');
  assert.deepEqual(resolved.items, [
    { id: '001', name: '本機改一', url: 'https://example.com/l1', enabled: true },
    { id: '002', name: '遠端撞號二', url: 'https://example.com/r2', enabled: true },
    { id: '003', name: '本機撞號二', url: 'https://example.com/l2', enabled: true }
  ]);
});

test('qrfix1 #9: connected + SHA mismatch merges without throwing; connected + matching SHA puts directly', async () => {
  const base = makeBaseRange(2);
  const remoteChanged = [
    ...base,
    { id: '003', name: '他機 003', url: 'https://example.com/r3', enabled: true }
  ];
  const local = [
    ...base,
    { id: '003', name: '本機 003', url: 'https://example.com/l3', enabled: true }
  ];

  // Connected + SHA mismatch -> merges & triggers confirmRenumber, does not throw
  {
    let putTargetSha = null;
    let putItems = null;
    const res = await SyncUtils.executePublishFlow({
      connected: true,
      sha: 'sha-old',
      localItems: local,
      baseItems: base,
      config: CFG,
      validate: validateFixture,
      createRevision: () => 'rev-9a',
      fetchRemote: async () => ({ sha: 'sha-new', data: { version: 1, items: remoteChanged } }),
      putRemote: async (_c, snapshot, targetSha) => {
        putTargetSha = targetSha;
        putItems = snapshot.items;
        return { content: { sha: 'sha-after' }, commit: { sha: 'c-9a' } };
      },
      confirmRenumber: () => true
    });
    assert.equal(res.status, 'published');
    assert.equal(res.autoMerged, true);
    assert.equal(putTargetSha, 'sha-new');
    assert.deepEqual(putItems.map(x => x.id), ['001', '002', '003', '004']);
    assert.equal(putItems[2].url, 'https://example.com/r3');
    assert.equal(putItems[3].url, 'https://example.com/l3');
  }

  // Connected + SHA matches -> puts directly without merge
  {
    let putTargetSha = null;
    const res = await SyncUtils.executePublishFlow({
      connected: true,
      sha: 'sha-same',
      localItems: local,
      baseItems: base,
      config: CFG,
      validate: validateFixture,
      createRevision: () => 'rev-9b',
      fetchRemote: async () => ({ sha: 'sha-same', data: { version: 1, items: base } }),
      putRemote: async (_c, snapshot, targetSha) => {
        putTargetSha = targetSha;
        return { content: { sha: 'sha-next' }, commit: { sha: 'c-9b' } };
      }
    });
    assert.equal(res.status, 'published');
    assert.equal(res.autoMerged, false);
    assert.equal(putTargetSha, 'sha-same');
  }
});

test('qrfix1 #10: identical blank 039 added on both sides -> single item + sharedBlankIds; re-running after publish creates no duplicate', async () => {
  const base = makeBaseRange(38);
  const blank039 = { id: '039', name: '', url: '', enabled: true };
  const remote = [...base, blank039];
  const local = [...base, { ...blank039 }];

  const first = SyncUtils.mergeDraftWithRemote(remote, local, { baseItems: base });
  assert.equal(first.renumbered.length, 0);
  assert.equal(first.conflicts.length, 0);
  assert.deepEqual(first.sharedBlankIds, ['039']);
  assert.equal(first.items.length, 39);
  assert.equal(first.hasChanges, false);
  const summary = SyncUtils.formatMergeSummary(first);
  assert(summary.includes('039'));
  assert(summary.includes('兩台都建立過'));
  assert(summary.includes('請勿分給不同客人'));

  // Re-running after publish/sync (now base contains 039 too) -> no duplicate, no sharedBlankIds
  const rerun = SyncUtils.mergeDraftWithRemote(first.items, first.items, { baseItems: first.items });
  assert.equal(rerun.items.length, 39);
  assert.equal(rerun.renumbered.length, 0);
  assert.deepEqual(rerun.sharedBlankIds, []);
  assert.equal(rerun.hasChanges, false);
});

test('qrfix1 #11: 409 on PUT rejects cleanly and retrying produces the same merged result', async () => {
  const base = makeBaseRange(2);
  const remote = [...base, { id: '003', name: 'A', url: 'https://example.com/a', enabled: true }];
  const local = [...base, { id: '003', name: 'B', url: 'https://example.com/b', enabled: true }];
  const localCopy = structuredClone(local);

  await assert.rejects(
    SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: local,
      baseItems: base,
      config: CFG,
      validate: validateFixture,
      createRevision: () => 'rev-409',
      fetchRemote: async () => ({ sha: 'sha-1', data: { version: 1, items: remote } }),
      putRemote: async () => {
        throw new Error('版本衝突或分支設定不符。遠端清單可能已變更，未覆蓋任何資料，請稍後重試或備份草稿後重新讀取。');
      },
      confirmRenumber: () => true
    }),
    /版本衝突/
  );
  // localItems was not mutated
  assert.deepEqual(local, localCopy);

  // Retry succeeds with identical merged mapping
  let retriedItems = null;
  const retry = await SyncUtils.executePublishFlow({
    connected: false,
    sha: null,
    localItems: local,
    baseItems: base,
    config: CFG,
    validate: validateFixture,
    createRevision: () => 'rev-retry',
    fetchRemote: async () => ({ sha: 'sha-2', data: { version: 1, items: remote } }),
    putRemote: async (_c, snapshot) => {
      retriedItems = snapshot.items;
      return { content: { sha: 'sha-3' }, commit: { sha: 'c-3' } };
    },
    confirmRenumber: () => true
  });
  assert.equal(retry.status, 'published');
  assert.deepEqual(retriedItems.map(x => x.id), ['001', '002', '003', '004']);
  assert.equal(retriedItems[2].url, 'https://example.com/a');
  assert.equal(retriedItems[3].url, 'https://example.com/b');
});

test('qrfix1 extra: formatRenumberPrompt lists all mappings even over 6 items & formatImportConfirm lists changed URLs', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({
    from: String(10 + i).padStart(3, '0'),
    to: String(20 + i).padStart(3, '0'),
    remote: { id: String(10 + i).padStart(3, '0'), name: `R${i}`, url: `https://example.com/r${i}`, enabled: true },
    local: { id: String(10 + i).padStart(3, '0'), name: `L${i}`, url: `https://example.com/l${i}`, enabled: true }
  }));
  const prompt = SyncUtils.formatRenumberPrompt(many);
  for (const r of many) {
    assert(prompt.includes(`${r.from} → ${r.to}`), `prompt must list ${r.from} → ${r.to}`);
  }

  // Import confirm unchanged when no non-empty URL changes
  const cur = [
    { id: '001', name: '一', url: 'https://example.com/1', enabled: true },
    { id: '002', name: '二', url: '', enabled: true }
  ];
  assert.equal(
    SyncUtils.formatImportConfirm(cur, [
      { id: '001', name: '一改名', url: 'https://example.com/1', enabled: true },
      { id: '002', name: '二填網址', url: 'https://example.com/2', enabled: true }
    ]),
    '匯入會取代目前草稿，是否繼續？'
  );

  // Import confirm lists changed, cleared, and removed non-empty URLs (capped at 20 + total)
  const cur25 = Array.from({ length: 25 }, (_, i) => ({
    id: String(i + 1).padStart(3, '0'),
    name: `N${i}`,
    url: `https://example.com/${i + 1}`,
    enabled: true
  }));
  const impDiff = [
    { id: '001', name: 'changed', url: 'https://example.com/other', enabled: true },
    { id: '002', name: 'cleared', url: '', enabled: true }
    // 003..025 missing
  ];
  const msg = SyncUtils.formatImportConfirm(cur25, impDiff);
  assert(msg.includes('001'));
  assert(msg.includes('002'));
  assert(msg.includes('020'));
  assert(!msg.includes('021'));
  assert(msg.includes('25'));
});

// =========================================================================
// Fix B: QR scan safety < 18mm (Spec Section 3 & 5 tests 12–13)
// =========================================================================

test('qrfix1 #12: assessQrScanSafety slot 1 (3 vs 4 vs 5 items), slot 3 (4 items), occupied avoidance, and one-per-slot always safe', () => {
  const pool = Array.from({ length: 6 }, (_, i) => ({
    id: String(i + 1).padStart(3, '0'),
    name: `貼圖 ${i + 1}`,
    url: `https://example.com/${i + 1}`,
    enabled: true
  }));

  // Slot 1, 3 items -> safe (23.8mm)
  const plan1x3 = StickerLayout.assignAllItemsToSingleSlot([1], pool.slice(0, 3), []);
  const s1x3 = StickerLayout.assessQrScanSafety(pool.slice(0, 3), plan1x3, 'all-in-one', []);
  assert.equal(s1x3.safe, true);
  assert.equal(s1x3.count, 3);
  assert.equal(s1x3.qrSizeMm, 23.8);
  assert.equal(s1x3.suggestedSlot, null);

  // Slot 1, 4 items -> unsafe (17.5mm) and suggestedSlot === 3
  const plan1x4 = StickerLayout.assignAllItemsToSingleSlot([1], pool.slice(0, 4), []);
  const s1x4 = StickerLayout.assessQrScanSafety(pool.slice(0, 4), plan1x4, 'all-in-one', []);
  assert.equal(s1x4.safe, false);
  assert.equal(s1x4.count, 4);
  assert.equal(s1x4.qrSizeMm, 17.5);
  assert.equal(s1x4.suggestedSlot, 3);

  // Slot 3, 4 items -> safe (19.5mm)
  const plan3x4 = StickerLayout.assignAllItemsToSingleSlot([3], pool.slice(0, 4), []);
  const s3x4 = StickerLayout.assessQrScanSafety(pool.slice(0, 4), plan3x4, 'all-in-one', []);
  assert.equal(s3x4.safe, true);
  assert.equal(s3x4.count, 4);
  assert.equal(s3x4.qrSizeMm, 19.5);
  assert.equal(s3x4.suggestedSlot, null);

  // Slot 1, 5 items -> unsafe (14mm) and suggestedSlot === null
  const plan1x5 = StickerLayout.assignAllItemsToSingleSlot([1], pool.slice(0, 5), []);
  const s1x5 = StickerLayout.assessQrScanSafety(pool.slice(0, 5), plan1x5, 'all-in-one', []);
  assert.equal(s1x5.safe, false);
  assert.equal(s1x5.count, 5);
  assert.equal(s1x5.qrSizeMm, 14);
  assert.equal(s1x5.suggestedSlot, null);

  // Occupied slot avoidance: slot 3 occupied -> suggests slot 4; all middle slots occupied -> null
  const s1x4Occ3 = StickerLayout.assessQrScanSafety(pool.slice(0, 4), plan1x4, 'all-in-one', [3]);
  assert.equal(s1x4Occ3.safe, false);
  assert.equal(s1x4Occ3.suggestedSlot, 4);

  const s1x4AllMidOcc = StickerLayout.assessQrScanSafety(
    pool.slice(0, 4),
    plan1x4,
    'all-in-one',
    [3, 4, 5, 6, 7, 8, 9, 10]
  );
  assert.equal(s1x4AllMidOcc.safe, false);
  assert.equal(s1x4AllMidOcc.suggestedSlot, null);

  // one-per-slot is always safe
  const planSplit = StickerLayout.assignItemsToSlots([1, 2, 3, 4, 5], pool.slice(0, 5), []);
  const sSplit = StickerLayout.assessQrScanSafety(pool.slice(0, 5), planSplit, 'one-per-slot', []);
  assert.equal(sSplit.safe, true);
  assert.equal(sSplit.suggestedSlot, null);

  // Warning copy updated to '輸出前需再次確認' while keeping 'QR 可能太小不好掃'
  assert(plan1x4.qrWarning.includes('QR 可能太小不好掃'));
  assert(plan1x4.qrWarning.includes('輸出前需再次確認'));
  assert(!plan1x4.qrWarning.includes('但仍可預覽列印'));
});

test('qrfix1 #13: static check that sticker.js download, preview, and print entries all pass through confirmQrScanSafety', () => {
  const stickerJs = fs.readFileSync(path.join(ROOT, 'sticker.js'), 'utf8');

  assert(/function confirmQrScanSafety\s*\(/.test(stickerJs), 'confirmQrScanSafety helper must exist');
  assert(stickerJs.includes('手機可能掃不到'), 'confirm message must include 手機可能掃不到');
  assert(stickerJs.includes('移到第 ${safety.suggestedSlot} 格（可掃）'), 'quick-fix move button text must exist');
  assert(stickerJs.includes('改成每張一格'), 'quick-fix one-per-slot button text must exist');
  assert(stickerJs.includes('window.hasUnsavedStickerWork'), 'sticker.js must expose window.hasUnsavedStickerWork');
  assert(stickerJs.includes("window.addEventListener('qr-renumbered'"), 'sticker.js must listen to qr-renumbered');

  // Extract exportStickerA4Pdf body
  const exportMatch = stickerJs.match(/function exportStickerA4Pdf\([^)]*\)\s*\{[\s\S]*?\n\}/);
  assert(exportMatch, 'exportStickerA4Pdf function found');
  assert(exportMatch[0].includes('confirmQrScanSafety('), 'exportStickerA4Pdf must call confirmQrScanSafety');

  // Extract openPreview body
  const previewMatch = stickerJs.match(/function openPreview\(\)\s*\{[\s\S]*?\n\}/);
  assert(previewMatch, 'openPreview function found');
  const previewBody = previewMatch[0];
  assert(previewBody.includes('confirmQrScanSafety(qrPlan, window'), 'openPreview must confirm via main window before opening preview');
  assert(previewBody.includes('exportStickerA4Pdf(guideToggle.checked, w)'), 'preview download button must pass preview window w to exportStickerA4Pdf');
  assert(
    /printBtn\.onclick\s*=\s*\(\)\s*=>\s*\{[\s\S]*?confirmQrScanSafety\([^)]*,\s*w[\s\S]*?w\.print\(\)/.test(previewBody),
    'preview print button must confirm via w before w.print()'
  );
});

// =========================================================================
// Fix C: SW smooth update (Spec Section 4 & 5 tests 14–17)
// =========================================================================

function loadSwInVm(overrides = {}) {
  const listeners = new Map();
  const cacheStores = new Map();
  const addedRequests = [];
  const deletedCaches = [];
  const fetchCalls = [];
  let skipWaitingCount = 0;
  let claimCount = 0;

  if (overrides.initialCaches) {
    for (const [name, entries] of Object.entries(overrides.initialCaches)) {
      cacheStores.set(name, new Map(Object.entries(entries)));
    }
  }

  class FakeRequest {
    constructor(url, init = {}) {
      this.url = typeof url === 'string' ? url : url.url;
      this.method = init.method || (typeof url === 'object' && url.method) || 'GET';
      this.cache = init.cache || 'default';
    }
  }

  const caches = {
    async open(name) {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      const store = cacheStores.get(name);
      return {
        async addAll(reqs) {
          for (const r of reqs) {
            addedRequests.push(r);
            store.set(typeof r === 'string' ? r : r.url, { cached: true, url: typeof r === 'string' ? r : r.url });
          }
        },
        async put(req, res) {
          const key = typeof req === 'string' ? req : req.url;
          store.set(key, res);
        },
        async match(req) {
          const key = typeof req === 'string' ? req : req.url;
          return store.has(key) ? store.get(key) : undefined;
        }
      };
    },
    async keys() {
      return [...cacheStores.keys()];
    },
    async delete(name) {
      deletedCaches.push(name);
      return cacheStores.delete(name);
    },
    async match() {
      throw new Error('offline fallback must query current CACHE via caches.open(CACHE), not global caches.match');
    }
  };

  const self = {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    skipWaiting() {
      skipWaitingCount++;
      return Promise.resolve();
    },
    clients: {
      claim() {
        claimCount++;
        return Promise.resolve();
      }
    }
  };

  const sandbox = {
    self,
    caches,
    Request: FakeRequest,
    URL,
    location: { origin: 'https://example.github.io' },
    fetch: async (req, opts) => {
      fetchCalls.push({ req, opts });
      if (overrides.fetchImpl) return overrides.fetchImpl(req, opts);
      return { ok: true, body: 'live', clone() { return { ok: true, body: 'live-clone' }; } };
    }
  };
  sandbox.globalThis = sandbox;

  const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  vm.runInNewContext(swCode, sandbox, { filename: 'sw.js' });

  return {
    listeners,
    cacheStores,
    addedRequests,
    deletedCaches,
    fetchCalls,
    getSkipWaitingCount: () => skipWaitingCount,
    getClaimCount: () => claimCount
  };
}

test('qrfix1 #14: sw.js install uses cache="reload" and does not call skipWaiting; calls skipWaiting only on SKIP_WAITING message', async () => {
  const sw = loadSwInVm();
  let installPromise = null;
  sw.listeners.get('install')({
    waitUntil(p) {
      installPromise = p;
    }
  });
  await installPromise;

  assert(sw.addedRequests.length > 0);
  assert(sw.addedRequests.every(r => r.cache === 'reload'), 'every install Request must use cache: reload');
  assert(sw.addedRequests.some(r => r.url === 'sw-update.js'), 'ASSETS must include sw-update.js');
  assert.equal(sw.getSkipWaitingCount(), 0, 'install must not auto-call skipWaiting');

  // Unrelated message does not trigger skipWaiting
  sw.listeners.get('message')({ data: { type: 'OTHER' } });
  assert.equal(sw.getSkipWaitingCount(), 0);

  // SKIP_WAITING triggers skipWaiting
  sw.listeners.get('message')({ data: { type: 'SKIP_WAITING' } });
  assert.equal(sw.getSkipWaitingCount(), 1);
});

test('qrfix1 #15: sw.js activate deletes old qr-manager-v17 cache and preserves unrelated parenting-prefiller-x cache', async () => {
  const sw = loadSwInVm({
    initialCaches: {
      'qr-manager-v17': { 'index.html': 'old' },
      'qr-manager-v18': { 'index.html': 'current' },
      'parenting-prefiller-x': { 'index.html': 'other-pwa' }
    }
  });

  let activatePromise = null;
  sw.listeners.get('activate')({
    waitUntil(p) {
      activatePromise = p;
    }
  });
  await activatePromise;

  assert.deepEqual(sw.deletedCaches, ['qr-manager-v17']);
  assert.equal(sw.cacheStores.has('qr-manager-v18'), true);
  assert.equal(sw.cacheStores.has('parenting-prefiller-x'), true);
  assert.equal(sw.getClaimCount(), 1);
});

test('qrfix1 #16: sw.js fetch uses cache="no-cache", falls back to current CACHE on network error, and bypasses links.json/go.html/go.js', async () => {
  const sw = loadSwInVm({
    initialCaches: {
      'qr-manager-v18': {
        'https://example.github.io/qr/app.js': { cachedFrom: 'v18' }
      }
    },
    fetchImpl: async (req) => {
      if (req.url.endsWith('/app.js')) throw new Error('offline');
      return { ok: true, body: 'fresh', clone() { return { ok: true, body: 'fresh-copy' }; } };
    }
  });

  // Bypass links.json, go.html, go.js
  for (const bypassUrl of [
    'https://example.github.io/qr/links.json',
    'https://example.github.io/qr/go.html?id=001',
    'https://example.github.io/qr/go.js'
  ]) {
    let responded = false;
    sw.listeners.get('fetch')({
      request: { method: 'GET', url: bypassUrl },
      respondWith() {
        responded = true;
      }
    });
    assert.equal(responded, false, `${bypassUrl} must not be intercepted`);
  }

  // Normal asset uses cache: 'no-cache'
  let respPromise = null;
  sw.listeners.get('fetch')({
    request: { method: 'GET', url: 'https://example.github.io/qr/style.css' },
    respondWith(p) {
      respPromise = p;
    }
  });
  const liveResp = await respPromise;
  assert.equal(liveResp.body, 'fresh');
  assert.equal(sw.fetchCalls[0].opts.cache, 'no-cache');

  // Offline fallback returns cached entry from current CACHE (qr-manager-v18)
  let fallbackPromise = null;
  sw.listeners.get('fetch')({
    request: { method: 'GET', url: 'https://example.github.io/qr/app.js' },
    respondWith(p) {
      fallbackPromise = p;
    }
  });
  const fallbackResp = await fallbackPromise;
  assert.deepEqual(fallbackResp, { cachedFrom: 'v18' });
});

function createSwUpdateHarness(options = {}) {
  const swListeners = new Map();
  const docListeners = new Map();
  const regListeners = new Map();
  const registerCalls = [];
  const postedMessages = [];
  let reloadCount = 0;
  let updateCallCount = 0;
  let statusMessage = '';
  let nowMs = options.startNow ?? 100000;

  function makeEl(tag) {
    return {
      tag,
      id: '',
      className: '',
      textContent: '',
      hidden: false,
      dataset: {},
      children: [],
      attrs: {},
      onclick: null,
      setAttribute(k, v) { this.attrs[k] = v; },
      append(...nodes) { this.children.push(...nodes); },
      prepend(...nodes) { this.children.unshift(...nodes); }
    };
  }

  const body = makeEl('body');
  const doc = {
    body,
    visibilityState: 'visible',
    createElement: makeEl,
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); }
  };

  const waitingWorker = options.waiting
    ? {
        state: 'installed',
        postMessage(msg) { postedMessages.push(msg); }
      }
    : null;

  const reg = {
    waiting: waitingWorker,
    installing: options.installing || null,
    addEventListener(type, fn) { regListeners.set(type, fn); },
    update() {
      updateCallCount++;
      if (options.updateFails) return Promise.reject(new Error('offline'));
      return Promise.resolve();
    }
  };

  const sw = {
    controller: options.controller !== undefined ? options.controller : null,
    register(url, opts) {
      registerCalls.push({ url, opts });
      if (options.registerFails) return Promise.reject(new Error('denied'));
      return Promise.resolve(reg);
    },
    addEventListener(type, fn) { swListeners.set(type, fn); },
    removeEventListener(type) { swListeners.delete(type); }
  };

  const win = {
    location: {
      protocol: options.protocol || 'https:',
      reload() { reloadCount++; }
    },
    confirm: options.confirm || (() => true),
    hasUnsavedStickerWork: options.hasUnsavedStickerWork
  };

  const ctrl = SwUpdate.initSwUpdate({
    window: win,
    document: doc,
    navigator: { serviceWorker: sw },
    location: win.location,
    now: () => nowMs,
    onStatus: msg => { statusMessage = msg; }
  });

  return {
    ctrl,
    doc,
    body,
    reg,
    sw,
    win,
    swListeners,
    docListeners,
    regListeners,
    registerCalls,
    postedMessages,
    getReloadCount: () => reloadCount,
    getUpdateCallCount: () => updateCallCount,
    getStatusMessage: () => statusMessage,
    advanceTime: ms => { nowMs += ms; }
  };
}

test('qrfix1 #17: sw-update.js lifecycle (first install silent, waiting banner, SKIP_WAITING, single reload only on clicked tab, unsaved sticker confirm, visibility throttle)', async () => {
  // 1. First install (no controller): updatefound -> installed + initial controllerchange -> no banner, no reload
  {
    const workerListeners = new Map();
    const installing = {
      state: 'installing',
      addEventListener(t, fn) { workerListeners.set(t, fn); }
    };
    const h = createSwUpdateHarness({ controller: null, waiting: false });
    await h.ctrl.ready;
    assert.deepEqual(h.registerCalls[0], { url: 'sw.js', opts: { updateViaCache: 'none' } });

    h.reg.installing = installing;
    h.regListeners.get('updatefound')();
    installing.state = 'installed';
    workerListeners.get('statechange')();
    assert.equal(h.ctrl.getBanner(), null, 'first install must not show update banner');

    // Initial clients.claim fires controllerchange -> must be ignored
    h.sw.controller = {};
    h.swListeners.get('controllerchange')();
    assert.equal(h.ctrl.getBanner(), null, 'initial claim must not show banner');
    assert.equal(h.getReloadCount(), 0, 'initial claim must not reload');
  }

  // 2. Existing reg.waiting shows banner; clicking sends SKIP_WAITING; controllerchange reloads once even if fired twice
  {
    const h = createSwUpdateHarness({ controller: {}, waiting: true });
    await h.ctrl.ready;

    const banner = h.ctrl.getBanner();
    assert(banner, 'waiting SW must show update banner');
    assert(banner.children[0].textContent.includes('有新版本'));
    assert.equal(banner.children[1].textContent, '重新整理');

    // Click button
    banner.children[1].onclick();
    assert.deepEqual(h.postedMessages, [{ type: 'SKIP_WAITING' }]);
    assert.equal(h.getReloadCount(), 0, 'must wait for controllerchange before reloading');

    // controllerchange fires twice -> reload only once
    h.swListeners.get('controllerchange')();
    h.swListeners.get('controllerchange')();
    assert.equal(h.getReloadCount(), 1, 'must reload exactly once');
  }

  // 3. Another tab that did NOT click update does NOT reload on controllerchange and shows reminder banner
  {
    const h = createSwUpdateHarness({ controller: {}, waiting: false });
    await h.ctrl.ready;

    h.swListeners.get('controllerchange')();
    assert.equal(h.getReloadCount(), 0, 'non-clicking tab must not auto-reload');
    const banner = h.ctrl.getBanner();
    assert(banner, 'non-clicking tab should show reload reminder banner');
    assert(banner.children[0].textContent.includes('另一個分頁已更新，請重新整理'));
  }

  // 4. Unsaved shipping work + user cancels confirm -> does NOT send SKIP_WAITING and does NOT reload
  {
    let confirmPrompt = '';
    const h = createSwUpdateHarness({
      controller: {},
      waiting: true,
      hasUnsavedStickerWork: () => true,
      confirm: msg => {
        confirmPrompt = msg;
        return false;
      }
    });
    await h.ctrl.ready;

    const banner = h.ctrl.getBanner();
    banner.children[1].onclick();
    assert(confirmPrompt.includes('寄件單需重新匯入'));
    assert.equal(h.postedMessages.length, 0, 'cancelling confirm must not send SKIP_WAITING');
    assert.equal(h.getReloadCount(), 0);
  }

  // 5. visibilitychange throttled to >= 60s and swallows offline update errors
  {
    const h = createSwUpdateHarness({ controller: {}, waiting: false, updateFails: true });
    await h.ctrl.ready;

    h.doc.visibilityState = 'visible';
    h.advanceTime(30000);
    h.docListeners.get('visibilitychange')();
    assert.equal(h.getUpdateCallCount(), 0, 'must throttle updates under 60s');

    h.advanceTime(35000);
    h.docListeners.get('visibilitychange')();
    assert.equal(h.getUpdateCallCount(), 1, 'must call reg.update() after >= 60s');
  }

  // 6. Registration failure reports original fallback status message
  {
    const h = createSwUpdateHarness({ registerFails: true });
    await h.ctrl.ready;
    assert.equal(h.getStatusMessage(), '離線功能未啟用，仍可線上使用。');
  }
});
