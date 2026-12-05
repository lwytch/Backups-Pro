import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readLogPage } from '../log-history.js';
import { listRecentLogs } from '../catalog.js';

test('log pages expose the complete history and append complete or partial UTF-8 records without gaps', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-log-history-'));
  const file = path.join(tmp, 'backup.jsonl');
  const entry = (i: number) => ({
    ts: '2026-01-01T01:00:00.000Z',
    level: 'INFO',
    message: `entry ${i} café 🧩`,
    data: { step: i },
  });
  try {
    await fs.writeFile(
      file,
      Array.from({ length: 1600 }, (_, i) => JSON.stringify(entry(i))).join('\n') + '\n',
    );
    const latest = await readLogPage(file);
    assert.equal(latest.entries.length, 500);
    assert.equal(latest.entries[0]!.message, entry(1100).message);
    assert.equal(latest.end, latest.fileSize);
    let all = latest.entries;
    let page = latest;
    while (page.hasEarlier) {
      const previousStart = page.start;
      page = await readLogPage(file, { before: page.start });
      assert.ok(page.start < previousStart);
      all = [...page.entries, ...all];
    }
    assert.equal(all.length, 1600);
    assert.equal(new Set(all.map((line) => line.offset)).size, 1600);
    assert.deepEqual(
      all.map((line) => line.message),
      Array.from({ length: 1600 }, (_, i) => entry(i).message),
    );
    assert.deepEqual(all[10]!.data, { step: 10 });

    const next = Buffer.from(JSON.stringify(entry(1600)));
    const split = next.indexOf(Buffer.from('🧩')) + 2;
    await fs.appendFile(file, next.subarray(0, split));
    const partial = await readLogPage(file, { after: latest.end });
    assert.equal(partial.entries.length, 1);
    assert.equal(partial.entries[0]!.partial, true);
    assert.equal(partial.end, latest.end);
    await fs.appendFile(
      file,
      Buffer.concat([next.subarray(split), Buffer.from('\n' + JSON.stringify(entry(1601)) + '\n')]),
    );
    const appended = await readLogPage(file, { after: partial.end });
    assert.equal(appended.entries.length, 2);
    assert.equal(appended.entries[0]!.offset, partial.entries[0]!.offset);
    assert.equal(appended.entries[0]!.message, entry(1600).message);
    assert.equal(appended.entries[1]!.message, entry(1601).message);
    assert.ok(appended.entries.every((line) => !line.partial));

    await fs.writeFile(file, 'replacement log\n');
    const replaced = await readLogPage(file, { after: appended.end });
    assert.equal(replaced.reset, true);
    assert.equal(replaced.entries[0]!.message, 'replacement log');
    await assert.rejects(readLogPage(file, { before: -1 }), /cursor/);
    await assert.rejects(readLogPage(file, { before: 0, after: 0 }), /request/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('long log records and the file list remain accessible beyond the previous byte and file limits', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bb-log-list-'));
  const oldHome = process.env.BACKUP_BRIDGE_HOME;
  process.env.BACKUP_BRIDGE_HOME = tmp;
  try {
    const logs = path.join(tmp, 'state', 'logs');
    await fs.mkdir(logs, { recursive: true });
    for (let i = 0; i < 27; i++) await fs.writeFile(path.join(logs, `backup-${i}.jsonl`), '{}\n');
    assert.equal((await listRecentLogs()).length, 20);
    assert.equal((await listRecentLogs(null)).length, 27);
    const file = path.join(logs, 'backup-long.jsonl');
    const large = 'unicode é '.repeat(100_000);
    await fs.writeFile(
      file,
      JSON.stringify({ message: large }) + '\n' + JSON.stringify({ message: 'last entry' }) + '\n',
    );
    const tail = await readLogPage(file, { limit: 1 });
    assert.equal(tail.entries[0]!.message, 'last entry');
    const previous = await readLogPage(file, { before: tail.start, limit: 1 });
    assert.equal(previous.entries[0]!.message, large);
    assert.equal(previous.start, 0);
    assert.equal(previous.hasEarlier, false);
  } finally {
    if (oldHome === undefined) delete process.env.BACKUP_BRIDGE_HOME;
    else process.env.BACKUP_BRIDGE_HOME = oldHome;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
