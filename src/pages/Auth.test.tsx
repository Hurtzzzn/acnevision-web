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

import { NewPasswordScreen } from './Auth';

const nc = COPY.auth.newPassword;
const render = (status: 'checking' | 'ready' | 'invalid') =>
  renderToStaticMarkup(
    <StaticRouter location="/">
      <NewPasswordScreen status={status} submitPassword={async () => {}} />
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

describe('/reset-password, invalid or expired link', () => {
  const html = render('invalid');
  it('explains the problem and offers to resend the link', () => {
    expect(html).toContain(nc.invalidTitle);
    expect(html).toContain(nc.invalid);
    expect(html).toContain(nc.resend);
    expect(html).toContain('href="/forgot-password"');
  });
  it('shows no form', () => {
    expect(html).not.toContain('<form');
    expect(html).not.toContain('id="new-password"');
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
