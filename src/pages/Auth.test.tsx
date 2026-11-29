import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { COPY } from '@acnevision/shared';
import { validateConfirmPassword } from '../lib/authForm';

vi.mock('../lib/runtime', () => ({
  USE_MOCK: false,
  recoverySignals: null,
  mock: null,
  supabase: null,
  api: {},
}));

import { NewPasswordScreen, Register } from './Auth';

const nc = COPY.auth.newPassword;
const render = (status: 'checking' | 'ready' | 'invalid', invalidReason?: 'expired' | 'unknown') =>
  renderToStaticMarkup(
    <StaticRouter location="/">
      <NewPasswordScreen status={status} invalidReason={invalidReason} submitPassword={async () => {}} />
    </StaticRouter>,
  );

describe('/reset-password, valid recovery link', () => {
  const html = render('ready');
  it('shows the new password form with a confirmation field', () => {
    expect(html).toContain(nc.title);
    expect(html).toContain('<form');
    expect(html).toContain('id="new-password"');
    expect(html).toContain('id="confirm-password"');
    expect(html).toContain(nc.submit);
    expect(html).toContain(COPY.auth.fields.passwordRule); // same rule as the register page
  });
  it('shows no invalid-link message', () => {
    expect(html).not.toContain(nc.invalidTitle);
    expect(html).not.toContain(nc.resend);
  });
});

describe('/reset-password, expired or used link (otp_expired)', () => {
  const html = render('invalid', 'expired');
  it('says the link expired or was already used, and offers to resend it', () => {
    expect(html).toContain('Tautan sudah kedaluwarsa atau sudah dipakai. Kirim ulang tautan.');
    expect(html).toContain(nc.resend);
    expect(html).toContain('href="/forgot-password"');
    expect(html).not.toContain(nc.invalid);
  });
  it('shows no form', () => {
    expect(html).not.toContain('<form');
    expect(html).not.toContain('id="new-password"');
  });
});

describe('/reset-password, a link whose session could not be picked up', () => {
  const html = render('invalid', 'unknown');
  it('gives the generic message with the same-browser advice, not the expired one', () => {
    expect(html).toContain(nc.invalidTitle);
    expect(html).toContain('browser yang sama');
    expect(html).not.toContain(nc.expired);
    expect(html).toContain('href="/forgot-password"');
  });
  it('is the default reason', () => {
    expect(render('invalid')).toContain('browser yang sama');
  });
  it('shows no form', () => {
    expect(html).not.toContain('<form');
  });
});

describe('/reset-password, while the link is being checked', () => {
  it('shows neither the form nor the invalid message', () => {
    const html = render('checking');
    expect(html).toContain(nc.checking);
    expect(html).not.toContain('<form');
    expect(html).not.toContain(nc.invalidTitle);
  });
});

describe('validateConfirmPassword', () => {
  it('requires the confirmation', () => {
    expect(validateConfirmPassword('rahasia123', '')).toBe(COPY.auth.errors.confirmRequired);
  });
  it('requires it to match', () => {
    expect(validateConfirmPassword('rahasia123', 'rahasia124')).toBe(COPY.auth.errors.confirmMismatch);
  });
  it('accepts a match', () => {
    expect(validateConfirmPassword('rahasia123', 'rahasia123')).toBeNull();
  });
});

describe('Register name field', () => {
  it('stops typing at 50 characters', () => {
    const html = renderToStaticMarkup(<StaticRouter location="/register"><Register /></StaticRouter>);
    expect(html).toMatch(/id="name"[^>]*maxLength="50"|maxLength="50"[^>]*id="name"/);
  });
});
