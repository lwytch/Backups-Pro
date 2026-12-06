import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureAppDirectories, resolveAppDirectories, writeFileAtomic } from './paths.js';
import type {
  BackupRunRecord,
  Compliance321Summary,
  DestinationCopyRecord,
  FleetMachineStatus,
  GroupCompliance321Summary,
  LiveRunState,
  SnapshotRecord,
  SourceGroupConfig,
} from './types.js';

function processHasExited(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

export class BackupCatalog {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath?: string) {
    const dirs = resolveAppDirectories();
    this.dbPath = dbPath ?? dirs.catalogDbPath;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.db.prepare('PRAGMA table_info(runs)').all().some(col => col.name === 'schedule_id')) {
        this.db.exec('ALTER TABLE runs ADD COLUMN schedule_id TEXT');
      }
      const snapCols = new Set(this.db.prepare('PRAGMA table_info(snapshots)').all().map(col => String(col.name)));
      if (!snapCols.has('backup_mode')) this.db.exec("ALTER TABLE snapshots ADD COLUMN backup_mode TEXT DEFAULT 'full'");
      if (!snapCols.has('base_snapshot_id')) this.db.exec('ALTER TABLE snapshots ADD COLUMN base_snapshot_id TEXT');
      if (!snapCols.has('base_archive_file')) this.db.exec('ALTER TABLE snapshots ADD COLUMN base_archive_file TEXT');
      if (!snapCols.has('changed_file_count')) this.db.exec('ALTER TABLE snapshots ADD COLUMN changed_file_count INTEGER');
      if (!snapCols.has('deleted_file_count')) this.db.exec('ALTER TABLE snapshots ADD COLUMN deleted_file_count INTEGER');
      if (!snapCols.has('coverage_json')) this.db.exec('ALTER TABLE snapshots ADD COLUMN coverage_json TEXT');
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); this.db.close(); throw err; }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        trigger TEXT NOT NULL,
        status TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        machine_name TEXT NOT NULL,
        source_group_ids TEXT NOT NULL,
        summary TEXT NOT NULL,
        warnings TEXT NOT NULL,
        error TEXT,
        log_file TEXT
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        machine_id TEXT NOT NULL,
        machine_name TEXT NOT NULL,
        os TEXT NOT NULL,
        origin_volume_id TEXT NOT NULL,
        origin_volume_label TEXT,
        origin_paths TEXT NOT NULL,
        source_group_id TEXT NOT NULL,
        source_group_name TEXT NOT NULL,
        format TEXT NOT NULL,
        encryption TEXT NOT NULL,
        key_id TEXT NOT NULL,
        archive_file TEXT NOT NULL,
        split_parts TEXT NOT NULL,
        archive_bytes INTEGER NOT NULL,
        archive_sha256 TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        file_count INTEGER NOT NULL,
        directory_count INTEGER NOT NULL,
        symlink_count INTEGER NOT NULL,
        total_bytes INTEGER NOT NULL,
        git_repo_count INTEGER NOT NULL,
        git_fsck TEXT NOT NULL,
        verification TEXT NOT NULL,
        status TEXT NOT NULL,
        backup_mode TEXT DEFAULT 'full',
        base_snapshot_id TEXT,
        base_archive_file TEXT,
        changed_file_count INTEGER,
        deleted_file_count INTEGER
      );

      CREATE TABLE IF NOT EXISTS destination_copies (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL,
        destination_id TEXT NOT NULL,
        destination_name TEXT NOT NULL,
        destination_type TEXT NOT NULL,
        drive_id TEXT,
        mount_path TEXT,
        relative_path TEXT NOT NULL,
        status TEXT NOT NULL,
        verified_sha256 TEXT,
        error_message TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (snapshot_id) REFERENCES snapshots(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS fleet_cache (
        machine_id TEXT PRIMARY KEY,
        machine_name TEXT NOT NULL,
        os TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_created ON snapshots(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_snapshots_group ON snapshots(source_group_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_copies_snapshot ON destination_copies(snapshot_id);
      CREATE INDEX IF NOT EXISTS idx_copies_dest ON destination_copies(destination_id, status);
    `);
  }

  close(): void {
    this.db.close();
  }

  // Serialize ownership changes across CLI and desktop processes. The pid file
  // remains compatible with earlier versions and is never held open.
  private withLockTransaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      return action();
    } finally {
      this.db.exec('COMMIT');
    }
  }

  acquireRunLock(lockDir: string): boolean {
    return this.withLockTransaction(() => {
      const ownerPath = path.join(lockDir, 'pid');
      const owner = fs.existsSync(ownerPath) ? Number(fs.readFileSync(ownerPath, 'utf8')) : 0;
      if (Number.isSafeInteger(owner) && owner > 0) {
        if (!processHasExited(owner)) return false;
      } else if (fs.existsSync(lockDir) && Date.now() - fs.statSync(lockDir).mtimeMs < 30_000) {
        // Give older writers time to finish creating their pid file.
        return false;
      }
      fs.mkdirSync(lockDir, { recursive: true });
      fs.writeFileSync(ownerPath, String(process.pid));
      return true;
    });
  }

  releaseRunLock(lockDir: string): void {
    this.withLockTransaction(() => {
      const ownerPath = path.join(lockDir, 'pid');
      if (fs.readFileSync(ownerPath, 'utf8') === String(process.pid)) {
        fs.unlinkSync(ownerPath);
        fs.rmdirSync(lockDir);
      }
    });
  }

  reconcileStoppedRun(runId: string, message: string): { status: string; summary: string } | undefined {
    const ts = new Date().toISOString();
    const { changes } = this.db.prepare(`UPDATE runs SET status='failed', summary=?, error=?, finished_at=?
      WHERE id=? AND status='running'`).run(message, message, ts, runId);
    const run = this.db.prepare('SELECT status, summary, log_file AS logFile FROM runs WHERE id=?').get(runId) as
      { status: string; summary: string; logFile?: string } | undefined;
    if (changes && run?.logFile && path.dirname(run.logFile) === resolveAppDirectories().logsDir) {
      try {
        fs.appendFileSync(run.logFile, JSON.stringify({ ts, level: 'ERROR', message }) + '\n');
      } catch {
        // The catalog still records the interruption if its log is unavailable.
      }
    }
    return run;
  }

  upsertRun(run: BackupRunRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO runs (id, started_at, finished_at, trigger, status, machine_id, machine_name, source_group_ids, summary, warnings, error, log_file, schedule_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        finished_at=excluded.finished_at,
        status=excluded.status,
        summary=excluded.summary,
        warnings=excluded.warnings,
        error=excluded.error,
        log_file=excluded.log_file
    `);
    stmt.run(
      run.id,
      run.startedAt,
      run.finishedAt ?? null,
      run.trigger,
      run.status,
      run.machineId,
      run.machineName,
      JSON.stringify(run.sourceGroupIds),
      run.summary,
      JSON.stringify(run.warnings),
      run.error ?? null,
      run.logFile ?? null, run.scheduleId ?? null
    );
  }

  listRuns(limit = 50): BackupRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      startedAt: String(r.started_at),
      finishedAt: r.finished_at ? String(r.finished_at) : undefined,
      scheduleId: r.schedule_id ? String(r.schedule_id) : undefined,
      trigger: String(r.trigger) as BackupRunRecord['trigger'],
      status: String(r.status) as BackupRunRecord['status'],
      machineId: String(r.machine_id),
      machineName: String(r.machine_name),
      sourceGroupIds: JSON.parse(String(r.source_group_ids)) as string[],
      summary: String(r.summary),
      warnings: JSON.parse(String(r.warnings)) as string[],
      error: r.error ? String(r.error) : undefined,
      logFile: r.log_file ? String(r.log_file) : undefined,
    }));
  }

  insertSnapshot(snap: SnapshotRecord): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO snapshots (
        id, run_id, created_at, machine_id, machine_name, os, origin_volume_id, origin_volume_label,
        origin_paths, source_group_id, source_group_name, format, encryption, key_id, archive_file,
        split_parts, archive_bytes, archive_sha256, content_sha256, file_count, directory_count,
        symlink_count, total_bytes, git_repo_count, git_fsck, verification, status,
        backup_mode, base_snapshot_id, base_archive_file, changed_file_count, deleted_file_count, coverage_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      snap.id,
      snap.runId,
      snap.createdAt,
      snap.machineId,
      snap.machineName,
      snap.os,
      snap.originVolumeId,
      snap.originVolumeLabel ?? null,
      JSON.stringify(snap.originPaths),
      snap.sourceGroupId,
      snap.sourceGroupName,
      snap.format,
      snap.encryption,
      snap.keyId,
      snap.archiveFile,
      JSON.stringify(snap.splitParts),
      snap.archiveBytes,
      snap.archiveSha256,
      snap.contentSha256,
      snap.fileCount,
      snap.directoryCount,
      snap.symlinkCount,
      snap.totalBytes,
      snap.gitRepoCount,
      snap.gitFsck,
      snap.verification,
      snap.status,
      snap.backupMode ?? 'full',
      snap.baseSnapshotId ?? null,
      snap.baseArchiveFile ?? null,
      snap.changedFileCount ?? null,
      snap.deletedFileCount ?? null,
      snap.coverage ? JSON.stringify(snap.coverage) : null
    );
    for (const copy of snap.copies) {
      this.upsertDestinationCopy(copy);
    }
  }

  upsertDestinationCopy(copy: DestinationCopyRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO destination_copies (
        id, snapshot_id, destination_id, destination_name, destination_type, drive_id,
        mount_path, relative_path, status, verified_sha256, error_message, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        mount_path=excluded.mount_path,
        relative_path=excluded.relative_path,
        status=excluded.status,
        verified_sha256=excluded.verified_sha256,
        error_message=excluded.error_message,
        updated_at=excluded.updated_at
    `);
    stmt.run(
      copy.id,
      copy.snapshotId,
      copy.destinationId,
      copy.destinationName,
      copy.destinationType,
      copy.driveId ?? null,
      copy.mountPath ?? null,
      copy.relativePath,
      copy.status,
      copy.verifiedSha256 ?? null,
      copy.errorMessage ?? null,
      copy.updatedAt
    );
  }

  listSnapshots(filters?: {
    machineName?: string;
    sourceGroupId?: string;
    destinationId?: string;
    limit?: number;
  }): SnapshotRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters?.machineName) {
      clauses.push('machine_name = ?');
      params.push(filters.machineName);
    }
    if (filters?.sourceGroupId) {
      clauses.push('source_group_id = ?');
      params.push(filters.sourceGroupId);
    }
    if (filters?.destinationId) {
      clauses.push('id IN (SELECT snapshot_id FROM destination_copies WHERE destination_id = ?)');
      params.push(filters.destinationId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = filters?.limit ?? 100;
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM snapshots ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;

    const copyStmt = this.db.prepare('SELECT * FROM destination_copies WHERE snapshot_id = ? ORDER BY destination_name ASC');

    return rows.map((r) => {
      const copies = (copyStmt.all(String(r.id)) as Array<Record<string, unknown>>).map((c) => ({
        id: String(c.id),
        snapshotId: String(c.snapshot_id),
        destinationId: String(c.destination_id),
        destinationName: String(c.destination_name),
        destinationType: String(c.destination_type) as DestinationCopyRecord['destinationType'],
        driveId: c.drive_id ? String(c.drive_id) : undefined,
        mountPath: c.mount_path ? String(c.mount_path) : undefined,
        relativePath: String(c.relative_path),
        status: String(c.status) as DestinationCopyRecord['status'],
        verifiedSha256: c.verified_sha256 ? String(c.verified_sha256) : undefined,
        errorMessage: c.error_message ? String(c.error_message) : undefined,
        updatedAt: String(c.updated_at),
      }));
      return {
        id: String(r.id),
        runId: String(r.run_id),
        createdAt: String(r.created_at),
        machineId: String(r.machine_id),
        machineName: String(r.machine_name),
        os: String(r.os) as SnapshotRecord['os'],
        originVolumeId: String(r.origin_volume_id),
        originVolumeLabel: r.origin_volume_label ? String(r.origin_volume_label) : undefined,
        originPaths: JSON.parse(String(r.origin_paths)) as string[],
        sourceGroupId: String(r.source_group_id),
        sourceGroupName: String(r.source_group_name),
        format: String(r.format) as SnapshotRecord['format'],
        encryption: String(r.encryption),
        keyId: String(r.key_id),
        archiveFile: String(r.archive_file),
        splitParts: JSON.parse(String(r.split_parts)) as string[],
        archiveBytes: Number(r.archive_bytes),
        archiveSha256: String(r.archive_sha256),
        contentSha256: String(r.content_sha256),
        fileCount: Number(r.file_count),
        coverage: r.coverage_json ? JSON.parse(String(r.coverage_json)) as SnapshotRecord['coverage'] : undefined,
        directoryCount: Number(r.directory_count),
        symlinkCount: Number(r.symlink_count),
        totalBytes: Number(r.total_bytes),
        gitRepoCount: Number(r.git_repo_count),
        gitFsck: String(r.git_fsck) as SnapshotRecord['gitFsck'],
        verification: String(r.verification) as SnapshotRecord['verification'],
        status: String(r.status) as SnapshotRecord['status'],
        backupMode: (r.backup_mode ? String(r.backup_mode) : 'full') as SnapshotRecord['backupMode'],
        baseSnapshotId: r.base_snapshot_id ? String(r.base_snapshot_id) : undefined,
        baseArchiveFile: r.base_archive_file ? String(r.base_archive_file) : undefined,
        changedFileCount: r.changed_file_count !== null && r.changed_file_count !== undefined ? Number(r.changed_file_count) : undefined,
        deletedFileCount: r.deleted_file_count !== null && r.deleted_file_count !== undefined ? Number(r.deleted_file_count) : undefined,
        copies,
      };
    });
  }

  getLatestFullSnapshotForGroup(
    sourceGroupId: string,
    machineId?: string,
    format?: SnapshotRecord['format']
  ): SnapshotRecord | null {
    const clauses = [
      'source_group_id = ?',
      "(backup_mode IS NULL OR backup_mode = 'full')",
      "status IN ('success', 'warning')",
      "EXISTS (SELECT 1 FROM destination_copies dc WHERE dc.snapshot_id = snapshots.id AND dc.status IN ('synced', 'offline-pending'))",
    ];
    const params: string[] = [sourceGroupId];
    if (machineId) {
      clauses.push('machine_id = ?');
      params.push(machineId);
    }
    if (format) {
      clauses.push('format = ?');
      params.push(format);
    }
    const row = this.db
      .prepare(`SELECT id FROM snapshots WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 1`)
      .get(...params) as { id: string } | undefined;
    if (!row) return null;
    return this.listSnapshots({ sourceGroupId, limit: 50 }).find((s) => s.id === row.id) ?? null;
  }

  getLatestSnapshotForGroup(sourceGroupId: string, machineId?: string): SnapshotRecord | null {
    const clauses = [
      'source_group_id = ?',
      "EXISTS (SELECT 1 FROM destination_copies dc WHERE dc.snapshot_id = snapshots.id AND dc.status IN ('synced', 'offline-pending'))",
    ];
    const params: string[] = [sourceGroupId];
    if (machineId) {
      clauses.push('machine_id = ?');
      params.push(machineId);
    }
    const row = this.db
      .prepare(`SELECT id FROM snapshots WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 1`)
      .get(...params) as { id: string } | undefined;
    if (!row) return null;
    return this.listSnapshots({ sourceGroupId, limit: 20 }).find((s) => s.id === row.id) ?? null;
  }

  markCopyStatus(
    copyId: string,
    status: DestinationCopyRecord['status'],
    errorMessage?: string
  ): void {
    this.db
      .prepare('UPDATE destination_copies SET status = ?, error_message = ?, updated_at = ? WHERE id = ?')
      .run(status, errorMessage ?? null, new Date().toISOString(), copyId);
  }

  /**
   * Marks matching destination copies as 'pruned' or 'removed' in catalog.db after retention pruning
   * or drive reconciliation. Matches either exact archive_file/relative_path leaf or snapshot stem.
   */
  markPrunedCopiesInCatalog(
    destinationId: string,
    prunedStemsOrNames: string[],
    status: 'pruned' | 'removed' = 'pruned',
    reason = 'Pruned by retention policy'
  ): number {
    if (prunedStemsOrNames.length === 0) return 0;
    const rows = this.db
      .prepare(
        `SELECT dc.id AS copy_id, dc.relative_path, s.archive_file
         FROM destination_copies dc
         JOIN snapshots s ON s.id = dc.snapshot_id
         WHERE dc.destination_id = ? AND dc.status = 'synced'`
      )
      .all(destinationId) as Array<{ copy_id: string; relative_path: string; archive_file: string }>;

    const targetSet = new Set(prunedStemsOrNames.map((s) => s.toLowerCase()));
    const nowIso = new Date().toISOString();
    const updateStmt = this.db.prepare(
      'UPDATE destination_copies SET status = ?, error_message = ?, updated_at = ? WHERE id = ?'
    );
    let updated = 0;
    for (const row of rows) {
      const leaf = path.posix.basename(row.relative_path.replace(/\\/g, '/')).toLowerCase();
      const arch = row.archive_file.toLowerCase();
      const stem = arch
        .replace(/\.manifest\.json$/, '')
        .replace(/\.part\d{3}$/, '')
        .replace(/\.(tar\.zst\.bbx|tar\.gz\.bbx|7z\.bbx|bundle\.bbx|7z|tar\.aes)$/, '');
      if (targetSet.has(leaf) || targetSet.has(arch) || targetSet.has(stem)) {
        updateStmt.run(status, reason, nowIso, row.copy_id);
        updated++;
      }
    }
    return updated;
  }

  /**
   * Removes snapshot history rows from catalog.db ONLY when ZERO live ('synced')
   * or detached ('offline-pending' / 'queued-outbox') destination copies remain.
   * Never deletes any files on disk.
   */
  purgeOrphanedSnapshots(): { deletedSnapshots: number } {
    const res = this.db
      .prepare(
        `DELETE FROM snapshots
         WHERE NOT EXISTS (
           SELECT 1 FROM destination_copies dc
           WHERE dc.snapshot_id = snapshots.id
             AND dc.status IN ('synced', 'offline-pending', 'queued-outbox')
         )`
      )
      .run();
    return { deletedSnapshots: Number(res.changes ?? 0) };
  }

  deleteSnapshotRecord(snapshotId: string): boolean {
    const live = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM destination_copies
         WHERE snapshot_id = ? AND status IN ('synced', 'offline-pending', 'queued-outbox')`
      )
      .get(snapshotId) as { cnt: number };
    if (Number(live?.cnt ?? 0) > 0) return false;
    const res = this.db.prepare('DELETE FROM snapshots WHERE id = ?').run(snapshotId);
    return Number(res.changes ?? 0) > 0;
  }

  getLastFullVerificationDate(sourceGroupId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT created_at FROM snapshots WHERE source_group_id = ? AND verification = 'passed-full' ORDER BY created_at DESC LIMIT 1"
      )
      .get(sourceGroupId) as { created_at: string } | undefined;
    return row ? row.created_at : null;
  }

  getDestinationStats(destinationId: string): { snapshotCount: number; lastSyncedAt?: string; pendingCount: number } {
    const synced = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt, MAX(updated_at) AS last_at FROM destination_copies WHERE destination_id = ? AND status = 'synced'"
      )
      .get(destinationId) as { cnt: number; last_at: string | null };
    const pending = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM destination_copies WHERE destination_id = ? AND status IN ('offline-pending', 'queued-outbox')"
      )
      .get(destinationId) as { cnt: number };
    return {
      snapshotCount: Number(synced.cnt ?? 0),
      lastSyncedAt: synced.last_at ?? undefined,
      pendingCount: Number(pending.cnt ?? 0),
    };
  }

  upsertFleetStatus(status: FleetMachineStatus): void {
    const stmt = this.db.prepare(`
      INSERT INTO fleet_cache (machine_id, machine_name, os, updated_at, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(machine_id) DO UPDATE SET
        machine_name=excluded.machine_name,
        os=excluded.os,
        updated_at=excluded.updated_at,
        payload_json=excluded.payload_json
    `);
    stmt.run(status.machineId, status.machineName, status.os, status.updatedAt, JSON.stringify(status));
  }

  listFleetStatuses(): FleetMachineStatus[] {
    const rows = this.db
      .prepare('SELECT payload_json FROM fleet_cache ORDER BY machine_name ASC')
      .all() as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as FleetMachineStatus);
  }

  evaluate321Compliance(sourceGroupId?: string): Compliance321Summary {
    const snaps = this.listSnapshots({ sourceGroupId, limit: 25 });
    const latest = snaps.find((s) => s.copies.some((c) => c.status === 'synced')) ?? snaps[0];
    if (!latest || !latest.copies.some((c) => c.status === 'synced')) {
      return {
        compliant: false,
        totalCopies: 1,
        mediaTypes: ['local-source'],
        hasOffsiteCopy: false,
        details: 'No verified backups recorded yet (only local working copy exists).',
      };
    }

    const syncedCopies = latest.copies.filter((c) => c.status === 'synced');
    const media = new Set<string>(['local-source']);
    let hasOffsite = false;

    for (const copy of syncedCopies) {
      if (['google-drive', 'onedrive-personal', 'onedrive-business', 'icloud', 'nordlocker', 'dropbox'].includes(copy.destinationType)) {
        media.add('cloud');
        hasOffsite = true;
      } else if (copy.destinationType === 'external-drive') {
        media.add('external-usb');
      } else if (copy.destinationType === 'nas') {
        media.add('nas');
      } else {
        media.add('local-disk');
      }
    }

    const totalCopies = 1 + syncedCopies.length; // 1 live copy + N synced backup destinations
    const compliant = totalCopies >= 3 && media.size >= 2 && hasOffsite;
    return {
      compliant,
      totalCopies,
      mediaTypes: [...media],
      hasOffsiteCopy: hasOffsite,
      details: compliant
        ? `3-2-1 compliant: ${totalCopies} copies across ${media.size} media types including offsite cloud.`
        : `Needs attention: ${totalCopies}/3 copies, ${media.size}/2 media types, offsite=${hasOffsite ? 'yes' : 'no'}.`,
    };
  }

  evaluate321ComplianceForProfile(sourceGroups: SourceGroupConfig[]): Compliance321Summary {
    if (sourceGroups.length === 0) {
      return {
        ...this.evaluate321Compliance(),
        compliantGroupCount: 0,
        totalEnabledGroups: 0,
        groups: [],
      };
    }

    const groupSummaries: GroupCompliance321Summary[] = sourceGroups.map((group) => {
      const snaps = this.listSnapshots({ sourceGroupId: group.id, limit: 25 });
      const latest = snaps.find((s) => s.copies.some((c) => c.status === 'synced')) ?? snaps[0];
      const base = this.evaluate321Compliance(group.id);
      return {
        sourceGroupId: group.id,
        sourceGroupName: group.name,
        enabled: group.enabled,
        compliant: base.compliant,
        totalCopies: base.totalCopies,
        mediaTypes: base.mediaTypes,
        hasOffsiteCopy: base.hasOffsiteCopy,
        latestSnapshotAt: latest?.createdAt,
        latestBackupMode: latest?.backupMode,
        latestFormat: latest?.format,
        latestFileCount: latest?.fileCount,
        latestTotalBytes: latest?.totalBytes,
        details: base.details,
      };
    });

    const enabledGroups = groupSummaries.filter((g) => g.enabled);
    if (enabledGroups.length === 0) {
      const fallback = this.evaluate321Compliance();
      return {
        ...fallback,
        compliantGroupCount: 0,
        totalEnabledGroups: 0,
        groups: groupSummaries,
        details: 'All source groups are currently paused.',
      };
    }

    const compliantGroupCount = enabledGroups.filter((g) => g.compliant).length;
    const totalEnabledGroups = enabledGroups.length;
    const allCompliant = compliantGroupCount === totalEnabledGroups;
    const minCopies = Math.min(...enabledGroups.map((g) => g.totalCopies));
    const allMedia = new Set<string>();
    for (const g of enabledGroups) {
      for (const m of g.mediaTypes) allMedia.add(m);
    }
    const allHaveOffsite = enabledGroups.every((g) => g.hasOffsiteCopy);

    const details =
      totalEnabledGroups === 1
        ? enabledGroups[0]!.details
        : allCompliant
          ? `3-2-1 compliant across all ${totalEnabledGroups} enabled backup groups (every group has ≥3 copies across ≥2 media types including offsite cloud).`
          : `${compliantGroupCount}/${totalEnabledGroups} enabled backup groups meet the 3-2-1 rule (weakest group has ${minCopies}/3 copies).`;

    return {
      compliant: allCompliant,
      totalCopies: minCopies,
      mediaTypes: [...allMedia],
      hasOffsiteCopy: allHaveOffsite,
      details,
      compliantGroupCount,
      totalEnabledGroups,
      groups: groupSummaries,
    };
  }
}

export async function writeLiveRunState(state: LiveRunState): Promise<void> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  await writeFileAtomic(dirs.liveStatePath, `${JSON.stringify(state, null, 2)}\n`);
}

export async function readLiveRunState(catalog?: BackupCatalog): Promise<LiveRunState> {
  const dirs = resolveAppDirectories();
  let parsed: LiveRunState;
  try {
    const raw = await fsp.readFile(dirs.liveStatePath, 'utf8');
    parsed = JSON.parse(raw) as LiveRunState;
  } catch {
    return {
      active: false,
      stage: 'idle',
      percent: 0,
      message: 'Idle',
      updatedAt: new Date().toISOString(),
      warnings: [],
    };
  }
  if (!parsed.active || !parsed.pid || !processHasExited(parsed.pid)) return parsed;

  const db = catalog ?? new BackupCatalog(dirs.catalogDbPath);
  try {
    const interrupted = `The backup process stopped during ${parsed.stage}. Last update: ${parsed.updatedAt}.`;
    const outcome = parsed.runId ? db.reconcileStoppedRun(parsed.runId, interrupted) : undefined;
    const stopped: LiveRunState = {
      ...parsed,
      active: false,
      interrupted: !outcome || outcome.status === 'failed',
      stage: outcome && outcome.status !== 'failed' ? 'done' : 'error',
      message: outcome?.summary ?? interrupted,
    };
    // A new run might already own the shared progress file. Repair the old
    // record only while we hold the same lock used by backup and preview.
    if (db.acquireRunLock(dirs.lockDir)) {
      try {
        const current = JSON.parse(await fsp.readFile(dirs.liveStatePath, 'utf8')) as LiveRunState;
        if (current.active && current.runId === parsed.runId && current.pid === parsed.pid) {
          await writeLiveRunState(stopped);
        }
      } finally {
        db.releaseRunLock(dirs.lockDir);
      }
    }
    return stopped;
  } finally {
    if (!catalog) db.close();
  }
}

export class RunLogger {
  public readonly logPath: string;
  private redactSecrets: string[];

  constructor(prefix = 'backup', secrets: string[] = []) {
    const dirs = resolveAppDirectories();
    fs.mkdirSync(dirs.logsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.logPath = path.join(dirs.logsDir, `${prefix}-${stamp}.jsonl`);
    this.redactSecrets = secrets.filter(Boolean);
  }

  addSecretToRedact(secret: string): void {
    if (secret && !this.redactSecrets.includes(secret)) {
      this.redactSecrets.push(secret);
    }
  }

  log(level: 'INFO' | 'WARN' | 'ERROR', message: string, data?: Record<string, unknown>): void {
    let safeMsg = message;
    for (const secret of this.redactSecrets) {
      if (secret.length >= 4) {
        safeMsg = safeMsg.split(secret).join('***');
      }
    }
    const entry = {
      ts: new Date().toISOString(),
      level,
      message: safeMsg,
      ...(data ? { data } : {}),
    };
    fs.appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  }
}

export async function listRecentLogs(limit: number | null = 20): Promise<Array<{ fileName: string; filePath: string; modifiedAt: string; sizeBytes: number }>> {
  const dirs = resolveAppDirectories();
  if (!fs.existsSync(dirs.logsDir)) return [];
  const out: Array<{ fileName: string; filePath: string; modifiedAt: string; sizeBytes: number }> = [];
  for (const name of await fsp.readdir(dirs.logsDir)) {
    if (!name.endsWith('.jsonl') && !name.endsWith('.log')) continue;
    const full = path.join(dirs.logsDir, name);
    const stat = await fsp.stat(full);
    out.push({ fileName: name, filePath: full, modifiedAt: stat.mtime.toISOString(), sizeBytes: stat.size });
  }
  const sorted = out.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
  return limit === null ? sorted : sorted.slice(0, limit);
}

export async function readLogTail(logPath: string, maxLines = 200): Promise<Array<{ ts: string; level: string; message: string }>> {
  if (!fs.existsSync(logPath)) return [];
  const file = await fsp.open(logPath, 'r');
  let raw: string;
  try {
    const { size } = await file.stat();
    // The open log drawer polls this tail while a backup can append for hours.
    const buffer = Buffer.alloc(Math.min(size, 512 * 1024));
    const start = size - buffer.length;
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
    const tail = buffer.subarray(0, bytesRead);
    raw = tail.subarray(start ? tail.indexOf(10) + 1 : 0).toString('utf8');
  } finally {
    await file.close();
  }
  if (!raw.trim()) return [];
  const lines = raw.trimEnd().split(/\r?\n/).slice(-maxLines);
  return lines.map((line) => {
    try {
      const parsed = JSON.parse(line) as { ts?: string; level?: string; message?: string };
      return {
        ts: parsed.ts ?? '',
        level: parsed.level ?? 'INFO',
        message: parsed.message ?? line,
      };
    } catch {
      return { ts: '', level: 'INFO', message: line };
    }
  });
}
