import { createHash, randomBytes } from 'node:crypto';
import { CookieJar } from './cookie-jar.js';
import { TEST_USER, TEST_FASTMAIL_TOKEN, TEST_OAUTH_CLIENT } from './fixtures.js';

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256')
    .update(verifier)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { verifier, challenge };
}

/**
 * Full signup → deposit → authorize → token flow.
 * Returns the bearer access_token and the cookie jar.
 */
export async function getAccessToken(
  baseUrl: string,
  user = TEST_USER,
  apiToken = TEST_FASTMAIL_TOKEN,
  oauthClient = TEST_OAUTH_CLIENT,
): Promise<{ accessToken: string; jar: CookieJar }> {
  const jar = new CookieJar();

  // 1. Sign up
  const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `username=${encodeURIComponent(user.username)}&password=${encodeURIComponent(user.password)}`,
  }));
  jar.capture(signupRes);

  // 2. Deposit API key
  const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `api_token=${encodeURIComponent(apiToken)}`,
  }));
  jar.capture(depositRes);

  // 3. Authorize (OAuth)
  const { verifier, challenge } = generatePkce();
  const authUrl = `${baseUrl}/authorize?client_id=${oauthClient.clientId}&response_type=code&redirect_uri=${encodeURIComponent(oauthClient.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256&state=test-state`;
  const authRes = await fetch(authUrl, jar.fetchOpts({ redirect: 'manual' }));
  jar.capture(authRes);

  const location = authRes.headers.get('location') || '';
  const authCodeUrl = new URL(location);
  const code = authCodeUrl.searchParams.get('code')!;

  // 4. Exchange code for token
  const tokenRes = await fetch(`${baseUrl}/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': 'Basic ' + Buffer.from(`${oauthClient.clientId}:${oauthClient.clientSecret}`).toString('base64'),
    },
    body: `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(oauthClient.redirectUri)}&code_verifier=${verifier}`,
  });

  const tokenData = await tokenRes.json() as any;
  return { accessToken: tokenData.access_token, jar };
}
