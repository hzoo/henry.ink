import { describe, expect, test } from 'bun:test';
import { discussionShareUrl, parseReaderTarget } from '@/henry-ink/reader/url';

describe('parseReaderTarget', () => {
  test('accepts pasted https://, collapsed https:/, encoded https%3A/, and uppercase HTTPS://', () => {
    for (const input of [
      '/https://ciechanow.ski/mechanical-watch/?a=1#power',
      '/https:/ciechanow.ski/mechanical-watch/?a=1#power',
      '/https%3A/ciechanow.ski/mechanical-watch/?a=1#power',
      '/HTTPS://ciechanow.ski/mechanical-watch/?a=1#power',
      'https://ciechanow.ski/mechanical-watch/?a=1#power',
    ]) {
      expect(parseReaderTarget(input)).toEqual({
        targetUrl: 'https://ciechanow.ski/mechanical-watch/?a=1',
        canonicalPath: '/ciechanow.ski/mechanical-watch/?a=1',
        hash: '#power',
      });
    }
  });

  test('handles schemeless domains starting with http and root queries/hashes', () => {
    expect(parseReaderTarget('/httpbin.org/get')).toEqual({
      targetUrl: 'https://httpbin.org/get',
      canonicalPath: '/httpbin.org/get',
      hash: '',
    });
    expect(parseReaderTarget('/example.com?a=1#sec')).toEqual({
      targetUrl: 'https://example.com/?a=1',
      canonicalPath: '/example.com/?a=1',
      hash: '#sec',
    });
  });

  test('preserves explicit http:// scheme and strips ?post= reader param', () => {
    expect(parseReaderTarget('/http://johnsalvatier.org/writing?post=abc123#top')).toEqual({
      targetUrl: 'http://johnsalvatier.org/writing',
      canonicalPath: '/http://johnsalvatier.org/writing',
      hash: '#top',
    });
  });

  test('rejects dangerous schemes, credentials, ports, and reserved routes', () => {
    expect(parseReaderTarget('/javascript:alert(1)')).toBeNull();
    expect(parseReaderTarget('/https://user:pass@example.com/a')).toBeNull();
    expect(parseReaderTarget('/https://example.com:8443/a')).toBeNull();
    expect(parseReaderTarget('/profile/hzoo.bsky.social')).toBeNull();
    expect(parseReaderTarget('/tools/bookmarklet')).toBeNull();
    expect(parseReaderTarget('/')).toBeNull();
  });

  test('discussionShareUrl emits canonical schemeless https URLs', () => {
    expect(discussionShareUrl('https://ciechanow.ski/mechanical-watch/', 'rkey1')).toBe(
      'https://henry.ink/ciechanow.ski/mechanical-watch/?post=rkey1',
    );
  });
});
