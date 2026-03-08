import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHttpServer, type HttpServerHandle } from './http-server.js';
import { installFetchMock } from './test-support/fastmail-fetch-mock.js';
import { createTempDb, type TempDb } from './test-support/tmp-db.js';
import { getAccessToken } from './test-support/oauth-helpers.js';
import {
  TEST_MASTER_SECRET,
  TEST_OAUTH_JWT_SECRET,
  TEST_OAUTH_CLIENT,
  MAILBOXES,
  IDENTITIES,
  SAMPLE_EMAIL,
  SAMPLE_CONTACT,
  SAMPLE_CALENDAR,
  SAMPLE_EVENT,
} from './test-support/fixtures.js';

let jsonRpcId = 1;
function rpc(method: string, params: any = {}) {
  return { jsonrpc: '2.0', method, params, id: jsonRpcId++ };
}

const MCP_HEADERS = {
  'Content-Type': 'application/json',
  'Accept': 'application/json, text/event-stream',
};

/** Parse an SSE or JSON response from the MCP transport */
async function parseMcpResponse(res: Response): Promise<any> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream')) {
    const text = await res.text();
    // Extract JSON from SSE "data:" lines
    const dataLines = text.split('\n')
      .filter(line => line.startsWith('data: '))
      .map(line => line.slice(6));
    // The last data line with an id should be the JSON-RPC response
    for (const line of dataLines.reverse()) {
      try {
        return JSON.parse(line);
      } catch { /* skip non-JSON data lines */ }
    }
    throw new Error(`No JSON-RPC response found in SSE:\n${text}`);
  }
  return res.json();
}

describe('MCP E2E', { concurrency: false }, () => {
  let server: HttpServerHandle;
  let baseUrl: string;
  let tempDb: TempDb;
  let fetchMock: ReturnType<typeof installFetchMock>;

  before(async () => {
    fetchMock = installFetchMock();
    // Set up JMAP handler to return realistic data for tool calls
    fetchMock.setJmapHandler((body) => {
      const methodCalls = body.methodCalls || [];
      const responses: any[] = [];

      for (const [method, args, tag] of methodCalls) {
        switch (method) {
          case 'Mailbox/get':
            responses.push(['Mailbox/get', { list: MAILBOXES }, tag]);
            break;
          case 'Email/query':
            responses.push(['Email/query', { ids: [SAMPLE_EMAIL.id] }, tag]);
            break;
          case 'Email/get':
            responses.push(['Email/get', { list: [SAMPLE_EMAIL] }, tag]);
            break;
          case 'Email/set':
            if (args.create?.draft) {
              responses.push(['Email/set', { created: { draft: { id: 'draft-new' } } }, tag]);
            } else {
              responses.push(['Email/set', { updated: {} }, tag]);
            }
            break;
          case 'Identity/get':
            responses.push(['Identity/get', { list: IDENTITIES }, tag]);
            break;
          case 'Contact/query':
            responses.push(['Contact/query', { ids: [SAMPLE_CONTACT.id] }, tag]);
            break;
          case 'Contact/get':
            responses.push(['Contact/get', { list: [SAMPLE_CONTACT] }, tag]);
            break;
          case 'Calendar/get':
            responses.push(['Calendar/get', { list: [SAMPLE_CALENDAR] }, tag]);
            break;
          case 'CalendarEvent/query':
            responses.push(['CalendarEvent/query', { ids: [SAMPLE_EVENT.id] }, tag]);
            break;
          case 'CalendarEvent/get':
            responses.push(['CalendarEvent/get', { list: [SAMPLE_EVENT] }, tag]);
            break;
          case 'CalendarEvent/set':
            responses.push(['CalendarEvent/set', { created: { newEvent: { id: 'event-new' } } }, tag]);
            break;
          default:
            responses.push([method, { list: [] }, tag]);
        }
      }
      return { methodResponses: responses, sessionState: 'state-0' };
    });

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

  // ---------- Auth rejection ----------

  it('POST /mcp without bearer returns 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { ...MCP_HEADERS },
      body: JSON.stringify(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test' } })),
    });
    assert.equal(res.status, 401);
  });

  it('POST /mcp with invalid bearer returns 401', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': 'Bearer bad-token',
      },
      body: JSON.stringify(rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test' } })),
    });
    assert.equal(res.status, 401);
  });

  // ---------- Golden flow ----------

  it('full golden flow: signup → deposit → OAuth → MCP tools', async () => {
    // Use a unique user for this test
    const user = { username: 'mcpgolden', password: 'password123' };
    const { accessToken } = await getAccessToken(baseUrl, user);

    // Initialize MCP session
    const initRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0' },
      })),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId, 'should return mcp-session-id');

    const initBody = await parseMcpResponse(initRes);
    assert.equal(initBody.result?.protocolVersion, '2025-03-26');

    // Send initialized notification
    await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });

    // List tools
    const listRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify(rpc('tools/list')),
    });
    assert.equal(listRes.status, 200);
    const listBody = await parseMcpResponse(listRes);
    const toolNames: string[] = listBody.result.tools.map((t: any) => t.name);
    assert.ok(toolNames.includes('list_mailboxes'));
    assert.ok(toolNames.includes('send_email'));
    assert.ok(toolNames.includes('create_draft'));
    assert.ok(toolNames.includes('list_contacts'));
    assert.ok(toolNames.includes('create_calendar_event'));

    // Call list_mailboxes
    const mailboxRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify(rpc('tools/call', { name: 'list_mailboxes', arguments: {} })),
    });
    assert.equal(mailboxRes.status, 200);
    const mailboxBody = await parseMcpResponse(mailboxRes);
    const mailboxText = mailboxBody.result.content[0].text;
    assert.ok(mailboxText.includes('Inbox'));
    assert.ok(mailboxText.includes('Drafts'));

    // Call create_draft
    const draftRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify(rpc('tools/call', {
        name: 'create_draft',
        arguments: { subject: 'Test draft', textBody: 'Hello world' },
      })),
    });
    assert.equal(draftRes.status, 200);
    const draftBody = await parseMcpResponse(draftRes);
    assert.ok(draftBody.result.content[0].text.includes('draft-new'));

    // Call get_email without emailId — should return MCP error (not HTTP error)
    const validationRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
        'mcp-session-id': sessionId!,
      },
      body: JSON.stringify(rpc('tools/call', { name: 'get_email', arguments: {} })),
    });
    assert.equal(validationRes.status, 200);
    const validationBody = await parseMcpResponse(validationRes);
    assert.ok(validationBody.error, 'should return an error for missing params');
  });

  it('POST /mcp without session-id and non-initialize request returns 400', async () => {
    const user = { username: 'mcpnosession', password: 'password123' };
    const { accessToken } = await getAccessToken(baseUrl, user);

    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...MCP_HEADERS,
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify(rpc('tools/list')),
    });
    assert.equal(res.status, 400);
  });
});
