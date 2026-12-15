import { describe, it, expect } from 'vitest';
import { REDIRECT_STATUSES, isTemporaryRedirect, redirectLabel, redirectShortLabel } from '../src/views/settings/redirect-meaning';

describe('redirect meanings', () => {
  it('names every status the schema allows', () => {
    expect(REDIRECT_STATUSES.map(redirectLabel)).toEqual([
      '301 · Permanent',
      '302 · Temporary',
      '307 · Temporary, keeps form data',
      '308 · Permanent, keeps form data',
    ]);
    expect(REDIRECT_STATUSES.map(redirectShortLabel)).toEqual(['301 · Permanent', '302 · Temporary', '307 · Temporary', '308 · Permanent']);
    expect(REDIRECT_STATUSES.filter(isTemporaryRedirect)).toEqual([302, 307]);
  });

  it('claims nothing about a status it does not know', () => {
    expect(redirectLabel(303)).toBe('303');
    expect(redirectShortLabel(303)).toBe('303');
    expect(isTemporaryRedirect(303)).toBe(false);
  });
});
