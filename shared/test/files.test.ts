import { describe, expect, it } from 'vitest';
import { sanitizeFileName } from '../src/files.ts';

describe('sanitizeFileName', () => {
  it.each([
    ['Me at the zoo', 'Me at the zoo'],
    ['AC/DC: Back in Black?', 'AC-DC Back in Black'],
    ['  .hidden  ', 'hidden'],
    ['trailing dots...', 'trailing dots'],
    ['tab\there\nnewline', 'tab here newline'],
    ['"quoted" <tag> |pipe| *star*', 'quoted tag pipe star'],
    ['PSY - GANGNAM STYLE(강남스타일) M/V', 'PSY - GANGNAM STYLE(강남스타일) M-V'],
    ['', 'video'],
    ['???', 'video'],
    ['../../etc/passwd', 'etc-passwd'],
  ])('%j → %j', (input, out) => expect(sanitizeFileName(input)).toBe(out));

  it('caps length by bytes without splitting characters', () => {
    const s = sanitizeFileName('강'.repeat(300));
    expect(new TextEncoder().encode(s).length).toBeLessThanOrEqual(200);
    expect(s).toBe('강'.repeat(66));
  });
});
