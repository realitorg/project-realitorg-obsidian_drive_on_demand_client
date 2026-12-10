export interface ConsentUrlOptions {
  clientId: string;
  redirectUri: string;
  scope: string;
  state: string;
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
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}
