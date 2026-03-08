import { describe, it, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { makeContactsClient, stubMakeRequest } from './test-support/jmap-helpers.js';
import { JMAP_SESSION, SAMPLE_CONTACT, SAMPLE_CALENDAR, SAMPLE_EVENT } from './test-support/fixtures.js';

// ---------- Capability gating ----------

describe('capability gating', () => {
  it('getContacts throws when contacts capability missing', async () => {
    const client = makeContactsClient({
      'urn:ietf:params:jmap:core': {},
      'urn:ietf:params:jmap:calendars': {},
    });

    await assert.rejects(
      () => client.getContacts(),
      (err: Error) => {
        assert.match(err.message, /Contacts access not available/);
        return true;
      },
    );
  });

  it('getCalendars throws when calendars capability missing', async () => {
    const client = makeContactsClient({
      'urn:ietf:params:jmap:core': {},
      'urn:ietf:params:jmap:contacts': {},
    });

    await assert.rejects(
      () => client.getCalendars(),
      (err: Error) => {
        assert.match(err.message, /Calendar access not available/);
        return true;
      },
    );
  });

  it('searchContacts throws when contacts capability missing', async () => {
    const client = makeContactsClient({
      'urn:ietf:params:jmap:core': {},
      'urn:ietf:params:jmap:calendars': {},
    });

    await assert.rejects(
      () => client.searchContacts('bob'),
      (err: Error) => {
        assert.match(err.message, /Contacts access not available/);
        return true;
      },
    );
  });
});

// ---------- getContacts ----------

describe('getContacts', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns contacts list on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Contact/query', {}, 'query'],
        ['Contact/get', { list: [SAMPLE_CONTACT] }, 'contacts'],
      ],
    });

    const contacts = await client.getContacts();
    assert.deepEqual(contacts, [SAMPLE_CONTACT]);
  });
});

// ---------- getContactById ----------

describe('getContactById', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns single contact on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Contact/get', { list: [SAMPLE_CONTACT] }, 'contact'],
      ],
    });

    const contact = await client.getContactById('contact-1');
    assert.deepEqual(contact, SAMPLE_CONTACT);
  });
});

// ---------- searchContacts ----------

describe('searchContacts', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('sends Contact/query with text filter', async () => {
    const makeReq = mock.method(client, 'makeRequest', async () => ({
      methodResponses: [
        ['Contact/query', {}, 'query'],
        ['Contact/get', { list: [SAMPLE_CONTACT] }, 'contacts'],
      ],
    }));

    await client.searchContacts('bob');

    assert.equal(makeReq.mock.calls.length, 1);
    const request = makeReq.mock.calls[0].arguments[0];
    const queryCall = request.methodCalls[0];
    assert.equal(queryCall[0], 'Contact/query');
    assert.deepEqual(queryCall[1].filter, { text: 'bob' });
  });
});

// ---------- getCalendars ----------

describe('getCalendars', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns calendars list on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['Calendar/get', { list: [SAMPLE_CALENDAR] }, 'calendars'],
      ],
    });

    const calendars = await client.getCalendars();
    assert.deepEqual(calendars, [SAMPLE_CALENDAR]);
  });
});

// ---------- getCalendarEvents ----------

describe('getCalendarEvents', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns events list on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['CalendarEvent/query', {}, 'query'],
        ['CalendarEvent/get', { list: [SAMPLE_EVENT] }, 'events'],
      ],
    });

    const events = await client.getCalendarEvents();
    assert.deepEqual(events, [SAMPLE_EVENT]);
  });

  it('passes calendarId filter when provided', async () => {
    const makeReq = mock.method(client, 'makeRequest', async () => ({
      methodResponses: [
        ['CalendarEvent/query', {}, 'query'],
        ['CalendarEvent/get', { list: [] }, 'events'],
      ],
    }));

    await client.getCalendarEvents('cal-1');

    const request = makeReq.mock.calls[0].arguments[0];
    const queryCall = request.methodCalls[0];
    assert.equal(queryCall[0], 'CalendarEvent/query');
    assert.deepEqual(queryCall[1].filter, { inCalendar: 'cal-1' });
  });
});

// ---------- getCalendarEventById ----------

describe('getCalendarEventById', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns single event', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['CalendarEvent/get', { list: [SAMPLE_EVENT] }, 'event'],
      ],
    });

    const event = await client.getCalendarEventById('event-1');
    assert.deepEqual(event, SAMPLE_EVENT);
  });
});

// ---------- createCalendarEvent ----------

describe('createCalendarEvent', () => {
  let client: ReturnType<typeof makeContactsClient>;

  beforeEach(() => {
    client = makeContactsClient();
  });

  it('returns created event ID on success', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['CalendarEvent/set', { created: { newEvent: { id: 'event-new' } } }, 'createEvent'],
      ],
    });

    const id = await client.createCalendarEvent({
      calendarId: 'cal-1',
      title: 'New Event',
      start: '2025-03-10T14:00:00Z',
      end: '2025-03-10T15:00:00Z',
    });

    assert.equal(id, 'event-new');
  });

  it('throws when no event ID returned from creation', async () => {
    stubMakeRequest(client, {
      methodResponses: [
        ['CalendarEvent/set', { created: { newEvent: {} } }, 'createEvent'],
      ],
    });

    await assert.rejects(
      () => client.createCalendarEvent({
        calendarId: 'cal-1',
        title: 'Bad Event',
        start: '2025-03-10T14:00:00Z',
        end: '2025-03-10T15:00:00Z',
      }),
      (err: Error) => {
        assert.match(err.message, /no event ID/i);
        return true;
      },
    );
  });
});
