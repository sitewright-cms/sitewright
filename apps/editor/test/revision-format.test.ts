import { describe, it, expect } from 'vitest';
import { authorLabel } from '../src/views/revision-format';

describe('who made a version', () => {
  it('a go-live or take-down the scheduler carried out reads "Schedule", not a member', () => {
    expect(authorLabel({ actor: 'user', author: { isYou: false, email: null, scheduled: true } })).toBe('Schedule');
    expect(authorLabel({ actor: 'user', author: { isYou: true, email: 'a@x.test' } })).toBe('You');
    expect(authorLabel({ actor: 'user', author: { isYou: false, email: 'a@x.test' } })).toBe('a@x.test');
    expect(authorLabel({ actor: 'agent', author: { isYou: false, email: null } })).toBe('Agent');
  });
});
