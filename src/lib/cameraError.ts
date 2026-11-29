import { COPY } from '@acnevision/shared';

/**
 * Why the camera could not start, from the error `getUserMedia` rejected with (react-webcam passes it to `onUserMediaError`):
 * - `denied`: the user or the browser refused access (NotAllowedError, or PermissionDeniedError in old browsers).
 * - `busy`: the camera exists and may be allowed, but could not be opened, usually because another app is using it
 *   (NotReadableError, or TrackStartError in old browsers).
 * - `notFound`: no camera (NotFoundError, or DevicesNotFoundError in old browsers).
 * - `other`: anything else (unsupported browser, constraints, security policy, a plain string). Said without blaming permission.
 */
export type CameraErrorKind = 'denied' | 'busy' | 'notFound' | 'other';

const KIND_BY_NAME: Record<string, CameraErrorKind> = {
  NotAllowedError: 'denied',
  PermissionDeniedError: 'denied',
  NotReadableError: 'busy',
  TrackStartError: 'busy',
  NotFoundError: 'notFound',
  DevicesNotFoundError: 'notFound',
};

export function cameraErrorKind(error: unknown): CameraErrorKind {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
  // Own keys only: a name like "constructor" must not be mistaken for a kind.
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(KIND_BY_NAME, name) ? KIND_BY_NAME[name] : 'other';
}

/** The words for each kind. Only `denied` asks for permission, so it is the only one that mentions the lock icon. */
export const CAMERA_ERROR_TEXT: Record<CameraErrorKind, string> = {
  denied: COPY.scan.cameraDenied,
  busy: COPY.scan.cameraBusy,
  notFound: COPY.scan.cameraNotFound,
  other: COPY.scan.cameraFailed,
};

export const cameraErrorMessage = (error: unknown): string => CAMERA_ERROR_TEXT[cameraErrorKind(error)];
