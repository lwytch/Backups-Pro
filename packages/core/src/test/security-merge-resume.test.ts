import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BackupCatalog,
  buildLocalFleetStatus,
  copyVerifiedToDestination,
  createDefaultMachineConfig,
  createDefaultProfileConfig,
  executeBackupRun,
  isGnomeGvfsGoogleDrivePath,
  isGnomeGvfsPath,
  listPendingDeliveries,
  listRcloneAuditEntries,
  loadAppConfig,
  mergeProfileConfigs,
  parseSoftwareVersionOutput,
  pickHighestSemverTag,
  resumePendingDelivery,
  runCloudPullJob,
  runResticBackup,
  saveAppConfig,
  scanSourceRoots,
  validateCloudPullJobInputs,
  type AppConfig,
  type ExternalScheduleInfo,
} from '../index.js';

test('rclone and restic are disabled by default and blocked with audit logging', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-tool-sec-'));
  const prevHome = process.env.BACKUPS_PRO_HOME;
  process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
  try {
    const config: AppConfig = {
      profile: createDefaultProfileConfig(),
      machine: createDefaultMachineConfig(),
    };
    assert.equal(config.profile.toolSecurity.allowRclone, false);
    assert.equal(config.profile.toolSecurity.allowRestic, false);

    const pullRes = await runCloudPullJob(
      {
        id: 'pull-test',
        name: 'Test Cloud Pull',
        enabled: true,
        provider: 'dropbox',
        rcloneRemote: 'dropbox:',
        remoteSubpath: '',
        targetDestinationId: 'dest-ext',
        targetSubfolder: 'dropbox',
        versionDeletedFiles: true,
        encryptAtRest: false,
      },
      config,
      { dryRun: true }
    );
    assert.equal(pullRes.success, false);
    assert.equal(pullRes.blockedByPolicy, true);

    const audit = await listRcloneAuditEntries(10);
    assert.ok(audit.some((e) => e.jobId === 'pull-test' && e.status === 'blocked'));

    await assert.rejects(
      () =>
        runResticBackup({
          repoDir: path.join(tmp, 'restic-repo'),
          sourcePaths: [tmp],
          excludeDirs: [],
          excludeFiles: [],
          passphrase: 'test-passphrase-123456',
          tags: ['test'],
          destType: 'local-folder',
          allowRestic: false,
        }),
      /disabled by Tool Security/
    );
  } finally {
    if (prevHome === undefined) delete process.env.BACKUPS_PRO_HOME;
    else process.env.BACKUPS_PRO_HOME = prevHome;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('mergeProfileConfigs merges concurrent Windows & Linux edits, honors tombstones, and protects local toolSecurity', () => {
  const local = createDefaultProfileConfig();
  local.updatedAt = '2026-12-01T10:00:00.000Z';
  local.toolSecurity = { allowRclone: false, allowRestic: false, rcloneReadOnlyPullOnly: true };
  local.destinations = [
    {
      id: 'dest-win-usb',
      name: 'Windows USB',
      type: 'external-drive',
      enabled: true,
      required: false,
      subpath: 'Backups-Pro',
      retention: { mode: 'count', keepCount: 7 },
      splitVolumeMb: 0,
      encryptionOverride: 'inherit',
      updatedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'dest-old',
      name: 'Old Dest',
      type: 'local-folder',
      enabled: true,
      required: false,
      subpath: 'Backups-Pro',
      retention: { mode: 'count', keepCount: 5 },
      splitVolumeMb: 0,
      encryptionOverride: 'inherit',
      updatedAt: '2026-12-01T08:00:00.000Z',
    },
  ];

  const incoming = createDefaultProfileConfig();
  incoming.updatedAt = '2026-12-01T11:00:00.000Z';
  incoming.toolSecurity = { allowRclone: true, allowRestic: true, rcloneReadOnlyPullOnly: false };
  incoming.deletedIds = { 'dest:dest-old': '2026-12-01T11:00:00.000Z' };
  incoming.destinations = [
    {
      id: 'dest-linux-dropbox',
      name: 'Dropbox Linux',
      type: 'dropbox',
      enabled: true,
      required: false,
      subpath: 'Backups-Pro',
      retention: { mode: 'count', keepCount: 7 },
      splitVolumeMb: 0,
      encryptionOverride: 'inherit',
      updatedAt: '2026-12-01T11:00:00.000Z',
    },
  ];

  const merged = mergeProfileConfigs(local, incoming);
  assert.ok(merged.destinations.some((d) => d.id === 'dest-win-usb'), 'Local destination preserved');
  assert.ok(merged.destinations.some((d) => d.id === 'dest-linux-dropbox'), 'Incoming destination merged');
  assert.ok(!merged.destinations.some((d) => d.id === 'dest-old'), 'Deleted tombstone respected');
  // Local toolSecurity kill-switches must never be silently unlocked by remote pull
  assert.equal(merged.toolSecurity.allowRclone, false);
  assert.equal(merged.toolSecurity.allowRestic, false);

  // Local edit with same timestamp must win when pushing (preferLocalOnTie=true)
  const localEdit = createDefaultProfileConfig();
  localEdit.updatedAt = '2026-12-02T01:00:00.000Z';
  localEdit.sourceGroups = [
    {
      id: 'grp-work',
      name: 'Work Projects',
      enabled: true,
      format: '7z-bbx',
      includeGitHealth: true,
      excludeDirectories: [],
      excludeFileNames: [],
      destinationIds: [],
      updatedAt: '2026-12-02T01:00:00.000Z',
    },
  ];
  const staleRemote = createDefaultProfileConfig();
  staleRemote.updatedAt = '2026-12-02T01:00:00.000Z';
  staleRemote.sourceGroups = [
    {
      id: 'grp-work',
      name: 'Work Projects',
      enabled: true,
      format: 'plain-copy',
      includeGitHealth: true,
      excludeDirectories: [],
      excludeFileNames: [],
      destinationIds: [],
      updatedAt: '2026-12-02T01:00:00.000Z',
    },
  ];
  const pushMerged = mergeProfileConfigs(localEdit, staleRemote, { preferLocalOnTie: true });
  assert.equal(pushMerged.sourceGroups[0]!.format, '7z-bbx');
});

test('scanner never excludes directories inside .git while reporting excluded build directories', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-scan-dotgit-'));
  try {
    await fs.mkdir(path.join(tmp, 'repo-a', '.git', 'refs', 'heads', 'build'), { recursive: true });
    await fs.mkdir(path.join(tmp, 'repo-a', 'build'), { recursive: true });
    await fs.mkdir(path.join(tmp, 'repo-a', 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'repo-a', '.git', 'refs', 'heads', 'build', 'feature'), 'deadbeef\n');
    await fs.writeFile(path.join(tmp, 'repo-a', 'build', 'artifact.bin'), 'ignored');
    await fs.writeFile(path.join(tmp, 'repo-a', 'node_modules', 'pkg', 'index.js'), 'ignored');
    await fs.writeFile(path.join(tmp, 'repo-a', 'src.ts'), 'export const x = 1;\n');

    const scan = await scanSourceRoots([tmp], {
      useExcludes: true,
      excludeDirectories: ['build', 'node_modules'],
      excludeFileNames: [],
    });

    const paths = new Set(scan.items.map((i) => i.relPath));
    assert.ok(paths.has('repo-a/.git/refs/heads/build/feature'), 'Ref inside .git/refs/heads/build must NEVER be excluded');
    assert.ok(!paths.has('repo-a/build/artifact.bin'), 'Normal build/ directory is excluded');
    assert.ok(!paths.has('repo-a/node_modules/pkg/index.js'), 'node_modules/ directory is excluded');
    assert.equal(scan.excludedDirCount, 2);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pending delivery checkpoints resume verified archives and fleet status includes schedules', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-resume-fleet-'));
  const prevHome = process.env.BACKUPS_PRO_HOME;
  const prevPass = process.env.BACKUPS_PRO_PASSPHRASE;
  const prevToasts = process.env.BACKUPS_PRO_DISABLE_TOASTS;
  process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
  process.env.BACKUPS_PRO_PASSPHRASE = 'resume-strong-passphrase-2026!';
  process.env.BACKUPS_PRO_DISABLE_TOASTS = '1';

  try {
    const srcDir = path.join(tmp, 'src');
    const onlineDst = path.join(tmp, 'online-dst');
    const delayedDst = path.join(tmp, 'delayed-dst');
    await fs.mkdir(srcDir, { recursive: true });
    await fs.mkdir(onlineDst, { recursive: true });
    await fs.writeFile(path.join(srcDir, 'important.txt'), 'resumable-data\n');

    const cfg = await loadAppConfig();
    cfg.profile.sourceGroups = [
      {
        id: 'git-projects',
        name: 'Git Projects',
        enabled: true,
        format: 'tar-zst-bbx',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: [],
      },
    ];
    cfg.profile.schedules = [
      {
        id: 'sched-nightly',
        name: 'Nightly Encrypted Backup',
        enabled: true,
        cadence: 'daily',
        time: '01:30',
        catchUpOnLogon: true,
        catchUpOnUnlock: true,
        skipIfAlreadyBackedUpToday: true,
        sourceGroupIds: ['git-projects'],
        maxRuntimeHours: 6,
      },
    ];
    cfg.machine.sourceBindings = { 'git-projects': [srcDir] };
    cfg.machine.destinationBindings = {
      'dest-online': onlineDst,
      'dest-delayed': delayedDst, // Does not exist yet -> simulates offline drive!
    };
    cfg.profile.destinations = [
      {
        id: 'dest-online',
        name: 'Online Cloud',
        type: 'local-folder',
        enabled: true,
        required: false,
        subpath: 'Backups-Pro',
        retention: { mode: 'count', keepCount: 5 },
        splitVolumeMb: 0,
        encryptionOverride: 'inherit',
      },
      {
        id: 'dest-delayed',
        name: 'Offline USB',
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

    // Run 1: dest-delayed is offline -> creates a resumable pending checkpoint
    await executeBackupRun({ trigger: 'manual-cli' });
    const pendingBefore = await listPendingDeliveries();
    assert.equal(pendingBefore.length, 1);
    assert.deepEqual(pendingBefore[0]?.pendingDestinationIds, ['dest-delayed']);

    // Now attach/create delayedDst and resume without re-scanning/re-encrypting!
    await fs.mkdir(delayedDst, { recursive: true });
    const resumed = await resumePendingDelivery();
    assert.equal(resumed.resumed, 1);
    assert.equal(resumed.remaining, 0);
    assert.deepEqual(resumed.syncedDestinations, ['Offline USB']);

    // Verify fleet status includes per-machine schedule status
    const catalog = new BackupCatalog();
    try {
      const mockSchedules: ExternalScheduleInfo[] = [
        {
          id: 'BackupsPro-sched-nightly',
          os: cfg.machine.os,
          engine: cfg.machine.os === 'windows' ? 'windows-task-scheduler' : 'systemd-user',
          taskName: cfg.machine.os === 'windows' ? 'BackupsPro-sched-nightly' : 'backups-pro-sched-nightly.timer',
          isManagedByBackupsPro: true,
          isLegacyTask: false,
          enabled: true,
          state: 'Ready',
          nextRunAt: '2026-12-02T01:30:00.000Z',
          healthy: true,
          issues: [],
        },
      ];
      const fleet = buildLocalFleetStatus(cfg, catalog, 'abcd1234', mockSchedules);
      assert.ok(fleet.schedules && fleet.schedules.length === 1);
      assert.equal(fleet.schedules[0]?.registered, true);
      assert.equal(fleet.schedules[0]?.healthy, true);
    } finally {
      catalog.close();
    }
  } finally {
    if (prevHome === undefined) delete process.env.BACKUPS_PRO_HOME;
    else process.env.BACKUPS_PRO_HOME = prevHome;
    if (prevPass === undefined) delete process.env.BACKUPS_PRO_PASSPHRASE;
    else process.env.BACKUPS_PRO_PASSPHRASE = prevPass;
    if (prevToasts === undefined) delete process.env.BACKUPS_PRO_DISABLE_TOASTS;
    else process.env.BACKUPS_PRO_DISABLE_TOASTS = prevToasts;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('fresh installs start completely blank while existing saved profile and machine bindings are preserved', async () => {
  const defaultProfile = createDefaultProfileConfig();
  const defaultMachine = createDefaultMachineConfig();
  assert.deepEqual(defaultProfile.sourceGroups, []);
  assert.deepEqual(defaultProfile.schedules, []);
  assert.deepEqual(defaultProfile.destinations, []);
  assert.deepEqual(defaultMachine.sourceBindings, {});
  assert.deepEqual(defaultMachine.destinationBindings, {});

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-default-paths-'));
  const prevHome = process.env.BACKUPS_PRO_HOME;
  process.env.BACKUPS_PRO_HOME = path.join(tmp, 'home');
  try {
    const initial = await loadAppConfig();
    assert.deepEqual(initial.profile.sourceGroups, []);
    assert.deepEqual(initial.profile.schedules, []);
    assert.deepEqual(initial.machine.sourceBindings, {});

    const existingPath = path.join(tmp, 'custom-user-repos');
    initial.profile.sourceGroups = [
      {
        id: 'my-work',
        name: 'My Work',
        enabled: true,
        format: 'tar-zst-bbx',
        includeGitHealth: true,
        excludeDirectories: [],
        excludeFileNames: [],
        destinationIds: [],
      },
    ];
    initial.machine.sourceBindings['my-work'] = [existingPath];
    await saveAppConfig(initial);

    const reloaded = await loadAppConfig();
    assert.equal(reloaded.profile.sourceGroups.length, 1);
    assert.equal(reloaded.profile.sourceGroups[0]?.name, 'My Work');
    assert.deepEqual(reloaded.machine.sourceBindings['my-work'], [existingPath]);
  } finally {
    if (prevHome === undefined) delete process.env.BACKUPS_PRO_HOME;
    else process.env.BACKUPS_PRO_HOME = prevHome;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('Linux tool version parsing, semver tag selection, GNOME GVFS guards, and rclone flag-injection defense', async () => {
  // Linux p7zip-full [64] banner, 7zz (z) banner, rclone, restic, git
  assert.equal(parseSoftwareVersionOutput('sevenZip', '7-Zip [64] 16.02 : Copyright (c) 1999-2016 Igor Pavlov'), '16.02');
  assert.equal(parseSoftwareVersionOutput('sevenZip', '7-Zip (z) 24.08 (x64) : Copyright (c) 1999-2024 Igor Pavlov'), '24.08');
  assert.equal(parseSoftwareVersionOutput('rclone', 'rclone v1.68.2\n- os/version: ubuntu 24.04'), '1.68.2');
  assert.equal(parseSoftwareVersionOutput('rclone', 'rclone v1.60.1-DEV\n- os/version: ubuntu 24.04'), '1.60.1-DEV');
  assert.equal(parseSoftwareVersionOutput('restic', 'restic 0.17.3 compiled with go1.23.3 on linux/amd64'), '0.17.3');
  assert.equal(parseSoftwareVersionOutput('git', 'git version 2.43.0'), '2.43.0');

  // Semver tag ordering (lexicographical 'v2.9.5' must NOT beat 'v2.49.0')
  assert.equal(
    pickHighestSemverTag([{ name: 'v2.9.5' }, { name: 'v2.49.0' }, { name: 'v2.48.1' }, { name: 'v2.50.0-rc0' }]),
    'v2.49.0'
  );

  // GNOME Online Accounts GVFS path detection & safety guard
  const gvfsGdrive = '/run/user/1000/gvfs/google-drive:host=example.com,user=dev';
  const gvfsOnedrive = '/run/user/1000/gvfs/onedrive:host=example.com,user=dev';
  assert.equal(isGnomeGvfsPath(gvfsGdrive), true);
  assert.equal(isGnomeGvfsGoogleDrivePath(gvfsGdrive), true);
  assert.equal(isGnomeGvfsPath(gvfsOnedrive), true);
  assert.equal(isGnomeGvfsGoogleDrivePath(gvfsOnedrive), false);
  assert.equal(isGnomeGvfsPath('/home/dev/OneDrive'), false);
  await assert.rejects(
    () => copyVerifiedToDestination('dummy.bbx', `${gvfsGdrive}/Backups-Pro`, 'test.bbx'),
    /opaque Drive IDs/
  );

  // rclone CLI flag-injection guards
  assert.ok(
    validateCloudPullJobInputs({
      id: 'p1',
      name: 'Bad Remote',
      enabled: true,
      provider: 'google-drive',
      rcloneRemote: '--config=/tmp/evil',
      remoteSubpath: '',
      targetDestinationId: 'd1',
      targetSubfolder: 'gdrive',
      versionDeletedFiles: true,
      encryptAtRest: false,
    })?.includes('must not start with "-"')
  );
  assert.ok(
    validateCloudPullJobInputs({
      id: 'p2',
      name: 'Bad BWLimit',
      enabled: true,
      provider: 'google-drive',
      rcloneRemote: 'gdrive:',
      remoteSubpath: '',
      bandwidthLimit: '10M --exec=evil',
      targetDestinationId: 'd1',
      targetSubfolder: 'gdrive',
      versionDeletedFiles: true,
      encryptAtRest: false,
    })?.includes('Invalid rclone bandwidth limit')
  );
  assert.equal(
    validateCloudPullJobInputs({
      id: 'p3',
      name: 'Valid Remote',
      enabled: true,
      provider: 'google-drive',
      rcloneRemote: 'gdrive:',
      remoteSubpath: 'Photos',
      bandwidthLimit: '15M',
      targetDestinationId: 'd1',
      targetSubfolder: 'gdrive',
      versionDeletedFiles: true,
      encryptAtRest: false,
    }),
    null
  );
});
