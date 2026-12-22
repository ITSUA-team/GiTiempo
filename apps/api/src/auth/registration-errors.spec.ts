import { describe, expect, it } from 'vitest';
import {
  getRegistrationValidationCode,
  REGISTRATION_ERROR_MESSAGES,
} from './registration-errors';

describe('REGISTRATION_ERROR_MESSAGES', () => {
  it('no longer exposes a duplicate_email response message', () => {
    expect(REGISTRATION_ERROR_MESSAGES).not.toHaveProperty('duplicate_email');
  });
});

describe('getRegistrationValidationCode', () => {
  it('maps password-only validation issues to weak_password', () => {
    expect(
      getRegistrationValidationCode([
        { path: ['password'] },
        { path: ['password'] },
      ]),
    ).toBe('weak_password');
  });

  it('maps workspaceName-only validation issues to invalid_workspace_name', () => {
    expect(getRegistrationValidationCode([{ path: ['workspaceName'] }])).toBe(
      'invalid_workspace_name',
    );
  });

  it('returns null for mixed-field validation issues', () => {
    expect(
      getRegistrationValidationCode([
        { path: ['password'] },
        { path: ['workspaceName'] },
      ]),
    ).toBeNull();
  });
});
