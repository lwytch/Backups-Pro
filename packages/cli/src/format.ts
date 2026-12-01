export function padRight(text: string, width: number): string {
  return text.length >= width ? `${text.slice(0, Math.max(1, width - 1))} ` : text.padEnd(width, ' ');
}

export function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, idx) =>
    Math.max(h.length, ...rows.map((r) => (r[idx] ?? '').length)) + 2
  );
  const headLine = headers.map((h, i) => padRight(h, widths[i]!)).join('');
  const sepLine = widths.map((w) => '-'.repeat(Math.max(2, w - 1)) + ' ').join('');
  const body = rows.map((r) => r.map((cell, i) => padRight(cell ?? '', widths[i]!)).join(''));
  return [headLine, sepLine, ...body].join('\n');
}

export function formatRelativeAge(iso?: string): string {
  if (!iso) return 'never';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return 'just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
