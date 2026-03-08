import { JMAP_SESSION } from './fixtures.js';

type FetchFn = typeof globalThis.fetch;

/**
 * Installs a global fetch mock that intercepts Fastmail/JMAP URLs and
 * delegates localhost requests to the real fetch.
 *
 * Returns an object with:
 *  - `restore()` to undo the mock
 *  - `setJmapHandler(fn)` to customize JMAP API responses per-test
 */
export function installFetchMock() {
  const originalFetch = globalThis.fetch;

  // Default JMAP API handler — returns empty methodResponses
  let jmapHandler: (body: any) => any = () => ({
    methodResponses: [],
    sessionState: 'state-0',
  });

  const mockFetch: FetchFn = async (input, init?) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;

    // Fastmail session endpoint — used by web-routes validateFastmailToken and JmapClient.getSession
    if (url.includes('/jmap/session')) {
      return new Response(JSON.stringify({
        apiUrl: JMAP_SESSION.apiUrl,
        primaryAccounts: { 'urn:ietf:params:jmap:mail': JMAP_SESSION.accountId },
        accounts: { [JMAP_SESSION.accountId]: {} },
        capabilities: JMAP_SESSION.capabilities,
        downloadUrl: JMAP_SESSION.downloadUrl,
        uploadUrl: JMAP_SESSION.uploadUrl,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // JMAP API endpoint
    if (url.includes('/jmap/api') || url === JMAP_SESSION.apiUrl) {
      const requestBody = init?.body ? JSON.parse(String(init.body)) : {};
      const responseBody = jmapHandler(requestBody);
      return new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Download URL
    if (url.includes('download.test')) {
      return new Response(Buffer.from('fake-file-content'), {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    }

    // Delegate everything else (localhost test requests) to real fetch
    return originalFetch(input, init);
  };

  globalThis.fetch = mockFetch;

  return {
    restore() {
      globalThis.fetch = originalFetch;
    },
    setJmapHandler(fn: (body: any) => any) {
      jmapHandler = fn;
    },
  };
}
