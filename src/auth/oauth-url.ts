export interface ConsentUrlOptions {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
  /** PKCE S256 challenge (device flow). */
  codeChallenge?: string;
}

/** Google OAuth consent URL. `access_type=offline` + `prompt=consent`
 *  guarantee that a refresh_token is issued. */
export function buildConsentUrl(opts: ConsentUrlOptions): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: opts.scope,
    state: opts.state,
    access_type: 'offline',
    prompt: 'consent',
  });
  if (opts.codeChallenge) {
    params.set('code_challenge', opts.codeChallenge);
    params.set('code_challenge_method', 'S256');
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}
