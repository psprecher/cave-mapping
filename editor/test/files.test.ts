import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { fileKind } from '../src/files';

const file = (data: string | number[] | Uint8Array, name = 'x') => new File([typeof data === 'string' ? data : new Uint8Array(data)], name);

describe('fileKind', () => {
  it('tells files apart by content, whatever their name', async () => {
    expect(await fileKind(file([0xff, 0xd8, 0xff, 0xe0], 'scan.json'))).toBe('image');
    expect(await fileKind(file([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image');
    expect(await fileKind(file(zipSync({ a: new Uint8Array(1) })))).toBe('zip');
    expect(await fileKind(file('\ufeff\n {"format": "cavemap-scraps"}'))).toBe('json');
  });
  it('says what is wrong with other files', async () => {
    await expect(fileKind(file('%PDF-1.7', 'Book37.pdf'))).rejects.toThrow(/Book37\.pdf is a PDF/);
    await expect(fileKind(file('hello', 'a.txt'))).rejects.toThrow(/a\.txt is not a scan/);
    await expect(fileKind(file(''))).rejects.toThrow(/is not a scan/);
  });
});
