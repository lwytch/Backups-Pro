import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  approvePendingApproval,
  clearStagingItem,
  discardPendingApproval,
  inspectStagingData,
  listPendingApprovals,
  loadAppConfig,
  resolveAppDirectories,
  saveAppConfig,
  scanSourceRoots,
} from '../index.js';
import { copyPlainSnapshot } from '../plain-copy.js';
import { resolveDestinationTarget } from '../destinations.js';

test('live-changed files follow ask-approval, reconcile-up-to-limit, and strict policies with safe staging cleanup', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-live-approval-'));
  const prevHome = process.env.BACKUPS_PRO_HOME;
  const prevToasts = process.env.BACKUPS_PRO_DISABLE_TOASTS;
  process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
  process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';

  try {
    const src = path.join(tmp, 'src');
    const dst = path.join(tmp, 'dst');
    await fs.mkdir(src, { recursive: true });
    await fs.mkdir(dst, { recursive: true });
    await fs.writeFile(path.join(src, 'stable.txt'), 'unchanged content');
    await fs.writeFile(path.join(src, 'live.txt'), 'version-1');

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
        destinationIds: ['dest-local'],
      },
    ];
    cfg.machine.sourceBindings = { 'git-projects': [src] };
    cfg.machine.destinationBindings = { 'dest-local': dst };
    cfg.profile.destinations = [
      {
        id: 'dest-local',
        name: 'Local SSD',
        type: 'local-folder',
        enabled: true,
        required: true,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
    ];
    cfg.profile.liveChangePolicy = 'ask-approval';
    cfg.profile.maxLiveChangedFiles = 5;
    await saveAppConfig(cfg);

    const group = cfg.profile.sourceGroups[0]!;
    const target = await resolveDestinationTarget(cfg.profile.destinations[0]!, cfg, group.name);

    // 1. Simulate a live file modification AFTER initial scan, BEFORE copy finishes
    const scan1 = await scanSourceRoots([src], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
    });
    await fs.writeFile(path.join(src, 'live.txt'), 'version-2-modified-live');

    const warnings1: string[] = [];
    const res1 = await copyPlainSnapshot({
      config: cfg,
      group,
      roots: [src],
      targets: [target],
      scan: scan1,
      runId: 'run-test-1',
      warnings: warnings1,
      onProgress: async () => {},
    });

    assert.equal(res1.pendingApprovals.length, 1);
    const ap1 = res1.pendingApprovals[0]!;
    assert.equal(ap1.liveChangedFiles.length, 1);
    assert.equal(ap1.liveChangedFiles[0]!.relPath, 'live.txt');
    assert.ok(ap1.resumeDir && fsSync.existsSync(ap1.resumeDir));

    // Staging inspector MUST see the .bb-resume-* folder and compute size accurately
    const stagedBefore = await inspectStagingData(cfg, { measureSizes: true });
    const resumeEntry = stagedBefore.find((s) => s.kind === 'destination-resume');
    assert.ok(resumeEntry, 'Destination resume staging folder should be visible');
    assert.ok((resumeEntry.sizeBytes ?? 0) > 0);
    assert.equal(resumeEntry.fileCount, 2);

    // Security guard MUST refuse deleting non-staging paths (like live source or root dst)
    await assert.rejects(() => clearStagingItem(cfg, src), /Refusing to delete non-staging path/);
    await assert.rejects(() => clearStagingItem(cfg, dst), /Refusing to delete non-staging path/);

    // Modify live.txt one more time before approving to prove approve re-copies & SHA-256 verifies!
    await fs.writeFile(path.join(src, 'live.txt'), 'version-3-final');
    const approved = await approvePendingApproval(ap1.id);
    assert.equal(approved.ok, true);
    assert.equal((await listPendingApprovals(cfg.machine.stagingPath)).length, 0);
    assert.equal(fsSync.existsSync(ap1.resumeDir!), false, 'Resume dir should be atomically published');
    const publishedDir = path.join(ap1.targetDir!, ap1.folderName!);
    assert.equal(await fs.readFile(path.join(publishedDir, 'live.txt'), 'utf8'), 'version-3-final');
    assert.equal(await fs.readFile(path.join(publishedDir, 'stable.txt'), 'utf8'), 'unchanged content');

    // 2. Reconcile policy WITHIN threshold auto-reconciles & publishes cleanly
    cfg.profile.liveChangePolicy = 'reconcile';
    cfg.profile.maxLiveChangedFiles = 2;
    await saveAppConfig(cfg);
    const scan2 = await scanSourceRoots([src], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
    });
    await fs.writeFile(path.join(src, 'live.txt'), 'version-4-auto-reconcile');
    const warnings2: string[] = [];
    const res2 = await copyPlainSnapshot({
      config: cfg,
      group,
      roots: [src],
      targets: [target],
      scan: scan2,
      runId: 'run-test-2',
      warnings: warnings2,
      onProgress: async () => {},
    });
    assert.equal(res2.pendingApprovals.length, 0);
    assert.equal(res2.snapshot.copies[0]!.status, 'synced');
    assert.ok(warnings2.some((w) => w.includes('Automatically reconciled')));

    // 3. Reconcile policy ABOVE threshold (maxLiveChangedFiles = 0) pauses for approval, then Discard clears staging!
    cfg.profile.maxLiveChangedFiles = 0;
    await saveAppConfig(cfg);
    const scan3 = await scanSourceRoots([src], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
    });
    await fs.writeFile(path.join(src, 'live.txt'), 'version-5-over-limit');
    const res3 = await copyPlainSnapshot({
      config: cfg,
      group,
      roots: [src],
      targets: [target],
      scan: scan3,
      runId: 'run-test-3',
      warnings: [],
      onProgress: async () => {},
    });
    assert.equal(res3.pendingApprovals.length, 1);
    const ap3 = res3.pendingApprovals[0]!;
    assert.ok(ap3.resumeDir && fsSync.existsSync(ap3.resumeDir));
    await discardPendingApproval(ap3.id, true);
    assert.equal(fsSync.existsSync(ap3.resumeDir!), false, 'Discard with clearStaging=true removes .bb-resume-*');

    // 4. Local staging item visibility and safe clearing
    const dirs = resolveAppDirectories(cfg.machine.stagingPath);
    const dummyWork = path.join(dirs.stagingDir, 'w-deadbeef');
    await fs.mkdir(dummyWork, { recursive: true });
    await fs.writeFile(path.join(dummyWork, 'temp.bin'), '123456');
    const stagedLocal = await inspectStagingData(cfg, { measureSizes: true });
    assert.ok(stagedLocal.some((s) => s.kind === 'local-staging' && s.path === path.resolve(dummyWork)));
    await clearStagingItem(cfg, dummyWork);
    assert.equal(fsSync.existsSync(dummyWork), false);

    // 5. Strict policy fails immediately on live-changed files
    cfg.profile.liveChangePolicy = 'strict';
    await saveAppConfig(cfg);
    const scan4 = await scanSourceRoots([src], {
      useExcludes: false,
      excludeDirectories: [],
      excludeFileNames: [],
    });
    await fs.writeFile(path.join(src, 'live.txt'), 'version-6-strict');
    await assert.rejects(
      copyPlainSnapshot({
        config: cfg,
        group,
        roots: [src],
        targets: [target],
        scan: scan4,
        runId: 'run-test-4',
        warnings: [],
        onProgress: async () => {},
      }),
      /strict live-change policy/,
    );
  } finally {
    if (prevHome === undefined) delete process.env.BACKUPS_PRO_HOME;
    else process.env.BACKUPS_PRO_HOME = prevHome;
    if (prevToasts === undefined) delete process.env.BACKUPS_PRO_DISABLE_TOASTS;
    else process.env.BACKUPS_PRO_DISABLE_TOASTS = prevToasts;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
