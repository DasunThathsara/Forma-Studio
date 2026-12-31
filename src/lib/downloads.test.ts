import { describe, expect, it } from 'vitest';
import { downloadActive, linkError } from './downloads';

describe('download input validation', () => {
  it('accepts HTTP media links and rejects credentials and non-web protocols', () => {
    expect(linkError('https://example.org/post?id=123')).toBeNull();
    expect(linkError('http://example.org/image.png')).toBeNull();
    for (const input of [
      'file:///C:/private',
      'https://user:pass@example.org/file',
      'javascript:alert(1)',
      'not a url',
    ])
      expect(linkError(input)).not.toBeNull();
  });
  it('keeps interrupted downloads separate from active transfers', () => {
    expect(downloadActive('downloading')).toBe(true);
    expect(downloadActive('queued')).toBe(true);
    expect(downloadActive('finalizing')).toBe(true);
    expect(downloadActive('interrupted')).toBe(false);
    expect(downloadActive('completed')).toBe(false);
  });
});
