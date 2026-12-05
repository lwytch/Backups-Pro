import fs from 'node:fs/promises';

export interface LogEntry {
  offset: number;
  ts: string;
  level: string;
  message: string;
  data?: unknown;
  partial?: boolean;
}

export interface LogPage {
  entries: LogEntry[];
  start: number;
  end: number;
  fileSize: number;
  hasEarlier: boolean;
  reset: boolean;
}

export interface LogPageOptions {
  before?: number;
  after?: number;
  limit?: number;
}

/** Byte cursors stay on record boundaries, including when an append ends halfway through a line. */
export async function readLogPage(filePath: string, options: LogPageOptions = {}): Promise<LogPage> {
  const limit = Math.max(1, Math.min(2000, Math.floor(options.limit ?? 500)));
  if (!Number.isFinite(limit) || (options.before !== undefined && options.after !== undefined))
    throw new Error('Invalid log page request.');
  for (const cursor of [options.before, options.after]) {
    if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 0))
      throw new Error('Invalid log cursor.');
  }
  const file = await fs.open(filePath, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!file) return { entries: [], start: 0, end: 0, fileSize: 0, hasEarlier: false, reset: true };
  try {
    const { size } = await file.stat();
    const requestedCursor = options.after ?? options.before;
    const reset = requestedCursor !== undefined && requestedCursor > size;
    const forwards = options.after !== undefined && !reset;
    const boundary = reset ? size : (requestedCursor ?? size);
    let start = boundary;
    let end = boundary;
    let newlines = 0;
    const chunks: Buffer[] = [];
    const read = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      let total = 0;
      while (total < length) {
        const { bytesRead } = await file.read(buffer, total, length - total, position + total);
        if (!bytesRead) break;
        total += bytesRead;
      }
      return buffer.subarray(0, total);
    };
    while (forwards ? end < size && newlines < limit : start > 0 && newlines <= limit) {
      const position = forwards ? end : Math.max(0, start - 64 * 1024);
      const chunk = await read(position, forwards ? Math.min(64 * 1024, size - end) : start - position);
      if (!chunk.length) break;
      for (let i = chunk.indexOf(10); i !== -1; i = chunk.indexOf(10, i + 1)) newlines++;
      if (forwards) {
        chunks.push(chunk);
        end += chunk.length;
      } else {
        chunks.unshift(chunk);
        start = position;
      }
    }
    const buffer = Buffer.concat(chunks);
    // Backward reads may begin halfway through a UTF-8 character or record.
    let position = !forwards && start > 0 ? buffer.indexOf(10) + 1 : 0;
    const records: Array<{ start: number; end: number; partial: boolean }> = [];
    while (position < buffer.length) {
      const newline = buffer.indexOf(10, position);
      const next = newline < 0 ? buffer.length : newline + 1;
      records.push({ start: position, end: next, partial: newline < 0 });
      position = next;
    }
    const selected = forwards ? records.slice(0, limit) : records.slice(-limit);
    const entries = selected.flatMap((record) => {
      const line = buffer
        .subarray(record.start, record.end)
        .toString('utf8')
        .replace(/[\r\n]+$/, '');
      if (!line) return [];
      const entry: LogEntry = {
        offset: start + record.start,
        ts: '',
        level: 'INFO',
        message: line,
        partial: record.partial,
      };
      try {
        const parsed: unknown = JSON.parse(line);
        if (parsed && typeof parsed === 'object') {
          const data = parsed as Record<string, unknown>;
          entry.ts = typeof data.ts === 'string' ? data.ts : '';
          entry.level = typeof data.level === 'string' ? data.level : 'INFO';
          entry.message = typeof data.message === 'string' ? data.message : line;
          entry.data = data.data;
        }
      } catch {
        /* Plain-text logs and a record still being written remain visible. */
      }
      return [entry];
    });
    const first = selected[0];
    const last = selected.at(-1);
    const pageStart = first ? start + first.start : boundary;
    const pageEnd = last ? start + (last.partial ? last.start : last.end) : boundary;
    return { entries, start: pageStart, end: pageEnd, fileSize: size, hasEarlier: pageStart > 0, reset };
  } finally {
    await file.close();
  }
}
