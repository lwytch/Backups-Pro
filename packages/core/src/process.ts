import { execFile, type ExecFileOptions } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Diagnostics and command-line tools are background work in the desktop app. */
export function execFileAsync(file: string, args: string[], options: ExecFileOptions = {}) {
  return exec(file, args, { ...options, encoding: 'utf8', windowsHide: true });
}
