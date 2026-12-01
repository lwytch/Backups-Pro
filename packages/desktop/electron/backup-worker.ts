import { executeBackupRun, type BackupRunOptions, type BackupExecutionResult } from '@backup-bridge/core';

export type WorkerResult = { result: BackupExecutionResult } | { error: string };

// The parent can exit while a backup is running. All durable status and results
// are written by the engine before we try to notify the original window.
process.once('message', async (options: BackupRunOptions) => {
  let reply: WorkerResult;
  try {
    reply = {
      result: await executeBackupRun({
        ...options,
        shouldSuppressOsToast: () => Boolean(process.connected),
      }),
    };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
    process.exitCode = 1;
  }
  if (process.connected) {
    process.send?.(reply, () => { if (process.connected) process.disconnect(); });
  }
});
