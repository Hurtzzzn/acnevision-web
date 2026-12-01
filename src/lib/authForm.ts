import { COPY } from '@acnevision/shared';

export const PASSWORD_MIN_LENGTH = 8; // FR-AUTH-01

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Each validator returns an error message, or null when the value is fine. */
export function validateName(value: string): string | null {
  return value.trim() ? null : COPY.auth.errors.nameRequired;
}

export function validateEmail(value: string): string | null {
  const v = value.trim();
  if (!v) return COPY.auth.errors.emailRequired;
  return EMAIL_RE.test(v) ? null : COPY.auth.errors.emailInvalid;
}

export interface PasswordRulesStatus {
  minLength: boolean;
  uppercase: boolean;
  number: boolean;
  special: boolean;
}

/** Evaluates each complexity requirement for a new password. */
export function getPasswordRulesStatus(value: string): PasswordRulesStatus {
  return {
    minLength: value.length >= PASSWORD_MIN_LENGTH,
    uppercase: /[A-Z]/.test(value),
    number: /[0-9]/.test(value),
    special: /[^A-Za-z0-9\s]/.test(value),
  };
}

/** Login only checks presence: the complexity rule applies to new passwords, not to existing accounts. */
export function validateLoginPassword(value: string): string | null {
  return value ? null : COPY.auth.errors.passwordRequired;
}

export function validateNewPassword(value: string): string | null {
  if (!value) return COPY.auth.errors.passwordRequired;
  const rules = getPasswordRulesStatus(value);
  if (!rules.minLength) return COPY.auth.errors.passwordShort;
  if (!rules.uppercase) return COPY.auth.errors.passwordUppercase;
  if (!rules.number) return COPY.auth.errors.passwordNumber;
  if (!rules.special) return COPY.auth.errors.passwordSpecial;
  return null;
}
