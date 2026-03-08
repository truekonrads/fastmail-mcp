import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHttpServer, type HttpServerHandle } from './http-server.js';
import { installFetchMock } from './test-support/fastmail-fetch-mock.js';
import { createTempDb, type TempDb } from './test-support/tmp-db.js';
import { CookieJar } from './test-support/cookie-jar.js';
import { generatePkce } from './test-support/oauth-helpers.js';
import {
  TEST_MASTER_SECRET,
  TEST_OAUTH_JWT_SECRET,
  TEST_USER,
  TEST_FASTMAIL_TOKEN,
  TEST_OAUTH_CLIENT,
} from './test-support/fixtures.js';

describe('Web & OAuth E2E', { concurrency: false }, () => {
  let server: HttpServerHandle;
  let baseUrl: string;
  let tempDb: TempDb;
  let fetchMock: ReturnType<typeof installFetchMock>;

  before(async () => {
    fetchMock = installFetchMock();
    tempDb = createTempDb();
    server = await startHttpServer({
      port: 0,
      host: '127.0.0.1',
      masterSecret: TEST_MASTER_SECRET,
      oauthJwtSecret: TEST_OAUTH_JWT_SECRET,
      dbPath: tempDb.dbPath,
      installSignalHandlers: false,
      oauthClients: [{
        clientId: TEST_OAUTH_CLIENT.clientId,
        clientSecret: TEST_OAUTH_CLIENT.clientSecret,
        redirectUris: [TEST_OAUTH_CLIENT.redirectUri],
      }],
    });
    baseUrl = server.baseUrl;
  });

  after(async () => {
    await server.close();
    tempDb.cleanup();
    fetchMock.restore();
  });

  // ---------- Guest ----------

  it('GET / as guest returns auth page', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('Sign In'));
  });

  // ---------- Signup ----------

  it('POST /signup creates account and sets cookie', async () => {
    const jar = new CookieJar();
    const res = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `username=signuptest&password=password123`,
    }));
    jar.capture(res);
    assert.equal(res.status, 302);
    assert.ok(jar.header().includes('fmcp_session'));
  });

  it('POST /signup rejects short username', async () => {
    const res = await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=ab&password=password123',
      redirect: 'manual',
    });
    const body = await res.text();
    assert.ok(body.includes('3-64 characters'));
  });

  it('POST /signup rejects short password', async () => {
    const res = await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=shortpw&password=short',
      redirect: 'manual',
    });
    const body = await res.text();
    assert.ok(body.includes('at least 8'));
  });

  it('POST /signup rejects duplicate username', async () => {
    // First signup
    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=dupuser&password=password123',
      redirect: 'manual',
    });
    // Second signup with same username
    const res = await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=dupuser&password=password456',
      redirect: 'manual',
    });
    const body = await res.text();
    assert.ok(body.includes('already taken'));
  });

  // ---------- Login / Logout ----------

  it('POST /login succeeds with correct credentials', async () => {
    // Create user first
    await fetch(`${baseUrl}/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `username=loginuser&password=password123`,
      redirect: 'manual',
    });

    const jar = new CookieJar();
    const res = await fetch(`${baseUrl}/login`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `username=loginuser&password=password123`,
    }));
    jar.capture(res);
    assert.equal(res.status, 302);
    assert.ok(jar.header().includes('fmcp_session'));
  });

  it('POST /login fails with wrong password', async () => {
    const res = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=loginuser&password=wrongpassword',
      redirect: 'manual',
    });
    const body = await res.text();
    assert.ok(body.includes('Invalid username or password'));
  });

  it('POST /logout clears session cookie', async () => {
    const jar = new CookieJar();
    // Login first
    const loginRes = await fetch(`${baseUrl}/login`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=loginuser&password=password123',
    }));
    jar.capture(loginRes);

    const logoutRes = await fetch(`${baseUrl}/logout`, jar.fetchOpts({
      method: 'POST',
    }));
    jar.capture(logoutRes);
    assert.equal(logoutRes.status, 302);
    // Cookie should be cleared
    assert.ok(!jar.header().includes('fmcp_session'));
  });

  // ---------- API Key Deposit ----------

  it('POST /api-key without session redirects to /', async () => {
    const res = await fetch(`${baseUrl}/api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
      redirect: 'manual',
    });
    assert.equal(res.status, 302);
    assert.ok(res.headers.get('location')?.endsWith('/'));
  });

  it('POST /api-key with valid token stores key', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=apikeyuser&password=password123',
    }));
    jar.capture(signupRes);

    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);
    assert.equal(depositRes.status, 302);
    const loc = depositRes.headers.get('location') || '';
    assert.ok(loc.includes('msg='));

    // Dashboard should show key is configured
    const dashRes = await fetch(`${baseUrl}/`, jar.fetchOpts());
    const dashBody = await dashRes.text();
    assert.ok(dashBody.includes('configured'));
  });

  it('POST /api-key/delete removes key', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=delkeyuser&password=password123',
    }));
    jar.capture(signupRes);

    // Deposit
    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);

    // Delete
    const deleteRes = await fetch(`${baseUrl}/api-key/delete`, jar.fetchOpts({
      method: 'POST',
    }));
    jar.capture(deleteRes);
    assert.equal(deleteRes.status, 302);
    const loc = deleteRes.headers.get('location') || '';
    assert.ok(loc.includes('deleted'));
  });

  // ---------- OAuth Discovery ----------

  it('GET /.well-known/oauth-authorization-server returns metadata', async () => {
    const res = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    assert.equal(res.status, 200);
    const body = await res.json() as any;
    assert.ok(body.authorization_endpoint);
    assert.ok(body.token_endpoint);
    assert.deepEqual(body.code_challenge_methods_supported, ['S256']);
  });

  // ---------- OAuth Authorize ----------

  it('GET /authorize without PKCE is rejected', async () => {
    const res = await fetch(`${baseUrl}/authorize?client_id=x&response_type=code&redirect_uri=https://example.test/cb`, {
      redirect: 'manual',
    });
    const body = await res.json() as any;
    assert.ok(body.error_description?.includes('PKCE'));
  });

  it('GET /authorize with unsupported scope is rejected', async () => {
    const { challenge } = generatePkce();
    const res = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=bad_scope&code_challenge=${challenge}&code_challenge_method=S256`,
      { redirect: 'manual' },
    );
    const body = await res.json() as any;
    assert.equal(body.error, 'invalid_scope');
  });

  it('GET /authorize unauthenticated user sees auth page', async () => {
    const { challenge } = generatePkce();
    const res = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256`,
      { redirect: 'manual' },
    );
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('Sign In'));
  });

  it('GET /authorize logged-in user without API key sees deposit page', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=nokey_oauth&password=password123',
    }));
    jar.capture(signupRes);

    const { challenge } = generatePkce();
    const res = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256`,
      jar.fetchOpts({ redirect: 'manual' }),
    );
    assert.equal(res.status, 200);
    const body = await res.text();
    assert.ok(body.includes('One more step'));
  });

  it('GET /authorize logged-in user with API key gets redirect with code', async () => {
    const jar = new CookieJar();
    // Signup + deposit
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=oauthfull&password=password123',
    }));
    jar.capture(signupRes);
    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);

    const { challenge } = generatePkce();
    const authRes = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256&state=mystate`,
      jar.fetchOpts({ redirect: 'manual' }),
    );
    assert.equal(authRes.status, 302);
    const loc = authRes.headers.get('location') || '';
    assert.ok(loc.includes('code='));
    assert.ok(loc.includes('state=mystate'));
  });

  // ---------- OAuth Token ----------

  it('POST /token full happy path', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=tokenuser&password=password123',
    }));
    jar.capture(signupRes);
    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);

    const { verifier, challenge } = generatePkce();
    const authRes = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256`,
      jar.fetchOpts({ redirect: 'manual' }),
    );
    const loc = authRes.headers.get('location') || '';
    const code = new URL(loc).searchParams.get('code')!;

    const tokenRes = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(`${TEST_OAUTH_CLIENT.clientId}:${TEST_OAUTH_CLIENT.clientSecret}`).toString('base64'),
      },
      body: `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&code_verifier=${verifier}`,
    });
    assert.equal(tokenRes.status, 200);
    const tokenData = await tokenRes.json() as any;
    assert.ok(tokenData.access_token);
    assert.equal(tokenData.token_type, 'Bearer');
    assert.equal(tokenData.scope, 'mcp:tools');
  });

  it('POST /token rejects wrong code_verifier', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=badverifier&password=password123',
    }));
    jar.capture(signupRes);
    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);

    const { challenge } = generatePkce();
    const authRes = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256`,
      jar.fetchOpts({ redirect: 'manual' }),
    );
    const loc = authRes.headers.get('location') || '';
    const code = new URL(loc).searchParams.get('code')!;

    const tokenRes = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(`${TEST_OAUTH_CLIENT.clientId}:${TEST_OAUTH_CLIENT.clientSecret}`).toString('base64'),
      },
      body: `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&code_verifier=wrong-verifier`,
    });
    assert.equal(tokenRes.status, 400);
    const body = await tokenRes.json() as any;
    assert.equal(body.error, 'invalid_grant');
  });

  it('POST /token rejects reused authorization code', async () => {
    const jar = new CookieJar();
    const signupRes = await fetch(`${baseUrl}/signup`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=reusecode&password=password123',
    }));
    jar.capture(signupRes);
    const depositRes = await fetch(`${baseUrl}/api-key`, jar.fetchOpts({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `api_token=${TEST_FASTMAIL_TOKEN}`,
    }));
    jar.capture(depositRes);

    const { verifier, challenge } = generatePkce();
    const authRes = await fetch(
      `${baseUrl}/authorize?client_id=${TEST_OAUTH_CLIENT.clientId}&response_type=code&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&scope=mcp:tools&code_challenge=${challenge}&code_challenge_method=S256`,
      jar.fetchOpts({ redirect: 'manual' }),
    );
    const loc = authRes.headers.get('location') || '';
    const code = new URL(loc).searchParams.get('code')!;

    const tokenOpts = {
      method: 'POST' as const,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(`${TEST_OAUTH_CLIENT.clientId}:${TEST_OAUTH_CLIENT.clientSecret}`).toString('base64'),
      },
      body: `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(TEST_OAUTH_CLIENT.redirectUri)}&code_verifier=${verifier}`,
    };

    // First use succeeds
    const first = await fetch(`${baseUrl}/token`, tokenOpts);
    assert.equal(first.status, 200);

    // Second use fails
    const second = await fetch(`${baseUrl}/token`, tokenOpts);
    assert.equal(second.status, 400);
    const body = await second.json() as any;
    assert.equal(body.error, 'invalid_grant');
  });
});
