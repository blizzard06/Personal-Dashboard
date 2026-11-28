import { describe, expect, it } from 'vitest';
import { alertEventId, base32hexDecode, base32hexEncode, isValidGoogleEventId, parseAlertEventId } from '../ids';

describe('base32hexEncode', () => {
  it('matches the RFC 4648 base32hex test vectors (lower-case, no padding)', () => {
    expect(base32hexEncode('')).toBe('');
    expect(base32hexEncode('f')).toBe('co');
    expect(base32hexEncode('fo')).toBe('cpng');
    expect(base32hexEncode('foo')).toBe('cpnmu');
    expect(base32hexEncode('foob')).toBe('cpnmuog');
    expect(base32hexEncode('fooba')).toBe('cpnmuoj1');
    expect(base32hexEncode('foobar')).toBe('cpnmuoj1e8');
  });

  it('round-trips through base32hexDecode, including non-ASCII', () => {
    for (const s of ['task-1:A:v1', 'Ünïcødé ✓', '7f1c2a9e-2b1d-4c1e-9f00-1234567890ab:B:v12']) {
      expect(base32hexDecode(base32hexEncode(s))).toBe(s);
    }
    expect(base32hexDecode('xyz')).toBeNull();
  });
});

describe('alertEventId', () => {
  it('is deterministic and only uses Google-allowed characters (a-v, 0-9), 5–1024 long', () => {
    const ids = [
      alertEventId('7f1c2a9e-2b1d-4c1e-9f00-1234567890ab', 'A', 1),
      alertEventId('7f1c2a9e-2b1d-4c1e-9f00-1234567890ab', 'B', 1),
      alertEventId('x', 'A', 1),
      alertEventId('a'.repeat(500), 'B', 999),
    ];
    for (const id of ids) {
      expect(id).toMatch(/^[a-v0-9]+$/);
      expect(id.length).toBeGreaterThanOrEqual(5);
      expect(id.length).toBeLessThanOrEqual(1024);
      expect(isValidGoogleEventId(id)).toBe(true);
    }
    expect(alertEventId('t1', 'A', 1)).toBe(alertEventId('t1', 'A', 1));
    expect(alertEventId('t1', 'A', 1)).not.toBe(alertEventId('t1', 'B', 1));
    expect(alertEventId('t1', 'A', 1)).not.toBe(alertEventId('t1', 'A', 2));
    expect(alertEventId('t1', 'A', 1)).toBe(base32hexEncode('t1:A:v1'));
  });

  it('parses back into task id, role and version', () => {
    expect(parseAlertEventId(alertEventId('task:with:colons', 'B', 7))).toEqual({ taskId: 'task:with:colons', role: 'B', version: 7 });
    expect(parseAlertEventId('abcdefgh')).toBeNull();
    expect(parseAlertEventId('not valid!')).toBeNull();
  });
});

describe('isValidGoogleEventId', () => {
  it('rejects ids Google would refuse', () => {
    expect(isValidGoogleEventId('abcd')).toBe(false); // too short
    expect(isValidGoogleEventId('abcdw')).toBe(false); // w is outside base32hex
    expect(isValidGoogleEventId('ABCDE')).toBe(false); // upper-case
    expect(isValidGoogleEventId('a'.repeat(1025))).toBe(false);
    expect(isValidGoogleEventId('a'.repeat(1024))).toBe(true);
  });
});
