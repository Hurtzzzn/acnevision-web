import { COPY } from '@acnevision/shared';

export const PASSWORD_MIN_LENGTH = 8; // FR-AUTH-01
/** Longest full name the forms accept. The API's own limit is not known to the frontend (see the report). */
export const NAME_MAX_LENGTH = 50;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Each validator returns an error message, or null when the value is fine. */
export function validateName(value: string): string | null {
  const v = value.trim();
  if (!v) return COPY.auth.errors.nameRequired;
  return v.length > NAME_MAX_LENGTH ? COPY.auth.errors.nameTooLong : null;
}

export function validateEmail(value: string): string | null {
  const v = value.trim();
  if (!v) return COPY.auth.errors.emailRequired;
  return EMAIL_RE.test(v) ? null : COPY.auth.errors.emailInvalid;
}

/** Login only checks presence: the length rule applies to new passwords, not to existing accounts. */
export function validateLoginPassword(value: string): string | null {
  return value ? null : COPY.auth.errors.passwordRequired;
}

export function validateNewPassword(value: string): string | null {
  if (!value) return COPY.auth.errors.passwordRequired;
  return value.length >= PASSWORD_MIN_LENGTH ? null : COPY.auth.errors.passwordShort;
}

/** The confirmation field of a new password: it must be filled and match the password. */
export function validateConfirmPassword(password: string, confirm: string): string | null {
  if (!confirm) return COPY.auth.errors.confirmRequired;
  return confirm === password ? null : COPY.auth.errors.confirmMismatch;
}
