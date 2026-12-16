import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildWindowsTaskXml,
  estimatePlainCopyDiskBytes,
  type ScheduleConfig,
  type ScannedItem,
} from '../index.js';

test('estimatePlainCopyDiskBytes accurately detects 1 MB exFAT cluster inflation on small files', () => {
  // 1,000 tiny 500-byte project files = 500 KB logical!
  const items: ScannedItem[] = Array.from({ length: 1000 }, (_, i) => ({
    rootIndex: 0,
    relPath: `src/file-${i}.ts`,
    absPath: `/tmp/src/file-${i}.ts`,
    kind: 'file',
    size: 500,
    mode: 0o644,
    mtimeMs: Date.now(),
  }));

  const ntfs4k = estimatePlainCopyDiskBytes(items, 4096, 'NTFS');
  const exfat1m = estimatePlainCopyDiskBytes(items, 1_048_576, 'exFAT');

  assert.equal(ntfs4k.logicalBytes, 500_000);
  // NTFS keeps <=700 B files MFT-resident (~500 KB total)
  assert.equal(ntfs4k.allocatedBytes, 500_000);
  assert.ok(ntfs4k.inflationRatio <= 1.05);

  // exFAT with 1 MB allocation units turns 500 KB of tiny files into 1,048,576,000 bytes (~1 GB = 2,097x!)
  assert.equal(exfat1m.logicalBytes, 500_000);
  assert.equal(exfat1m.allocatedBytes, 1000 * 1_048_576);
  assert.ok(exfat1m.inflationRatio > 2000);
});

test('buildWindowsTaskXml invokes node directly with Hidden=true and ZERO VBScript/PowerShell Bypass', () => {
  const sched: ScheduleConfig = {
    id: 'sched-nightly',
    name: 'Nightly Backup',
    enabled: true,
    cadence: 'daily',
    time: '02:30',
    catchUpOnLogon: true,
    catchUpOnUnlock: false,
    skipIfAlreadyBackedUpToday: false,
    sourceGroupIds: ['git-copied-backup'],
    maxRuntimeHours: 6,
  };
  const xml = buildWindowsTaskXml({
    schedule: sched,
    executable: 'C:\\Program Files\\nodejs\\node.exe',
    argumentsStr: '"C:\\App\\cli.js" run --scheduled --schedule-id "sched-nightly"',
    workingDirectory: 'C:\\App',
    userId: 'HOST\\user',
  });
  assert.ok(xml.includes('<Hidden>true</Hidden>'));
  assert.ok(xml.includes('<Command>C:\\Program Files\\nodejs\\node.exe</Command>'));
  assert.ok(!/wscript\.exe/i.test(xml));
  assert.ok(!/\.vbs/i.test(xml));
  assert.ok(!/ExecutionPolicy\s+Bypass/i.test(xml));
});

test('Backups-Pro source tree has ZERO wscript.exe, .vbs hidden launcher, or -ExecutionPolicy Bypass anti-patterns', () => {
  const coreSrcDir = path.resolve(import.meta.dirname, '..', '..', 'src');
  const files = fs.readdirSync(coreSrcDir).filter((f) => f.endsWith('.ts'));
  for (const f of files) {
    if (f === 'scheduler.ts') continue; // scheduler.ts explicitly checks for & cleans up legacy .vbs/wscript tasks
    const content = fs.readFileSync(path.join(coreSrcDir, f), 'utf8');
    assert.ok(!/-ExecutionPolicy['",\s]+Bypass/i.test(content), `Found -ExecutionPolicy Bypass in ${f}`);
    assert.ok(!/run-scheduled-hidden\.vbs/i.test(content), `Found .vbs launcher in ${f}`);
  }
  const schedContent = fs.readFileSync(path.join(coreSrcDir, 'scheduler.ts'), 'utf8');
  assert.ok(!/-ExecutionPolicy['",\s]+Bypass/i.test(schedContent), 'Found -ExecutionPolicy Bypass in scheduler.ts');
  assert.ok(!/WScript\.Shell/i.test(schedContent), 'Found WScript.Shell in scheduler.ts');
});
