import { mock } from 'node:test';
import { JmapClient } from '../jmap-client.js';
import { ContactsCalendarClient } from '../contacts-calendar.js';
import { FastmailAuth } from '../auth.js';
import { JMAP_SESSION, IDENTITIES, MAILBOXES } from './fixtures.js';

/**
 * Create a JmapClient with pre-stubbed getSession, getIdentities, and getMailboxes
 * so no network calls are made.
 */
export function makeClient(): JmapClient {
  const auth = new FastmailAuth({ apiToken: 'fake-token' });
  const client = new JmapClient(auth);

  mock.method(client, 'getSession', async () => ({ ...JMAP_SESSION }));
  mock.method(client, 'getIdentities', async () => [...IDENTITIES]);
  mock.method(client, 'getMailboxes', async () => [...MAILBOXES]);

  return client;
}

/**
 * Create a ContactsCalendarClient with pre-stubbed session.
 */
export function makeContactsClient(capabilities?: Record<string, any>): ContactsCalendarClient {
  const auth = new FastmailAuth({ apiToken: 'fake-token' });
  const client = new ContactsCalendarClient(auth);

  const caps = capabilities ?? JMAP_SESSION.capabilities;
  mock.method(client, 'getSession', async () => ({
    ...JMAP_SESSION,
    capabilities: caps,
  }));

  return client;
}

/**
 * Stub makeRequest on a client to return the given response.
 */
export function stubMakeRequest(client: JmapClient | ContactsCalendarClient, response: any) {
  return mock.method(client, 'makeRequest', async () => response);
}
