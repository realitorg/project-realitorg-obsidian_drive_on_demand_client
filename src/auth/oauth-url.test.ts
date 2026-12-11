import { describe, it, expect } from 'vitest';
import { buildConsentUrl } from './oauth-url';

describe('buildConsentUrl', () => {
  const url = buildConsentUrl({
    clientId: 'cid.apps.googleusercontent.com',
    redirectUri: 'http://127.0.0.1:47823',
    scope: 'https://www.googleapis.com/auth/drive',
    state: 'abc123',
  });
  const parsed = new URL(url);

  it('targets the Google consent endpoint', () => {
    expect(parsed.origin + parsed.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  });

  it('includes the parameters required for a refresh token', () => {
    expect(parsed.searchParams.get('client_id')).toBe('cid.apps.googleusercontent.com');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('access_type')).toBe('offline');
    expect(parsed.searchParams.get('prompt')).toBe('consent');
    expect(parsed.searchParams.get('state')).toBe('abc123');
    expect(parsed.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive');
    expect(parsed.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:47823');
  });

  it('adds the PKCE challenge only when given', () => {
    expect(parsed.searchParams.get('code_challenge')).toBeNull();
    const pkce = new URL(buildConsentUrl({ clientId: 'c', redirectUri: 'http://127.0.0.1:47823', scope: 's', state: 'x', codeChallenge: 'CH' }));
    expect(pkce.searchParams.get('code_challenge')).toBe('CH');
    expect(pkce.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('language → hl, absent otherwise', () => {
    const base = { clientId: 'C', redirectUri: 'http://127.0.0.1:47823', scope: 'S', state: 'X' };
    expect(new URL(buildConsentUrl({ ...base, language: 'en' })).searchParams.get('hl')).toBe('en');
    expect(new URL(buildConsentUrl(base)).searchParams.has('hl')).toBe(false);
  });
});
