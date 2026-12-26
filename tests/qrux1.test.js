'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SyncUtils = require(path.join(ROOT, 'sync-utils.js'));
const StickerLayout = require(path.join(ROOT, 'sticker-layout.js'));
const A4Pdf = require(path.join(ROOT, 'a4-pdf.js'));

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    keys() {
      return [...map.keys()];
    }
  };
}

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

// =========================================================================
// Requirement 1: Auto-merge publish & conflict detection
// =========================================================================

test('R1: merge keeps all remote existing items and adds local new items cleanly', () => {
  const remote = [
    { id: '001', name: '貼圖一', url: 'https://example.com/1', enabled: true },
    { id: '002', name: '貼圖二', url: 'https://example.com/2', enabled: true },
    { id: '003', name: '貼圖三', url: '', enabled: true }
  ];
  const local = [
    { id: '001', name: '貼圖一', url: 'https://example.com/1', enabled: true },
    { id: '038', name: '本機新增貼圖', url: 'https://example.com/38', enabled: true }
  ];

  const merged = SyncUtils.mergeDraftWithRemote(remote, local);
  assert.equal(merged.ok, true);
  assert.equal(merged.hasConflicts, false);
  assert.equal(merged.hasChanges, true);
  assert.deepEqual(merged.items.map(x => x.id), ['001', '002', '003', '038']);
  assert.equal(merged.stats.remoteCount, 3);
  assert.equal(merged.stats.localAddedCount, 1);
  assert.equal(merged.stats.localModifiedCount, 0);

  const summary = SyncUtils.formatMergeSummary(merged);
  assert.equal(summary, '已自動合併遠端 3 筆＋本機新增 1 筆並發布');
});

test('R1: 3-way merge cleanly preserves local modification and remote-only updates when no conflict', () => {
  const base = [
    { id: '001', name: '貼圖一', url: 'https://example.com/1', enabled: true },
    { id: '002', name: '貼圖二', url: '', enabled: true }
  ];
  const remote = [
    { id: '001', name: '貼圖一（遠端更新）', url: 'https://example.com/1-new', enabled: true },
    { id: '002', name: '貼圖二', url: '', enabled: true },
    { id: '003', name: '遠端其他裝置新增', url: 'https://example.com/3', enabled: true }
  ];
  const local = [
    { id: '001', name: '貼圖一', url: 'https://example.com/1', enabled: true },
    { id: '002', name: '貼圖二', url: 'https://example.com/2-activated', enabled: true },
    { id: '038', name: '本機新增', url: '', enabled: true }
  ];

  const merged = SyncUtils.mergeDraftWithRemote(remote, local, { baseItems: base });
  assert.equal(merged.ok, true);
  assert.equal(merged.hasConflicts, false);
  assert.deepEqual(merged.items, [
    { id: '001', name: '貼圖一（遠端更新）', url: 'https://example.com/1-new', enabled: true },
    { id: '002', name: '貼圖二', url: 'https://example.com/2-activated', enabled: true },
    { id: '003', name: '遠端其他裝置新增', url: 'https://example.com/3', enabled: true },
    { id: '038', name: '本機新增', url: '', enabled: true }
  ]);
  assert.equal(merged.stats.localAddedCount, 1);
  assert.equal(merged.stats.localModifiedCount, 1);
  assert.equal(merged.stats.remoteUpdatedCount, 1);

  const summary = SyncUtils.formatMergeSummary(merged);
  assert(summary.includes('遠端 3 筆'));
  assert(summary.includes('本機新增 1 筆'));
  assert(summary.includes('本機修改 1 筆'));
});

test('R1: same-ID collision auto-renumbers without overwrite, and non-blank 3-way conflict supports explicit local override', () => {
  // No base + different URL on same ID 001 -> collision (remote 001 kept, local 001 renumbered to 004)
  const remoteNoBase = [
    { id: '001', name: '遠端一', url: 'https://example.com/r1', enabled: true },
    { id: '002', name: '遠端二', url: 'https://example.com/r2', enabled: true }
  ];
  const localNoBase = [
    { id: '001', name: '本機一（不同）', url: 'https://example.com/l1', enabled: true },
    { id: '003', name: '本機新增三', url: '', enabled: true }
  ];

  const collided = SyncUtils.mergeDraftWithRemote(remoteNoBase, localNoBase);
  assert.equal(collided.ok, true);
  assert.equal(collided.hasConflicts, false);
  assert.equal(collided.conflicts.length, 0);
  assert.equal(collided.renumbered.length, 1);
  assert.equal(collided.renumbered[0].from, '001');
  assert.equal(collided.renumbered[0].to, '004');
  assert.equal(collided.items[0].id, '001');
  assert.equal(collided.items[0].name, '遠端一', 'collision must preserve remote item');
  assert.deepEqual(collided.items.map(x => x.id), ['001', '002', '003', '004']);

  // 3-way conflict when base.url is non-empty and BOTH remote and local changed the same ID
  const baseNonBlank = [
    { id: '001', name: '原始一', url: 'https://example.com/orig1', enabled: true },
    { id: '002', name: '遠端二', url: 'https://example.com/r2', enabled: true }
  ];
  const detected = SyncUtils.mergeDraftWithRemote(remoteNoBase, localNoBase, { baseItems: baseNonBlank });
  assert.equal(detected.ok, false);
  assert.equal(detected.hasConflicts, true);
  assert.equal(detected.conflicts.length, 1);
  assert.equal(detected.conflicts[0].id, '001');
  assert.equal(detected.renumbered.length, 0);
  assert.equal(detected.items[0].name, '遠端一', 'must not silently overwrite remote before confirmation');

  const promptText = SyncUtils.formatConflictPrompt(detected.conflicts);
  assert(promptText.includes('001'));
  assert(promptText.includes('遠端一'));
  assert(promptText.includes('本機一（不同）'));

  // Confirmed local overwrite on general conflict (base.url non-empty)
  const resolved = SyncUtils.mergeDraftWithRemote(remoteNoBase, localNoBase, {
    baseItems: baseNonBlank,
    resolveConflicts: 'local'
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.hasConflicts, false);
  assert.deepEqual(resolved.items, [
    { id: '001', name: '本機一（不同）', url: 'https://example.com/l1', enabled: true },
    { id: '002', name: '遠端二', url: 'https://example.com/r2', enabled: true },
    { id: '003', name: '本機新增三', url: '', enabled: true }
  ]);
  assert.equal(resolved.stats.resolvedConflictCount, 1);
  assert.equal(resolved.stats.localAddedCount, 1);

  // Blank base (base.url === '') filled with different URLs on both sides -> collision (not overwrite conflict)
  const baseBlank = [{ id: '002', name: '原始二', url: '', enabled: true }];
  const bothFilledBlank = SyncUtils.mergeDraftWithRemote(
    [{ id: '002', name: '遠端改二', url: 'https://example.com/r', enabled: true }],
    [{ id: '002', name: '本機改二', url: 'https://example.com/l', enabled: true }],
    { baseItems: baseBlank }
  );
  assert.equal(bothFilledBlank.ok, true);
  assert.equal(bothFilledBlank.hasConflicts, false);
  assert.equal(bothFilledBlank.conflicts.length, 0);
  assert.equal(bothFilledBlank.renumbered.length, 1);
  assert.equal(bothFilledBlank.renumbered[0].from, '002');
  assert.equal(bothFilledBlank.renumbered[0].to, '003');
  assert.equal(bothFilledBlank.items[0].url, 'https://example.com/r');
  assert.equal(bothFilledBlank.items[1].id, '003');
  assert.equal(bothFilledBlank.items[1].url, 'https://example.com/l');
});

test('R1: executePublishFlow handles unconnected auto-merge, conflict cancel/confirm, no-token, and 409/422 safely', async () => {
  const cfg = {
    owner: 'example',
    repo: 'qr-links',
    branch: 'main',
    base: 'https://example.github.io/qr-links/'
  };

  // Case 1: Unconnected clean auto-merge publishes with latest SHA & go.js-compatible schema
  {
    const remoteState = {
      sha: 'sha-remote-100',
      data: {
        version: 1,
        revision: 'rev-remote-1',
        items: [
          { id: '001', name: '既有貼圖', url: 'https://example.com/1', enabled: true },
          { id: '002', name: '停用貼圖', url: 'https://example.com/2', enabled: false }
        ]
      }
    };
    let putPayload = null;
    const res = await SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: [{ id: '038', name: '新貼圖', url: '', enabled: true }],
      baseItems: null,
      config: cfg,
      validate: validateFixture,
      createRevision: () => 'rev-merged-2',
      fetchRemote: async () => remoteState,
      putRemote: async (_c, snapshot, targetSha) => {
        putPayload = { snapshot, targetSha };
        return { content: { sha: 'sha-remote-101' }, commit: { sha: 'commit-abc' } };
      },
      confirmConflict: () => {
        throw new Error('should not prompt when there are no conflicts');
      }
    });

    assert.equal(res.status, 'published');
    assert.equal(res.autoMerged, true);
    assert.equal(res.newSha, 'sha-remote-101');
    assert.equal(putPayload.targetSha, 'sha-remote-100');
    assert.equal(putPayload.snapshot.version, 1);
    assert.equal(putPayload.snapshot.revision, 'rev-merged-2');
    assert.deepEqual(putPayload.snapshot.items.map(x => x.id), ['001', '002', '038']);
    assert.equal(putPayload.snapshot.items[1].enabled, false);
    assert(res.summary.includes('遠端 2 筆'));
    assert(res.summary.includes('本機新增 1 筆'));
  }

  // Case 2: General conflict (base.url non-empty) + user cancels -> NO PUT, NO data modified
  {
    let putCalled = false;
    const localBefore = [{ id: '001', name: '本機衝突', url: 'https://example.com/local', enabled: true }];
    const baseBefore = [{ id: '001', name: '原始版本', url: 'https://example.com/orig', enabled: true }];
    const res = await SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: localBefore,
      baseItems: baseBefore,
      config: cfg,
      validate: validateFixture,
      createRevision: () => 'rev-should-not-use',
      fetchRemote: async () => ({
        sha: 'sha-1',
        data: { version: 1, items: [{ id: '001', name: '遠端原本', url: 'https://example.com/remote', enabled: true }] }
      }),
      putRemote: async () => {
        putCalled = true;
        return { content: { sha: 'sha-2' } };
      },
      confirmConflict: (promptText, conflicts) => {
        assert(promptText.includes('001'));
        assert.equal(conflicts.length, 1);
        return false;
      }
    });

    assert.equal(res.status, 'cancelled');
    assert.equal(putCalled, false);
    assert(res.summary.includes('已取消發布'));
    assert(res.summary.includes('001'));
  }

  // Case 3: General conflict (base.url non-empty) + user confirms -> publishes with local overwrite & latest SHA
  {
    let receivedSnapshot = null;
    let receivedSha = null;
    const res = await SyncUtils.executePublishFlow({
      connected: false,
      sha: null,
      localItems: [
        { id: '001', name: '本機覆蓋', url: 'https://example.com/local', enabled: true },
        { id: '039', name: '本機新增', url: '', enabled: true }
      ],
      baseItems: [
        { id: '001', name: '原始版本', url: 'https://example.com/orig', enabled: true },
        { id: '002', name: '遠端保留', url: 'https://example.com/keep', enabled: true }
      ],
      config: cfg,
      validate: validateFixture,
      createRevision: () => 'rev-confirm-1',
      fetchRemote: async () => ({
        sha: 'sha-latest',
        data: {
          version: 1,
          items: [
            { id: '001', name: '遠端舊版', url: 'https://example.com/old', enabled: true },
            { id: '002', name: '遠端保留', url: 'https://example.com/keep', enabled: true }
          ]
        }
      }),
      putRemote: async (_c, snapshot, targetSha) => {
        receivedSnapshot = snapshot;
        receivedSha = targetSha;
        return { content: { sha: 'sha-after-confirm' }, commit: { sha: 'commit-def' } };
      },
      confirmConflict: () => true
    });

    assert.equal(res.status, 'published');
    assert.equal(receivedSha, 'sha-latest');
    assert.deepEqual(receivedSnapshot.items, [
      { id: '001', name: '本機覆蓋', url: 'https://example.com/local', enabled: true },
      { id: '002', name: '遠端保留', url: 'https://example.com/keep', enabled: true },
      { id: '039', name: '本機新增', url: '', enabled: true }
    ]);
  }

  // Case 4: No token -> fetchRemote rejects cleanly without calling PUT
  {
    let putCalled = false;
    await assert.rejects(
      SyncUtils.executePublishFlow({
        connected: false,
        sha: null,
        localItems: [{ id: '038', name: '待發布', url: '', enabled: true }],
        baseItems: null,
        config: cfg,
        validate: validateFixture,
        createRevision: () => 'rev-x',
        fetchRemote: async () => {
          throw new Error('請先輸入專用權杖。');
        },
        putRemote: async () => {
          putCalled = true;
          return { content: { sha: 'x' } };
        }
      }),
      /請先輸入專用權杖/
    );
    assert.equal(putCalled, false);
  }

  // Case 5: Remote changes between GET and PUT (409/422) -> rejects safely without silent overwrite
  {
    await assert.rejects(
      SyncUtils.executePublishFlow({
        connected: false,
        sha: null,
        localItems: [{ id: '038', name: '新貼圖', url: '', enabled: true }],
        baseItems: null,
        config: cfg,
        validate: validateFixture,
        createRevision: () => 'rev-409',
        fetchRemote: async () => ({
          sha: 'sha-stale',
          data: { version: 1, items: [{ id: '001', name: '既有', url: '', enabled: true }] }
        }),
        putRemote: async () => {
          throw new Error('版本衝突或分支設定不符。遠端清單可能已變更，未覆蓋任何資料，請稍後重試或備份草稿後重新讀取。');
        }
      }),
      /版本衝突/
    );
  }

  // Case 6: Connected flow with external SHA mismatch now merges instead of throwing and preserves remote items
  {
    let putPayload = null;
    const res = await SyncUtils.executePublishFlow({
      connected: true,
      sha: 'sha-old',
      localItems: [{ id: '001', name: '測試', url: '', enabled: true }],
      baseItems: [],
      config: cfg,
      validate: validateFixture,
      createRevision: () => 'rev-conn',
      fetchRemote: async () => ({
        sha: 'sha-external',
        data: { version: 1, items: [{ id: '002', name: '遠端新增', url: 'https://example.com/r2', enabled: true }] }
      }),
      putRemote: async (_c, snapshot, targetSha) => {
        putPayload = { snapshot, targetSha };
        return { content: { sha: 'sha-merged-conn' }, commit: { sha: 'commit-conn' } };
      }
    });
    assert.equal(res.status, 'published');
    assert.equal(res.autoMerged, true);
    assert.equal(putPayload.targetSha, 'sha-external');
    assert.deepEqual(putPayload.snapshot.items.map(x => x.id), ['002', '001']);
    assert.equal(putPayload.snapshot.items[0].url, 'https://example.com/r2');
  }
});

// =========================================================================
// Requirement 2: Remember token in browser localStorage & backup exclusion
// =========================================================================

test('R2: remember-token defaults off, persists when checked, clears immediately when unchecked, restores on reload', () => {
  assert.equal(SyncUtils.DEFAULT_REMEMBER_TOKEN, false);

  const storage = createMemoryStorage();
  const fakeToken = 'fake_mock_token_for_unit_test_only';

  // Default state on fresh browser
  assert.deepEqual(SyncUtils.restoreTokenState(storage), { remember: false, token: '' });

  // Typing token while toggle is OFF must NOT store token in localStorage
  assert.equal(SyncUtils.syncRememberedToken(storage, false, fakeToken), false);
  assert.equal(storage.getItem(SyncUtils.TOKEN_STORAGE_KEY), null);
  assert.equal(storage.getItem(SyncUtils.REMEMBER_TOKEN_KEY), null);

  // Turning toggle ON persists token and flag in localStorage
  const saved = SyncUtils.setRememberToken(storage, true, '  ' + fakeToken + '  ');
  assert.deepEqual(saved, { remember: true, saved: true });
  assert.equal(storage.getItem(SyncUtils.REMEMBER_TOKEN_KEY), '1');
  assert.equal(storage.getItem(SyncUtils.TOKEN_STORAGE_KEY), fakeToken);

  // Reloading page restores both checkbox state and token value
  assert.deepEqual(SyncUtils.restoreTokenState(storage), { remember: true, token: fakeToken });

  // Updating token while toggle is ON updates localStorage
  const updatedToken = 'fake_mock_token_updated_456';
  assert.equal(SyncUtils.syncRememberedToken(storage, true, updatedToken), true);
  assert.deepEqual(SyncUtils.restoreTokenState(storage), { remember: true, token: updatedToken });

  // Unchecking toggle IMMEDIATELY removes token and flag from localStorage
  const cleared = SyncUtils.setRememberToken(storage, false, updatedToken);
  assert.deepEqual(cleared, { remember: false, saved: false });
  assert.equal(storage.getItem(SyncUtils.TOKEN_STORAGE_KEY), null);
  assert.equal(storage.getItem(SyncUtils.REMEMBER_TOKEN_KEY), null);
  assert.deepEqual(SyncUtils.restoreTokenState(storage), { remember: false, token: '' });

  // clearSavedToken removes saved state as well
  SyncUtils.setRememberToken(storage, true, fakeToken);
  SyncUtils.clearSavedToken(storage);
  assert.equal(storage.keys().length, 0);
});

test('R2: backup JSON strictly excludes token and remember-token settings', () => {
  const storage = createMemoryStorage();
  const fakeToken = 'fake_mock_token_never_in_backup';
  SyncUtils.setRememberToken(storage, true, fakeToken);

  const payload = SyncUtils.createBackupPayload([
    { id: '001', name: '範例一', url: 'https://example.com/1', enabled: true, token: fakeToken, rememberToken: true },
    { id: '002', name: '範例二', url: '', enabled: false }
  ]);
  const json = JSON.stringify(payload, null, 2);

  assert.deepEqual(Object.keys(payload), ['version', 'items']);
  assert.equal(payload.version, 1);
  assert.deepEqual(payload.items, [
    { id: '001', name: '範例一', url: 'https://example.com/1', enabled: true },
    { id: '002', name: '範例二', url: '', enabled: false }
  ]);
  assert(!json.includes(fakeToken));
  assert(!json.includes('rememberToken'));
  assert(!json.includes(SyncUtils.TOKEN_STORAGE_KEY));
  assert(!json.includes(SyncUtils.REMEMBER_TOKEN_KEY));

  // Verify index.html checkbox exists and defaults to unchecked
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert(/<input\s+id="rememberToken"\s+type="checkbox">/.test(indexHtml), 'rememberToken checkbox should default unchecked');
});

// =========================================================================
// Requirement 3: 12-slot start slot, paired fill, default cut guides, A4 PDF
// =========================================================================

test('R3: paired slot placement for all valid start slots (1, 3, 5, 7, 9, 11) and capacities', () => {
  assert.deepEqual([...StickerLayout.PAIRED_START_SLOTS], [1, 3, 5, 7, 9, 11]);

  const expectedCapacities = { 1: 6, 3: 5, 5: 4, 7: 3, 9: 2, 11: 1 };
  for (const startSlot of StickerLayout.PAIRED_START_SLOTS) {
    const cap = StickerLayout.getPairedSlotCapacity(startSlot);
    assert.equal(cap, expectedCapacities[startSlot], `capacity for startSlot=${startSlot}`);

    const pairs = Array.from({ length: cap }, (_, i) => ({
      shipping: { uid: i + 1 },
      qr: [{ id: String(i + 1).padStart(3, '0') }]
    }));

    const plan = StickerLayout.planPairedAssignments(startSlot, pairs);
    assert.equal(plan.ok, true);
    assert.equal(plan.overflowCount, 0);
    assert.equal(plan.blockedCount, 0);
    assert.equal(plan.placements.length, cap);

    for (let i = 0; i < cap; i++) {
      const p = plan.placements[i];
      const expectedShip = startSlot + i * 2;
      const expectedQr = expectedShip + 1;
      assert.equal(p.shippingSlot, expectedShip);
      assert.equal(p.qrSlot, expectedQr);
      assert.equal(p.shippingRect.col, 0, 'shipping must be in left column');
      assert.equal(p.qrRect.col, 1, 'QR must be in right column');
      assert.equal(p.shippingRect.row, p.qrRect.row, 'pair must share same row');
      // Verify v16 safe-edge insets preserved for row 1 and row 6
      if (expectedShip === 1) assert.equal(p.shippingContentRect.insetTop, 5);
      if (expectedQr === 12) assert.equal(p.qrContentRect.insetBottom, 5);
    }
  }

  // Invalid start slots (even numbers & out-of-range) rejected cleanly
  for (const bad of [0, 2, 4, 6, 8, 10, 12, 13, 1.5]) {
    const res = StickerLayout.planPairedAssignments(bad, [{ shipping: { uid: 1 }, qr: [{ id: '001' }] }]);
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'invalid_start_slot');
    assert.equal(res.placements.length, 0);
  }
});

test('R3: paired fill overflow and occupied-slot handling is conservative and never overwrites out-of-range slots', () => {
  const threePairs = [
    { shipping: { uid: 1 }, qr: [{ id: '001' }] },
    { shipping: { uid: 2 }, qr: [{ id: '002' }] },
    { shipping: { uid: 3 }, qr: [{ id: '003' }] }
  ];

  // Start at slot 9: only slots 9-10 and 11-12 remain -> 3rd pair overflows without touching 1-8
  const over9 = StickerLayout.planPairedAssignments(9, threePairs);
  assert.equal(over9.ok, false);
  assert.equal(over9.reason, 'overflow');
  assert.equal(over9.maxPairs, 2);
  assert.deepEqual(
    over9.placements.map(p => [p.shippingSlot, p.qrSlot]),
    [[9, 10], [11, 12]]
  );
  assert.equal(over9.overflowCount, 1);
  assert.equal(over9.overflowPairs[0].pair.shipping.uid, 3);
  assert(over9.warning.includes('超出 1 組'));
  assert(over9.placements.every(p => p.shippingSlot >= 9 && p.qrSlot <= 12));

  // Start at slot 11: only 1 pair fits -> 2 pairs overflow
  const over11 = StickerLayout.planPairedAssignments(11, threePairs);
  assert.equal(over11.ok, false);
  assert.equal(over11.reason, 'overflow');
  assert.deepEqual(over11.placements.map(p => [p.shippingSlot, p.qrSlot]), [[11, 12]]);
  assert.equal(over11.overflowCount, 2);

  // Occupied slot inside range is NEVER overwritten
  const occ = StickerLayout.planPairedAssignments(3, threePairs.slice(0, 2), { occupiedSlots: [3] });
  assert.equal(occ.ok, false);
  assert.equal(occ.reason, 'occupied');
  assert.equal(occ.blockedCount, 1);
  assert.deepEqual(occ.blockedPairs[0].conflictSlots, [3]);
  assert.deepEqual(occ.placements.map(p => [p.shippingSlot, p.qrSlot]), [[5, 6]]);
  assert(occ.warning.includes('第 3 格'));
});

test('R3: cut guides default to ON in layout constant and sticker.js UI', () => {
  assert.equal(StickerLayout.DEFAULT_SHOW_CUT_GUIDES, true);
  const stickerJs = fs.readFileSync(path.join(ROOT, 'sticker.js'), 'utf8');
  assert(
    stickerJs.includes('id="stickerCutGuides"') && stickerJs.includes('DEFAULT_SHOW_CUT_GUIDES'),
    'sticker.js should default stickerCutGuides checkbox via DEFAULT_SHOW_CUT_GUIDES'
  );
  assert(
    stickerJs.includes('id="stickerStartSlot"') && stickerJs.includes('id="stickerPairedFill"'),
    'sticker.js should include start slot selector and paired fill button'
  );
  assert(
    stickerJs.includes('id="downloadStickerPdf"') && stickerJs.includes('buildSinglePageA4Pdf'),
    'sticker.js should support direct single-page A4 PDF download'
  );
});

test('R3: A4Pdf generates valid standard single-page A4 (210x297mm) PDF with valid xref, JPEG XObject, vector QR, and cut guides', () => {
  assert.equal(A4Pdf.A4_WIDTH_MM, 210);
  assert.equal(A4Pdf.A4_HEIGHT_MM, 297);
  assert.equal(A4Pdf.A4_WIDTH_PT, 595.28);
  assert.equal(A4Pdf.A4_HEIGHT_PT, 841.89);

  // Load real qrcodegen from vendor to verify vector QR generation
  const qrSandbox = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'qrcodegen.js'), 'utf8'), qrSandbox);
  const qrCode = qrSandbox.qrcodegen.QrCode.encodeText(
    'https://example.github.io/qr/go.html?id=038',
    qrSandbox.qrcodegen.QrCode.Ecc.MEDIUM
  );
  const qrRects = A4Pdf.buildQrVectorRects(qrCode, 110, 55, 31.9, 4);
  assert(qrRects.length > 20, 'vector QR should emit white backdrop + black module runs');
  assert.deepEqual(qrRects[0].fillRgb, [1, 1, 1]);

  const cutLines = StickerLayout.computeCutGuideSegments([]).map(seg => ({
    x1Mm: seg.x1,
    y1Mm: seg.y1,
    x2Mm: seg.x2,
    y2Mm: seg.y2,
    lineWidthMm: 0.2,
    strokeRgb: [0.776, 0.776, 0.776]
  }));

  // Synthetic minimal JPEG SOI..EOI bytes for mock XObject verification
  const mockJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
  const pdfBytes = A4Pdf.buildSinglePageA4Pdf({
    images: [
      { jpegBytes: mockJpeg, widthPx: 800, heightPx: 500, xMm: 26.5, yMm: 51, widthMm: 77, heightMm: 46.5 }
    ],
    rects: qrRects,
    lines: cutLines
  });

  assert(pdfBytes instanceof Uint8Array);
  const text = Buffer.from(pdfBytes).toString('latin1');
  assert(text.startsWith('%PDF-1.4\n'), 'PDF header present');
  assert(text.endsWith('%%EOF\n'), 'PDF EOF marker present');
  assert(text.includes('/Count 1'), 'strictly single page');
  assert(text.includes('/MediaBox [0 0 595.28 841.89]'), 'standard A4 portrait MediaBox (210x297mm)');
  assert(text.includes('/Filter /DCTDecode'), 'embeds JPEG image XObject');
  assert(text.includes('/Im1 Do'), 'draws image XObject');
  assert(text.includes(' re f'), 'draws vector QR rectangles');
  assert(text.includes(' l S'), 'draws vector cut guide lines');

  // Verify exact xref byte offsets against actual object positions in the binary
  const startxrefMatch = text.match(/startxref\n(\d+)\n%%EOF\n$/);
  assert(startxrefMatch, 'startxref present');
  const xrefPos = Number(startxrefMatch[1]);
  assert.equal(text.slice(xrefPos, xrefPos + 5), 'xref\n', 'startxref points exactly to xref table');

  const xrefSection = text.slice(xrefPos);
  const entryLines = xrefSection.split('\n').slice(2, 8); // objects 0..5
  assert.equal(entryLines[0], '0000000000 65535 f ');
  for (let objId = 1; objId <= 5; objId++) {
    const match = entryLines[objId].match(/^(\d{10}) 00000 n $/);
    assert(match, `xref entry ${objId} formatted as exact 20-byte entry`);
    const offset = Number(match[1]);
    assert.equal(
      text.slice(offset, offset + `${objId} 0 obj\n`.length),
      `${objId} 0 obj\n`,
      `xref offset for object ${objId} points exactly to object header`
    );
  }
});

// =========================================================================
// PWA cache version & browser VM exposure checks
// =========================================================================

test('PWA: sw.js cache bumped to qr-manager-v18 with new assets, and UMD modules expose browser globals', () => {
  const swJs = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert(swJs.includes("const CACHE='qr-manager-v18'"), 'sw.js cache version must be qr-manager-v18');
  assert(swJs.includes("'sync-utils.js'"), 'sw.js ASSETS must include sync-utils.js');
  assert(swJs.includes("'a4-pdf.js'"), 'sw.js ASSETS must include a4-pdf.js');
  assert(swJs.includes("'sw-update.js'"), 'sw.js ASSETS must include sw-update.js');

  for (const [file, globalName] of [
    ['sync-utils.js', 'QrSyncUtils'],
    ['a4-pdf.js', 'A4Pdf'],
    ['sticker-layout.js', 'StickerLayout'],
    ['sw-update.js', 'QrSwUpdate']
  ]) {
    const sandbox = { globalThis: null };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
    assert.equal(typeof sandbox[globalName], 'object', `${file} should expose ${globalName} globally`);
  }
});
