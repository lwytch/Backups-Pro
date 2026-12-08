import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BackupCatalog,
  DIFF_META_FILENAME,
  applyRetentionInDirectory,
  applyRetentionNowForDestination,
  executeBackupRun,
  formatRetentionPolicy,
  loadAppConfig,
  reconcileCatalogWithAttachedDrives,
  resolveEffectiveRetention,
  saveAppConfig,
  selectSnapshotsToPrune,
  validateRetentionPolicy,
  type SnapshotFileEntry,
  type SnapshotRecord,
  type SourceGroupConfig,
} from '../index.js';

function snapshotEnv(keys: string[]): Array<string | undefined> {
  return keys.map((k) => process.env[k]);
}

function restoreEnv(keys: string[], prev: Array<string | undefined>): void {
  keys.forEach((k, i) => {
    if (prev[i] === undefined) delete process.env[k];
    else process.env[k] = prev[i];
  });
}

test('retention policies support count, gfs, days, forever, maxTotalGb, and Job -> Group -> Destination precedence', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  const gb = 1024 * 1024 * 1024;
  const entries: SnapshotFileEntry[] = [
    { stem: 'snap-1', timestamp: new Date('2026-12-10T02:00:00Z'), files: ['a'], sizeBytes: 10 * gb },
    { stem: 'snap-2', timestamp: new Date('2026-12-09T02:00:00Z'), files: ['b'], sizeBytes: 10 * gb },
    { stem: 'snap-3', timestamp: new Date('2026-12-05T02:00:00Z'), files: ['c'], sizeBytes: 10 * gb },
    { stem: 'snap-4', timestamp: new Date('2026-11-20T02:00:00Z'), files: ['d'], sizeBytes: 10 * gb },
  ];

  // Count mode
  assert.deepEqual(
    selectSnapshotsToPrune(entries, { mode: 'count', keepCount: 2 }, now).map((e) => e.stem),
    ['snap-3', 'snap-4']
  );

  // Days mode (keep last 7 days -> snap-1, snap-2, snap-3 kept; snap-4 pruned)
  assert.deepEqual(
    selectSnapshotsToPrune(entries, { mode: 'days', maxAgeDays: 7 }, now).map((e) => e.stem),
    ['snap-4']
  );

  // Days mode NEVER prunes newest even if older than maxAgeDays
  const allOld: SnapshotFileEntry[] = [
    { stem: 'old-newest', timestamp: new Date('2025-01-02T00:00:00Z'), files: ['a'], sizeBytes: 10 * gb },
    { stem: 'old-older', timestamp: new Date('2025-01-01T00:00:00Z'), files: ['b'], sizeBytes: 10 * gb },
  ];
  assert.deepEqual(
    selectSnapshotsToPrune(allOld, { mode: 'days', maxAgeDays: 7 }, now).map((e) => e.stem),
    ['old-older']
  );

  // Forever mode prunes nothing unless maxTotalGb is set
  assert.deepEqual(selectSnapshotsToPrune(entries, { mode: 'forever' }, now), []);
  // Forever + 25 GB cap keeps snap-1 + snap-2 (20 GB) and prunes snap-3 & snap-4
  assert.deepEqual(
    selectSnapshotsToPrune(entries, { mode: 'forever', maxTotalGb: 25 }, now).map((e) => e.stem),
    ['snap-3', 'snap-4']
  );
  // Even with a tiny 1 GB cap, ALWAYS keeps the newest snapshot!
  assert.deepEqual(
    selectSnapshotsToPrune(entries, { mode: 'count', keepCount: 4, maxTotalGb: 1 }, now).map((e) => e.stem),
    ['snap-2', 'snap-3', 'snap-4']
  );

  // Precedence: Schedule -> Group -> Destination
  const dest = { retention: { mode: 'count' as const, keepCount: 7 } };
  const grp = { retentionOverride: { mode: 'count' as const, keepCount: 3 } };
  const sched = { retentionOverride: { mode: 'days' as const, maxAgeDays: 14, maxTotalGb: 50 } };
  assert.equal(resolveEffectiveRetention(dest).source, 'destination');
  assert.equal(resolveEffectiveRetention(dest, grp).source, 'group');
  assert.equal(resolveEffectiveRetention(dest, grp, sched).source, 'schedule');
  assert.equal(formatRetentionPolicy(sched.retentionOverride), 'Keep 14 days · max 50 GB');

  // Validation rejects invalid bounds
  assert.ok(validateRetentionPolicy({ mode: 'count', keepCount: 0 }, 'test').length > 0);
  assert.ok(validateRetentionPolicy({ mode: 'days', maxAgeDays: 0 }, 'test').length > 0);
  assert.deepEqual(validateRetentionPolicy({ mode: 'days', maxAgeDays: 30, maxTotalGb: 100 }, 'test'), []);
});

test('applyRetentionInDirectory prunes plain-copy folders, protects Base Full via diff metadata, and ignores resume/user folders', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-plain-ret-'));
  try {
    const oldFull = 'files-2026-11-28T02-00-00-000Z-aaaa1111';
    const baseFull = 'files-2026-12-01T02-00-00-000Z-bbbb2222';
    const diff1 = 'diff-2026-12-02T02-00-00-000Z-cccc3333';
    const diff2 = 'diff-2026-12-03T02-00-00-000Z-dddd4444';
    const resumeDir = '.bb-resume-git-projects';
    const userDir = 'MyPersonalNotes';

    for (const d of [oldFull, baseFull, diff1, diff2, resumeDir, userDir]) {
      await fs.mkdir(path.join(tmp, d), { recursive: true });
      await fs.writeFile(path.join(tmp, d, 'data.txt'), 'payload-' + d);
    }
    await fs.writeFile(
      path.join(tmp, diff1, DIFF_META_FILENAME),
      JSON.stringify({ schemaVersion: 1, backupMode: 'differential', baseArchiveFile: baseFull, deletedPaths: [] })
    );
    await fs.writeFile(
      path.join(tmp, diff2, DIFF_META_FILENAME),
      JSON.stringify({ schemaVersion: 1, backupMode: 'differential', baseArchiveFile: baseFull, deletedPaths: [] })
    );

    // Dry run preview deletes nothing
    const preview = await applyRetentionInDirectory(tmp, { mode: 'count', keepCount: 2 }, { dryRun: true });
    assert.deepEqual(preview.prunedStems, [oldFull]);
    assert.equal(preview.protectedBaseCount, 1);
    assert.equal(preview.keptCount, 3); // diff2, diff1, and protected baseFull
    assert.ok((await fs.readdir(tmp)).includes(oldFull));

    // Real run prunes ONLY oldFull; protects baseFull, keeps diff1/diff2, and never touches resumeDir/userDir
    const applied = await applyRetentionInDirectory(tmp, { mode: 'count', keepCount: 2 });
    assert.deepEqual(applied.prunedStems, [oldFull]);
    assert.equal(applied.protectedBaseCount, 1);
    const remaining = (await fs.readdir(tmp)).sort();
    assert.ok(!remaining.includes(oldFull));
    assert.ok(remaining.includes(baseFull));
    assert.ok(remaining.includes(diff1));
    assert.ok(remaining.includes(diff2));
    assert.ok(remaining.includes(resumeDir));
    assert.ok(remaining.includes(userDir));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('plain-copy backups enforce retention automatically, update catalog to pruned, and reconcile manually deleted files safely', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-ret-reconcile-'));
  const keys = [
    'BACKUPS_PRO_HOME',
    'BACKUPS_PRO_PASSPHRASE',
    'BACKUPS_PRO_FORCE_KEYFILE',
    'BACKUPS_PRO_DISABLE_TOASTS',
    'BACKUPS_PRO_DESKTOP',
  ];
  const prev = snapshotEnv(keys);
  try {
    process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
    delete process.env.BACKUPS_PRO_PASSPHRASE;
    process.env.BACKUPS_PRO_FORCE_KEYFILE = '1';
    process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';
    process.env.BACKUPS_PRO_DESKTOP = path.join(tmp, 'desktop');

    const src = path.join(tmp, 'source');
    const dstOnline = path.join(tmp, 'drive-online');
    const dstOffline = path.join(tmp, 'drive-offline');
    await fs.mkdir(src, { recursive: true });
    await fs.mkdir(dstOnline, { recursive: true });
    await fs.mkdir(dstOffline, { recursive: true });

    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'plain-copy',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: ['dest-online', 'dest-offline'],
      },
    ];
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { 'dest-online': dstOnline, 'dest-offline': dstOffline };
    cfg.profile.destinations = [
      {
        id: 'dest-online',
        name: 'Online Local Drive',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 2 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
      {
        id: 'dest-offline',
        name: 'Detachable Local Drive',
        type: 'local-folder',
        enabled: true,
        required: false,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    await saveAppConfig(cfg);

    // Run 3 distinct plain-copy backups; dest-online has keepCount=2 so Run 3 must prune Run 1 on dest-online!
    await fs.writeFile(path.join(src, 'note.txt'), 'v1');
    const r1 = (await executeBackupRun()).snapshots[0]!;
    await new Promise((r) => setTimeout(r, 30));
    await fs.writeFile(path.join(src, 'note.txt'), 'v2');
    const r2 = (await executeBackupRun()).snapshots[0]!;
    await new Promise((r) => setTimeout(r, 30));
    await fs.writeFile(path.join(src, 'note.txt'), 'v3');
    const r3 = (await executeBackupRun()).snapshots[0]!;

    const onlineGroupDir = r3.copies.find((c) => c.destinationId === 'dest-online')!.mountPath!;
    const onlineFolders = (await fs.readdir(onlineGroupDir)).sort();
    assert.equal(onlineFolders.length, 2);
    assert.ok(!onlineFolders.includes(r1.archiveFile), 'Run 1 should be pruned on dest-online');
    assert.ok(onlineFolders.includes(r2.archiveFile));
    assert.ok(onlineFolders.includes(r3.archiveFile));

    // Verify catalog immediately marked r1's dest-online copy as 'pruned', while dest-offline copy stays 'synced'
    const catalog = new BackupCatalog();
    try {
      const snapsAfterPrune = catalog.listSnapshots({ limit: 10 });
      const snap1 = snapsAfterPrune.find((s) => s.id === r1.id)!;
      assert.equal(snap1.copies.find((c) => c.destinationId === 'dest-online')!.status, 'pruned');
      assert.equal(snap1.copies.find((c) => c.destinationId === 'dest-offline')!.status, 'synced');

      // Simulate user manually deleting r2 from BOTH drives (first disable/detach dest-offline to prove offline preservation!)
      await fs.rm(path.join(onlineGroupDir, r2.archiveFile), { recursive: true, force: true });

      // Detach dest-offline by disabling it in config -> reconcile MUST NOT touch dest-offline copies!
      const latestCfg = await loadAppConfig();
      latestCfg.profile.destinations.find((d) => d.id === 'dest-offline')!.enabled = false;
      await saveAppConfig(latestCfg);

      const rec1 = await reconcileCatalogWithAttachedDrives(latestCfg, catalog);
      assert.deepEqual(rec1.checkedDestinations, ['Online Local Drive']);
      assert.deepEqual(rec1.skippedOfflineDestinations, ['Detachable Local Drive']);
      assert.equal(rec1.markedRemoved, 1);

      const snap2AfterRec1 = catalog.listSnapshots({ limit: 10 }).find((s) => s.id === r2.id)!;
      assert.equal(snap2AfterRec1.copies.find((c) => c.destinationId === 'dest-online')!.status, 'removed');
      assert.equal(snap2AfterRec1.copies.find((c) => c.destinationId === 'dest-offline')!.status, 'synced');

      // Purge orphaned snapshots MUST delete 0 rows because r1 & r2 still have synced copies on dest-offline!
      assert.equal(catalog.purgeOrphanedSnapshots().deletedSnapshots, 0);

      // Now re-enable dest-offline AND delete r2 there too -> reconcile marks r2 removed on both, and purge removes ONLY r2!
      const offlineGroupDir = r2.copies.find((c) => c.destinationId === 'dest-offline')!.mountPath!;
      await fs.rm(path.join(offlineGroupDir, r2.archiveFile), { recursive: true, force: true });
      latestCfg.profile.destinations.find((d) => d.id === 'dest-offline')!.enabled = true;
      await saveAppConfig(latestCfg);

      const rec2 = await reconcileCatalogWithAttachedDrives(latestCfg, catalog, { purgeMissingFromCatalog: true });
      assert.equal(rec2.markedRemoved, 1);
      assert.equal(rec2.purgedSnapshots, 1);

      const remainingIds = catalog.listSnapshots({ limit: 10 }).map((s) => s.id);
      assert.ok(!remainingIds.includes(r2.id), 'Orphaned snapshot r2 should be purged from catalog');
      assert.ok(remainingIds.includes(r1.id), 'r1 still exists on dest-offline');
      assert.ok(remainingIds.includes(r3.id), 'r3 still exists on both drives');

      // Lower dest-offline retention to keepCount=1 and run applyRetentionNowForDestination (preview -> apply)
      latestCfg.profile.destinations.find((d) => d.id === 'dest-offline')!.retention = { mode: 'count', keepCount: 1 };
      await saveAppConfig(latestCfg);

      const retPreview = await applyRetentionNowForDestination(latestCfg, catalog, 'dest-offline', { dryRun: true });
      assert.equal(retPreview.prunedCount, 1);
      assert.equal(retPreview.keptCount, 1);

      const retApplied = await applyRetentionNowForDestination(latestCfg, catalog, 'dest-offline', { dryRun: false });
      assert.equal(retApplied.prunedCount, 1);
      assert.equal(retApplied.catalogUpdated, 1);

      // Now r1 has 0 synced copies anywhere -> purge clears r1, leaving ONLY r3!
      assert.equal(catalog.purgeOrphanedSnapshots().deletedSnapshots, 1);
      assert.deepEqual(catalog.listSnapshots({ limit: 10 }).map((s) => s.id), [r3.id]);
    } finally {
      catalog.close();
    }
  } finally {
    restoreEnv(keys, prev);
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('evaluate321ComplianceForProfile evaluates every enabled source group independently', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-321-groups-'));
  try {
    const catalog = new BackupCatalog(path.join(tmp, 'catalog.db'));
    try {
      const mkGroup = (id: string, name: string, enabled = true): SourceGroupConfig => ({
        id,
        name,
        enabled,
        format: 'tar-zst-bbx',
        backupMode: 'full',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: [],
      });

      const mkSnap = (id: string, groupId: string, groupName: string, copies: SnapshotRecord['copies']): SnapshotRecord => ({
        id,
        runId: `run-${id}`,
        createdAt: new Date().toISOString(),
        machineId: 'machine-1',
        machineName: 'DEV-WORKSTATION',
        os: 'linux',
        originVolumeId: 'vol-root',
        originPaths: ['/home/dev/projects'],
        sourceGroupId: groupId,
        sourceGroupName: groupName,
        format: 'tar-zst-bbx',
        backupMode: 'full',
        encryption: 'scrypt-aes-256-gcm',
        keyId: 'deadbeef',
        archiveFile: `${id}.tar.zst.bbx`,
        splitParts: [`${id}.tar.zst.bbx`],
        archiveBytes: 2048,
        archiveSha256: 'a'.repeat(64),
        contentSha256: 'b'.repeat(64),
        fileCount: 42,
        directoryCount: 3,
        symlinkCount: 0,
        totalBytes: 4096,
        gitRepoCount: 1,
        gitFsck: 'passed',
        verification: 'passed-full',
        status: 'success',
        copies,
      });

      // Group A has USB + OneDrive -> 3 copies, 3 media types, offsite = PASS
      catalog.insertSnapshot(
        mkSnap('snap-a', 'grp-a', 'Git Projects', [
          {
            id: 'copy-a-usb',
            snapshotId: 'snap-a',
            destinationId: 'usb-1',
            destinationName: 'USB Drive',
            destinationType: 'external-drive',
            relativePath: 'DEV-WORKSTATION/Git-Projects/snap-a.tar.zst.bbx',
            status: 'synced',
            updatedAt: new Date().toISOString(),
          },
          {
            id: 'copy-a-cloud',
            snapshotId: 'snap-a',
            destinationId: 'cloud-1',
            destinationName: 'OneDrive',
            destinationType: 'onedrive-personal',
            relativePath: 'DEV-WORKSTATION/Git-Projects/snap-a.tar.zst.bbx',
            status: 'synced',
            updatedAt: new Date().toISOString(),
          },
        ])
      );

      // Group B has only USB -> 2 copies, no offsite = PARTIAL
      catalog.insertSnapshot(
        mkSnap('snap-b', 'grp-b', 'Documents', [
          {
            id: 'copy-b-usb',
            snapshotId: 'snap-b',
            destinationId: 'usb-1',
            destinationName: 'USB Drive',
            destinationType: 'external-drive',
            relativePath: 'DEV-WORKSTATION/Documents/snap-b.tar.zst.bbx',
            status: 'synced',
            updatedAt: new Date().toISOString(),
          },
        ])
      );

      const groups = [
        mkGroup('grp-a', 'Git Projects', true),
        mkGroup('grp-b', 'Documents', true),
        mkGroup('grp-paused', 'Archived Scratch', false),
      ];

      const partial = catalog.evaluate321ComplianceForProfile(groups);
      assert.equal(partial.compliant, false);
      assert.equal(partial.compliantGroupCount, 1);
      assert.equal(partial.totalEnabledGroups, 2);
      assert.equal(partial.totalCopies, 2);
      assert.equal(partial.hasOffsiteCopy, false);
      assert.equal(partial.groups?.length, 3);
      assert.equal(partial.groups?.find((g) => g.sourceGroupId === 'grp-a')?.compliant, true);
      assert.equal(partial.groups?.find((g) => g.sourceGroupId === 'grp-b')?.compliant, false);
      assert.equal(partial.groups?.find((g) => g.sourceGroupId === 'grp-paused')?.enabled, false);

      // Now add a cloud copy to Group B -> both enabled groups PASS (paused group with 0 backups does not block PASS)
      catalog.insertSnapshot(
        mkSnap('snap-b2', 'grp-b', 'Documents', [
          {
            id: 'copy-b2-usb',
            snapshotId: 'snap-b2',
            destinationId: 'usb-1',
            destinationName: 'USB Drive',
            destinationType: 'external-drive',
            relativePath: 'DEV-WORKSTATION/Documents/snap-b2.tar.zst.bbx',
            status: 'synced',
            updatedAt: new Date().toISOString(),
          },
          {
            id: 'copy-b2-cloud',
            snapshotId: 'snap-b2',
            destinationId: 'cloud-2',
            destinationName: 'Dropbox',
            destinationType: 'dropbox',
            relativePath: 'DEV-WORKSTATION/Documents/snap-b2.tar.zst.bbx',
            status: 'synced',
            updatedAt: new Date().toISOString(),
          },
        ])
      );

      const passing = catalog.evaluate321ComplianceForProfile(groups);
      assert.equal(passing.compliant, true);
      assert.equal(passing.compliantGroupCount, 2);
      assert.equal(passing.totalEnabledGroups, 2);
      assert.equal(passing.totalCopies, 3);
      assert.equal(passing.hasOffsiteCopy, true);
    } finally {
      catalog.close();
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
