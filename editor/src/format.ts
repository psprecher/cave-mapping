// JSON output in the repo's style (tools/cavemap/build_scraps.py `dump`): two-space indent,
// with number arrays and lists of coordinate pairs kept on one line so diffs stay readable.

const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number');

export function formatJson(value: unknown): string {
  return fmt(value, '') + '\n';
}

function fmt(v: unknown, indent: string): string {
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    if (isNumArray(v)) return `[${v.map(num).join(', ')}]`;
    if (v.every(isNumArray)) return `[${v.map((p) => `[${(p as number[]).map(num).join(', ')}]`).join(', ')}]`;
    const inner = indent + '  ';
    return `[\n${v.map((x) => inner + fmt(x, inner)).join(',\n')}\n${indent}]`;
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== undefined);
    if (entries.length === 0) return '{}';
    const inner = indent + '  ';
    return `{\n${entries.map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner)}`).join(',\n')}\n${indent}}`;
  }
  return typeof v === 'number' ? num(v) : JSON.stringify(v);
}

function num(n: number): string {
  return JSON.stringify(n);
}
