import { describe, expect, it } from 'vitest';
import { COPY } from '@acnevision/shared';
import { NAME_MAX_LENGTH, validateName } from './authForm';

describe('validateName', () => {
  it('limits a name to 50 characters', () => {
    expect(NAME_MAX_LENGTH).toBe(50);
  });
  it('accepts a normal name and one exactly at the limit', () => {
    expect(validateName('Sari Wulandari')).toBeNull();
    expect(validateName('a'.repeat(NAME_MAX_LENGTH))).toBeNull();
  });
  it('refuses a name one character over the limit', () => {
    expect(validateName('a'.repeat(NAME_MAX_LENGTH + 1))).toBe(COPY.auth.errors.nameTooLong);
    expect(validateName('x'.repeat(100))).toBe(COPY.auth.errors.nameTooLong);
  });
  it('does not count spaces around the name', () => {
    expect(validateName(`  ${'a'.repeat(NAME_MAX_LENGTH)}  `)).toBeNull();
  });
  it('still refuses an empty or blank name', () => {
    expect(validateName('')).toBe(COPY.auth.errors.nameRequired);
    expect(validateName('   ')).toBe(COPY.auth.errors.nameRequired);
  });
});
