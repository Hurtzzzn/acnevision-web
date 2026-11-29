import { describe, expect, it } from 'vitest';
import { COPY } from '@acnevision/shared';
import { cameraErrorKind, cameraErrorMessage, CAMERA_ERROR_TEXT, type CameraErrorKind } from './cameraError';

const err = (name: string) => Object.assign(new Error('x'), { name });
const BUSY = 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu, lalu tekan Coba lagi, atau unggah foto.';

describe('cameraErrorKind (BUG-002)', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['NotReadableError', 'busy'],
    ['TrackStartError', 'busy'],
    ['NotFoundError', 'notFound'],
    ['DevicesNotFoundError', 'notFound'],
    ['OverconstrainedError', 'other'],
    ['AbortError', 'other'],
    ['SecurityError', 'other'],
    ['TypeError', 'other'],
  ] as [string, CameraErrorKind][])('maps %s to %s', (name, kind) => {
    expect(cameraErrorKind(err(name))).toBe(kind);
  });

  it('reads the name off a DOMException and off a plain object, not only off Error', () => {
    expect(cameraErrorKind(new DOMException('Could not start video source', 'NotReadableError'))).toBe('busy');
    expect(cameraErrorKind({ name: 'NotAllowedError' })).toBe('denied');
  });

  it('does not guess from odd input: strings (react-webcam sends one when getUserMedia is missing), null, undefined, numbers', () => {
    for (const odd of ['mediaDevices API or getUserMedia method is not supported in this browser.', 'NotAllowedError', null, undefined, 42, {}, { name: 7 }]) {
      expect(cameraErrorKind(odd)).toBe('other');
    }
  });

  it('does not take inherited object keys for a camera error', () => {
    expect(cameraErrorKind({ name: 'constructor' })).toBe('other');
    expect(cameraErrorKind({ name: 'toString' })).toBe('other');
  });
});

describe('cameraErrorMessage', () => {
  it('asks for permission (the lock icon) only when permission was refused', () => {
    expect(cameraErrorMessage(err('NotAllowedError'))).toBe(COPY.scan.cameraDenied);
    expect(COPY.scan.cameraDenied).toContain('ikon gembok');
    for (const kind of ['busy', 'notFound', 'other'] as const) {
      expect(CAMERA_ERROR_TEXT[kind]).not.toMatch(/gembok|izin/i);
    }
  });

  it('says the camera is in use by another app, exactly as the product worded it, for NotReadableError and TrackStartError', () => {
    expect(cameraErrorMessage(err('NotReadableError'))).toBe(BUSY);
    expect(cameraErrorMessage(err('TrackStartError'))).toBe(BUSY);
  });

  it('says there is no camera when none is found, and a plain "cannot open" for anything else', () => {
    expect(cameraErrorMessage(err('NotFoundError'))).toBe(COPY.scan.cameraNotFound);
    expect(cameraErrorMessage(err('NotFoundError'))).toMatch(/tidak ditemukan/);
    expect(cameraErrorMessage('boom')).toBe(COPY.scan.cameraFailed);
  });

  it('gives every message a way out: try again and/or upload a photo; the three non-permission ones name both', () => {
    for (const kind of ['busy', 'notFound', 'other'] as const) {
      expect(CAMERA_ERROR_TEXT[kind]).toMatch(/Coba lagi/);
      expect(CAMERA_ERROR_TEXT[kind]).toMatch(/unggah foto/);
    }
    expect(CAMERA_ERROR_TEXT.denied).toMatch(/Coba lagi/);
  });
});
