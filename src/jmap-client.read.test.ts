import { describe, it, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { JmapClient } from './jmap-client.js';
import { makeClient, stubMakeRequest } from './test-support/jmap-helpers.js';
import { JMAP_SESSION, IDENTITIES, MAILBOXES, SAMPLE_EMAIL, SAMPLE_ATTACHMENT } from './test-support/fixtures.js';

describe('getEmails', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('sends correct two-call JMAP request and returns list', async () => {
    const makeReq = stubMakeRequest(client, {
      methodResponses: [
        ['Email/query', { ids: ['email-1'] }, 'query'],
        ['Email/get', { list: [SAMPLE_EMAIL] }, 'emails'],
      ],
    });

    const result = await client.getEmails();

    assert.equal(result.length, 1);
    assert.equal(result[0].id, SAMPLE_EMAIL.id);

    const request = makeReq.mock.calls[0].arguments[0];
    assert.equal(request.methodCalls.length, 2);
    assert.equal(request.methodCalls[0][0], 'Email/query');
    assert.equal(request.methodCalls[1][0], 'Email/get');
    assert.equal(request.methodCalls[0][1].accountId, JMAP_SESSION.accountId);
    assert.deepEqual(request.methodCalls[1][1]['#ids'], {
      resultOf: 'query',
      name: 'Email/query',
      path: '/ids',
    });
  });

  it('passes mailboxId filter when provided', async () => {
    const makeReq = stubMakeRequest(client, {
      methodResponses: [
        ['Email/query', { ids: [] }, 'query'],
        ['Email/get', { list: [] }, 'emails'],
      ],
    });

    await client.getEmails('mb-inbox');

    const request = makeReq.mock.calls[0].arguments[0];
    assert.deepEqual(request.methodCalls[0][1].filter, { inMailbox: 'mb-inbox' });
  });

  it('returns empty array when no emails', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/query', { ids: [] }, 'query'],
        ['Email/get', { list: [] }, 'emails'],
      ],
    });

    const result = await client.getEmails();
    assert.deepEqual(result, []);
  });
});

describe('getEmailById', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('returns email on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', { list: [SAMPLE_EMAIL], notFound: [] }, 'email'],
      ],
    });

    const result = await client.getEmailById('email-1');
    assert.equal(result.id, SAMPLE_EMAIL.id);
    assert.equal(result.subject, SAMPLE_EMAIL.subject);
  });

  it('throws when email is in notFound array', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', { list: [], notFound: ['email-missing'] }, 'email'],
      ],
    });

    await assert.rejects(
      () => client.getEmailById('email-missing'),
      (err: Error) => {
        assert.match(err.message, /email-missing/i);
        assert.match(err.message, /not found/i);
        return true;
      },
    );
  });

  it('throws when list is empty', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', { list: [], notFound: [] }, 'email'],
      ],
    });

    await assert.rejects(
      () => client.getEmailById('email-ghost'),
      (err: Error) => {
        assert.match(err.message, /not found|not accessible/i);
        return true;
      },
    );
  });
});

describe('getDefaultIdentity', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('returns the non-deletable identity', async () => {
    const result = await client.getDefaultIdentity();
    assert.equal(result.id, IDENTITIES[0].id);
    assert.equal(result.mayDelete, false);
  });
});

describe('getRecentEmails', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('resolves the inbox mailbox and builds correct request', async () => {
    const makeReq = stubMakeRequest(client, {
      methodResponses: [
        ['Email/query', { ids: ['email-1'] }, 'query'],
        ['Email/get', { list: [SAMPLE_EMAIL] }, 'emails'],
      ],
    });

    const result = await client.getRecentEmails(5, 'inbox');

    assert.equal(result.length, 1);

    const request = makeReq.mock.calls[0].arguments[0];
    assert.equal(request.methodCalls[0][1].filter.inMailbox, 'mb-inbox');
    assert.equal(request.methodCalls[0][1].limit, 5);
    assert.deepEqual(request.methodCalls[0][1].sort, [
      { property: 'receivedAt', isAscending: false },
    ]);
  });

  it('throws when mailbox not found', async () => {
    await assert.rejects(
      () => client.getRecentEmails(5, 'nonexistent'),
      (err: Error) => {
        assert.match(err.message, /nonexistent/i);
        return true;
      },
    );
  });
});

describe('searchEmails (advancedSearch)', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('maps all filter fields correctly', async () => {
    const makeReq = stubMakeRequest(client, {
      methodResponses: [
        ['Email/query', { ids: [] }, 'query'],
        ['Email/get', { list: [] }, 'emails'],
      ],
    });

    await client.advancedSearch({
      query: 'important',
      from: 'sender@example.com',
      to: 'me@example.com',
      subject: 'Hello',
      hasAttachment: true,
      isUnread: true,
      mailboxId: 'mb-inbox',
      after: '2025-01-01T00:00:00Z',
      before: '2025-12-31T23:59:59Z',
    });

    const request = makeReq.mock.calls[0].arguments[0];
    const filter = request.methodCalls[0][1].filter;

    assert.equal(filter.text, 'important');
    assert.equal(filter.from, 'sender@example.com');
    assert.equal(filter.to, 'me@example.com');
    assert.equal(filter.subject, 'Hello');
    assert.equal(filter.hasAttachment, true);
    assert.equal(filter.notKeyword, '$seen');
    assert.equal(filter.inMailbox, 'mb-inbox');
    assert.equal(filter.after, '2025-01-01T00:00:00Z');
    assert.equal(filter.before, '2025-12-31T23:59:59Z');
    assert.equal(filter.hasKeyword, undefined);
  });
});

describe('getEmailAttachments', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('returns attachments array from email', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', { list: [{ id: 'email-1', attachments: [SAMPLE_ATTACHMENT] }] }, 'getAttachments'],
      ],
    });

    const result = await client.getEmailAttachments('email-1');
    assert.equal(result.length, 1);
    assert.equal(result[0].partId, SAMPLE_ATTACHMENT.partId);
    assert.equal(result[0].blobId, SAMPLE_ATTACHMENT.blobId);
  });
});

describe('downloadAttachment', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('builds download URL from session template', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', {
          list: [{
            id: 'email-1',
            attachments: [SAMPLE_ATTACHMENT],
          }],
        }, 'getEmail'],
      ],
    });

    const url = await client.downloadAttachment('email-1', SAMPLE_ATTACHMENT.partId);

    assert.ok(url.includes(JMAP_SESSION.accountId));
    assert.ok(url.includes(SAMPLE_ATTACHMENT.blobId));
    assert.ok(url.includes(encodeURIComponent(SAMPLE_ATTACHMENT.type)));
    assert.ok(url.includes(encodeURIComponent(SAMPLE_ATTACHMENT.name)));
  });

  it('finds attachment by partId', async () => {
    const att2 = { partId: 'att-2', blobId: 'blob-def', type: 'image/png', name: 'photo.png', size: 9999 };
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', {
          list: [{ id: 'email-1', attachments: [SAMPLE_ATTACHMENT, att2] }],
        }, 'getEmail'],
      ],
    });

    const url = await client.downloadAttachment('email-1', 'att-2');
    assert.ok(url.includes('blob-def'));
  });

  it('finds attachment by numeric index', async () => {
    const att2 = { partId: 'att-2', blobId: 'blob-def', type: 'image/png', name: 'photo.png', size: 9999 };
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', {
          list: [{ id: 'email-1', attachments: [SAMPLE_ATTACHMENT, att2] }],
        }, 'getEmail'],
      ],
    });

    const url = await client.downloadAttachment('email-1', '1');
    assert.ok(url.includes('blob-def'));
  });

  it('throws when attachment not found', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', {
          list: [{ id: 'email-1', attachments: [SAMPLE_ATTACHMENT] }],
        }, 'getEmail'],
      ],
    });

    await assert.rejects(
      () => client.downloadAttachment('email-1', 'nonexistent'),
      (err: Error) => {
        assert.match(err.message, /not found/i);
        return true;
      },
    );
  });

  it('throws when downloadUrl not in session', async () => {
    mock.method(client, 'getSession', async () => ({
      ...JMAP_SESSION,
      downloadUrl: undefined,
    }));

    stubMakeRequest(client, {
      methodResponses: [
        ['Email/get', {
          list: [{ id: 'email-1', attachments: [SAMPLE_ATTACHMENT] }],
        }, 'getEmail'],
      ],
    });

    await assert.rejects(
      () => client.downloadAttachment('email-1', SAMPLE_ATTACHMENT.partId),
      (err: Error) => {
        assert.match(err.message, /not available/i);
        return true;
      },
    );
  });
});

describe('getThread', () => {
  let client: JmapClient;

  beforeEach(() => {
    client = makeClient();
  });

  it('sends Thread/get request and returns email list', async () => {
    const email2 = { ...SAMPLE_EMAIL, id: 'email-2', subject: 'Re: Hello World' };

    let callCount = 0;
    mock.method(client, 'makeRequest', async (req: any) => {
      callCount++;
      // First call: resolve threadId from email ID
      if (callCount === 1) {
        return {
          methodResponses: [
            ['Email/get', { list: [{ threadId: 'thread-1' }] }, 'checkEmail'],
          ],
          sessionState: 's1',
        };
      }
      // Second call: Thread/get + Email/get
      return {
        methodResponses: [
          ['Thread/get', { list: [{ id: 'thread-1', emailIds: ['email-1', 'email-2'] }], notFound: [] }, 'getThread'],
          ['Email/get', { list: [SAMPLE_EMAIL, email2] }, 'emails'],
        ],
        sessionState: 's2',
      };
    });

    const result = await client.getThread('email-1');

    assert.equal(result.length, 2);
    assert.equal(result[0].id, 'email-1');
    assert.equal(result[1].id, 'email-2');
  });
});
