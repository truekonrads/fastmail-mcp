export const TEST_MASTER_SECRET = 'test-master-secret-at-least-16-chars';
export const TEST_OAUTH_JWT_SECRET = 'test-oauth-jwt-secret';

export const TEST_USER = { username: 'alice', password: 'password123' };
export const TEST_FASTMAIL_TOKEN = 'fmu1-test-token-fake';

export const TEST_OAUTH_CLIENT = {
  clientId: 'test-client',
  clientSecret: 'test-secret',
  redirectUri: 'https://example.test/callback',
};

export const JMAP_SESSION = {
  apiUrl: 'https://jmap.test/api/',
  accountId: 'acct-123',
  capabilities: {
    'urn:ietf:params:jmap:core': {},
    'urn:ietf:params:jmap:mail': {},
    'urn:ietf:params:jmap:submission': {},
    'urn:ietf:params:jmap:contacts': {},
    'urn:ietf:params:jmap:calendars': {},
  },
  downloadUrl: 'https://download.test/{accountId}/{blobId}/{type}/{name}',
  uploadUrl: 'https://upload.test/{accountId}/',
};

export const IDENTITIES = [
  { id: 'id-1', email: 'me@example.com', name: 'Alice', mayDelete: false },
  { id: 'id-2', email: 'alias@example.com', name: 'Alice Alias', mayDelete: true },
];

export const MAILBOXES = [
  { id: 'mb-inbox', name: 'Inbox', role: 'inbox', totalEmails: 42, unreadEmails: 5, totalThreads: 30, unreadThreads: 3 },
  { id: 'mb-drafts', name: 'Drafts', role: 'drafts', totalEmails: 2, unreadEmails: 0, totalThreads: 2, unreadThreads: 0 },
  { id: 'mb-sent', name: 'Sent', role: 'sent', totalEmails: 100, unreadEmails: 0, totalThreads: 80, unreadThreads: 0 },
  { id: 'mb-trash', name: 'Trash', role: 'trash', totalEmails: 10, unreadEmails: 0, totalThreads: 8, unreadThreads: 0 },
];

export const SAMPLE_EMAIL = {
  id: 'email-1',
  subject: 'Hello World',
  from: [{ email: 'sender@example.com', name: 'Sender' }],
  to: [{ email: 'me@example.com', name: 'Alice' }],
  receivedAt: '2025-01-15T10:30:00Z',
  preview: 'This is a test email...',
  hasAttachment: false,
  threadId: 'thread-1',
  messageId: ['msg-id-1@example.com'],
  keywords: { $seen: true },
};

export const SAMPLE_ATTACHMENT = {
  partId: 'att-1',
  blobId: 'blob-abc',
  type: 'application/pdf',
  name: 'document.pdf',
  size: 12345,
};

export const SAMPLE_CONTACT = {
  id: 'contact-1',
  name: 'Bob Smith',
  emails: [{ value: 'bob@example.com', type: 'personal' }],
  phones: [{ value: '+1234567890', type: 'mobile' }],
};

export const SAMPLE_CALENDAR = {
  id: 'cal-1',
  name: 'Personal',
};

export const SAMPLE_EVENT = {
  id: 'event-1',
  title: 'Team Meeting',
  description: 'Weekly sync',
  start: '2025-03-10T14:00:00Z',
  end: '2025-03-10T15:00:00Z',
  location: 'Room 42',
};
