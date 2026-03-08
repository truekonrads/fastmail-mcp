import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { JmapClient, JmapRequest } from './jmap-client.js';
import { ContactsCalendarClient } from './contacts-calendar.js';

export interface UserMcpContext {
  userId: number;
  jmapClient: JmapClient;
  contactsCalendarClient: ContactsCalendarClient;
}

const TOOL_DEFINITIONS = [
  {
    name: 'list_mailboxes',
    description: 'List all mailboxes in the Fastmail account',
    inputSchema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'list_emails',
    description: 'List emails from a mailbox',
    inputSchema: {
      type: 'object' as const,
      properties: {
        mailboxId: { type: 'string', description: 'ID of the mailbox to list emails from (optional, defaults to all)' },
        limit: { type: 'number', description: 'Maximum number of emails to return (default: 20)', default: 20 },
      },
    },
  },
  {
    name: 'get_email',
    description: 'Get a specific email by ID',
    inputSchema: {
      type: 'object' as const,
      properties: { emailId: { type: 'string', description: 'ID of the email to retrieve' } },
      required: ['emailId'],
    },
  },
  {
    name: 'send_email',
    description: 'Send an email',
    inputSchema: {
      type: 'object' as const,
      properties: {
        to: { type: 'array', items: { type: 'string' }, description: 'Recipient email addresses' },
        cc: { type: 'array', items: { type: 'string' }, description: 'CC email addresses (optional)' },
        bcc: { type: 'array', items: { type: 'string' }, description: 'BCC email addresses (optional)' },
        from: { type: 'string', description: 'Sender email address (optional, defaults to account primary email)' },
        mailboxId: { type: 'string', description: 'Mailbox ID to save the email to (optional, defaults to Drafts folder)' },
        subject: { type: 'string', description: 'Email subject' },
        textBody: { type: 'string', description: 'Plain text body (optional)' },
        htmlBody: { type: 'string', description: 'HTML body (optional)' },
        inReplyTo: { type: 'array', items: { type: 'string' }, description: 'Message-ID(s) of the email being replied to (optional, for threading)' },
        references: { type: 'array', items: { type: 'string' }, description: 'Full reference chain of Message-IDs (optional, for threading)' },
      },
      required: ['to', 'subject'],
    },
  },
  {
    name: 'reply_email',
    description: 'Reply to an existing email with proper threading headers.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        originalEmailId: { type: 'string', description: 'ID of the email to reply to' },
        to: { type: 'array', items: { type: 'string' }, description: 'Recipient email addresses (optional, defaults to the original sender)' },
        cc: { type: 'array', items: { type: 'string' }, description: 'CC email addresses (optional)' },
        bcc: { type: 'array', items: { type: 'string' }, description: 'BCC email addresses (optional)' },
        from: { type: 'string', description: 'Sender email address (optional, defaults to account primary email)' },
        textBody: { type: 'string', description: 'Plain text body (optional)' },
        htmlBody: { type: 'string', description: 'HTML body (optional)' },
      },
      required: ['originalEmailId'],
    },
  },
  {
    name: 'save_draft',
    description: 'Save an email as a draft without sending it.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        to: { type: 'array', items: { type: 'string' }, description: 'Recipient email addresses' },
        cc: { type: 'array', items: { type: 'string' }, description: 'CC email addresses (optional)' },
        bcc: { type: 'array', items: { type: 'string' }, description: 'BCC email addresses (optional)' },
        from: { type: 'string', description: 'Sender email address (optional)' },
        subject: { type: 'string', description: 'Email subject' },
        textBody: { type: 'string', description: 'Plain text body (optional)' },
        htmlBody: { type: 'string', description: 'HTML body (optional)' },
        inReplyTo: { type: 'array', items: { type: 'string' }, description: 'Message-IDs to reply to (optional)' },
        references: { type: 'array', items: { type: 'string' }, description: 'Message-IDs for References header (optional)' },
      },
      required: ['to', 'subject'],
    },
  },
  {
    name: 'create_draft',
    description: 'Create an email draft without sending it',
    inputSchema: {
      type: 'object' as const,
      properties: {
        to: { type: 'array', items: { type: 'string' }, description: 'Recipient email addresses (optional)' },
        cc: { type: 'array', items: { type: 'string' }, description: 'CC email addresses (optional)' },
        bcc: { type: 'array', items: { type: 'string' }, description: 'BCC email addresses (optional)' },
        from: { type: 'string', description: 'Sender email address (optional)' },
        mailboxId: { type: 'string', description: 'Mailbox ID to save the draft to (optional)' },
        subject: { type: 'string', description: 'Email subject (optional)' },
        textBody: { type: 'string', description: 'Plain text body (optional)' },
        htmlBody: { type: 'string', description: 'HTML body (optional)' },
      },
    },
  },
  {
    name: 'search_emails',
    description: 'Search emails by subject or content',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Search query string' },
        limit: { type: 'number', description: 'Maximum number of results (default: 20)', default: 20 },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_contacts',
    description: 'List contacts from the address book',
    inputSchema: { type: 'object' as const, properties: { limit: { type: 'number', description: 'Maximum number of contacts to return (default: 50)', default: 50 } } },
  },
  {
    name: 'get_contact',
    description: 'Get a specific contact by ID',
    inputSchema: { type: 'object' as const, properties: { contactId: { type: 'string', description: 'ID of the contact to retrieve' } }, required: ['contactId'] },
  },
  {
    name: 'search_contacts',
    description: 'Search contacts by name or email',
    inputSchema: { type: 'object' as const, properties: { query: { type: 'string', description: 'Search query string' }, limit: { type: 'number', description: 'Maximum number of results (default: 20)', default: 20 } }, required: ['query'] },
  },
  {
    name: 'list_calendars',
    description: 'List all calendars',
    inputSchema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'list_calendar_events',
    description: 'List events from a calendar',
    inputSchema: { type: 'object' as const, properties: { calendarId: { type: 'string', description: 'ID of the calendar (optional)' }, limit: { type: 'number', description: 'Maximum number of events to return (default: 50)', default: 50 } } },
  },
  {
    name: 'get_calendar_event',
    description: 'Get a specific calendar event by ID',
    inputSchema: { type: 'object' as const, properties: { eventId: { type: 'string', description: 'ID of the event to retrieve' } }, required: ['eventId'] },
  },
  {
    name: 'create_calendar_event',
    description: 'Create a new calendar event',
    inputSchema: {
      type: 'object' as const,
      properties: {
        calendarId: { type: 'string', description: 'ID of the calendar to create the event in' },
        title: { type: 'string', description: 'Event title' },
        description: { type: 'string', description: 'Event description (optional)' },
        start: { type: 'string', description: 'Start time in ISO 8601 format' },
        end: { type: 'string', description: 'End time in ISO 8601 format' },
        location: { type: 'string', description: 'Event location (optional)' },
        participants: { type: 'array', items: { type: 'object', properties: { email: { type: 'string' }, name: { type: 'string' } } }, description: 'Event participants (optional)' },
      },
      required: ['calendarId', 'title', 'start', 'end'],
    },
  },
  {
    name: 'list_identities',
    description: 'List sending identities',
    inputSchema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'get_recent_emails',
    description: 'Get the most recent emails from inbox',
    inputSchema: {
      type: 'object' as const,
      properties: {
        limit: { type: 'number', description: 'Number of recent emails (default: 10, max: 50)', default: 10 },
        mailboxName: { type: 'string', description: 'Mailbox to search (default: inbox)', default: 'inbox' },
      },
    },
  },
  {
    name: 'mark_email_read',
    description: 'Mark an email as read or unread',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email to mark' }, read: { type: 'boolean', description: 'true = read, false = unread', default: true } }, required: ['emailId'] },
  },
  {
    name: 'delete_email',
    description: 'Delete an email (move to trash)',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email to delete' } }, required: ['emailId'] },
  },
  {
    name: 'move_email',
    description: 'Move an email to a different mailbox',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email to move' }, targetMailboxId: { type: 'string', description: 'ID of the target mailbox' } }, required: ['emailId', 'targetMailboxId'] },
  },
  {
    name: 'add_labels',
    description: 'Add labels (mailboxes) to an email without removing existing ones',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email' }, mailboxIds: { type: 'array', items: { type: 'string' }, description: 'Mailbox IDs to add' } }, required: ['emailId', 'mailboxIds'] },
  },
  {
    name: 'remove_labels',
    description: 'Remove specific labels (mailboxes) from an email',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email' }, mailboxIds: { type: 'array', items: { type: 'string' }, description: 'Mailbox IDs to remove' } }, required: ['emailId', 'mailboxIds'] },
  },
  {
    name: 'get_email_attachments',
    description: 'Get list of attachments for an email',
    inputSchema: { type: 'object' as const, properties: { emailId: { type: 'string', description: 'ID of the email' } }, required: ['emailId'] },
  },
  {
    name: 'download_attachment',
    description: 'Download an email attachment.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        emailId: { type: 'string', description: 'ID of the email' },
        attachmentId: { type: 'string', description: 'ID of the attachment' },
        savePath: { type: 'string', description: 'Absolute file path to save the attachment to.' },
      },
      required: ['emailId', 'attachmentId'],
    },
  },
  {
    name: 'advanced_search',
    description: 'Advanced email search with multiple criteria',
    inputSchema: {
      type: 'object' as const,
      properties: {
        query: { type: 'string', description: 'Text to search for in subject/body' },
        from: { type: 'string', description: 'Filter by sender email' },
        to: { type: 'string', description: 'Filter by recipient email' },
        subject: { type: 'string', description: 'Filter by subject' },
        hasAttachment: { type: 'boolean', description: 'Filter emails with attachments' },
        isUnread: { type: 'boolean', description: 'Filter unread emails' },
        mailboxId: { type: 'string', description: 'Search within specific mailbox' },
        after: { type: 'string', description: 'Emails after this date (ISO 8601)' },
        before: { type: 'string', description: 'Emails before this date (ISO 8601)' },
        limit: { type: 'number', description: 'Maximum results (default: 50)', default: 50 },
      },
    },
  },
  {
    name: 'get_thread',
    description: 'Get all emails in a conversation thread',
    inputSchema: { type: 'object' as const, properties: { threadId: { type: 'string', description: 'ID of the thread/conversation' } }, required: ['threadId'] },
  },
  {
    name: 'get_mailbox_stats',
    description: 'Get statistics for a mailbox',
    inputSchema: { type: 'object' as const, properties: { mailboxId: { type: 'string', description: 'ID of the mailbox (optional)' } } },
  },
  {
    name: 'get_account_summary',
    description: 'Get overall account summary with statistics',
    inputSchema: { type: 'object' as const, properties: {} },
  },
  {
    name: 'bulk_mark_read',
    description: 'Mark multiple emails as read/unread',
    inputSchema: { type: 'object' as const, properties: { emailIds: { type: 'array', items: { type: 'string' }, description: 'Array of email IDs' }, read: { type: 'boolean', description: 'true = read, false = unread', default: true } }, required: ['emailIds'] },
  },
  {
    name: 'bulk_move',
    description: 'Move multiple emails to a mailbox',
    inputSchema: { type: 'object' as const, properties: { emailIds: { type: 'array', items: { type: 'string' }, description: 'Array of email IDs' }, targetMailboxId: { type: 'string', description: 'ID of target mailbox' } }, required: ['emailIds', 'targetMailboxId'] },
  },
  {
    name: 'bulk_delete',
    description: 'Delete multiple emails (move to trash)',
    inputSchema: { type: 'object' as const, properties: { emailIds: { type: 'array', items: { type: 'string' }, description: 'Array of email IDs' } }, required: ['emailIds'] },
  },
  {
    name: 'bulk_add_labels',
    description: 'Add labels to multiple emails simultaneously',
    inputSchema: { type: 'object' as const, properties: { emailIds: { type: 'array', items: { type: 'string' }, description: 'Array of email IDs' }, mailboxIds: { type: 'array', items: { type: 'string' }, description: 'Mailbox IDs to add' } }, required: ['emailIds', 'mailboxIds'] },
  },
  {
    name: 'bulk_remove_labels',
    description: 'Remove labels from multiple emails simultaneously',
    inputSchema: { type: 'object' as const, properties: { emailIds: { type: 'array', items: { type: 'string' }, description: 'Array of email IDs' }, mailboxIds: { type: 'array', items: { type: 'string' }, description: 'Mailbox IDs to remove' } }, required: ['emailIds', 'mailboxIds'] },
  },
  {
    name: 'check_function_availability',
    description: 'Check which MCP functions are available based on account permissions',
    inputSchema: { type: 'object' as const, properties: {} },
  },
];

export function createFastmailMcpServer(ctx: UserMcpContext): Server {
  const server = new Server(
    { name: 'fastmail-mcp', version: '2.0.0' },
    { capabilities: { tools: {} } }
  );

  const client = ctx.jmapClient;
  const contacts = ctx.contactsCalendarClient;

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
      switch (name) {
        case 'list_mailboxes': {
          const mailboxes = await client.getMailboxes();
          return { content: [{ type: 'text', text: JSON.stringify(mailboxes, null, 2) }] };
        }

        case 'list_emails': {
          const { mailboxId, limit = 20 } = args as any;
          const emails = await client.getEmails(mailboxId, limit);
          return { content: [{ type: 'text', text: JSON.stringify(emails, null, 2) }] };
        }

        case 'get_email': {
          const { emailId } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          const email = await client.getEmailById(emailId);
          return { content: [{ type: 'text', text: JSON.stringify(email, null, 2) }] };
        }

        case 'send_email': {
          const { to, cc, bcc, from, mailboxId, subject, textBody, htmlBody, inReplyTo, references } = args as any;
          if (!to || !Array.isArray(to) || to.length === 0) throw new McpError(ErrorCode.InvalidParams, 'to field is required and must be a non-empty array');
          if (!subject) throw new McpError(ErrorCode.InvalidParams, 'subject is required');
          if (!textBody && !htmlBody) throw new McpError(ErrorCode.InvalidParams, 'Either textBody or htmlBody is required');
          const submissionId = await client.sendEmail({ to, cc, bcc, from, mailboxId, subject, textBody, htmlBody, inReplyTo, references });
          return { content: [{ type: 'text', text: `Email sent successfully. Submission ID: ${submissionId}` }] };
        }

        case 'reply_email': {
          const { originalEmailId, to, cc, bcc, from, textBody, htmlBody } = args as any;
          if (!originalEmailId) throw new McpError(ErrorCode.InvalidParams, 'originalEmailId is required');
          if (!textBody && !htmlBody) throw new McpError(ErrorCode.InvalidParams, 'Either textBody or htmlBody is required');
          const originalEmail = await client.getEmailById(originalEmailId);
          const originalMessageId = originalEmail.messageId?.[0];
          if (!originalMessageId) throw new McpError(ErrorCode.InternalError, 'Original email does not have a Message-ID');
          const inReplyToHeader = [originalMessageId];
          const referencesHeader = [...(originalEmail.references || []), originalMessageId];
          let replySubject = originalEmail.subject || '';
          if (!/^Re:/i.test(replySubject)) replySubject = `Re: ${replySubject}`;
          const replyTo = (to && Array.isArray(to) && to.length > 0) ? to : originalEmail.from?.map((addr: any) => addr.email).filter(Boolean) || [];
          if (replyTo.length === 0) throw new McpError(ErrorCode.InvalidParams, 'Could not determine reply recipient');
          const submissionId = await client.sendEmail({ to: replyTo, cc, bcc, from, subject: replySubject, textBody, htmlBody, inReplyTo: inReplyToHeader, references: referencesHeader });
          return { content: [{ type: 'text', text: `Reply sent successfully. Submission ID: ${submissionId}` }] };
        }

        case 'save_draft': {
          const { to, cc, bcc, from, subject, textBody, htmlBody, inReplyTo, references } = args as any;
          if (!to || !Array.isArray(to) || to.length === 0) throw new McpError(ErrorCode.InvalidParams, 'to is required');
          if (!subject) throw new McpError(ErrorCode.InvalidParams, 'subject is required');
          if (!textBody && !htmlBody) throw new McpError(ErrorCode.InvalidParams, 'Either textBody or htmlBody is required');
          const draftId = await client.saveDraft({ to, cc, bcc, from, subject, textBody, htmlBody, inReplyTo, references });
          return { content: [{ type: 'text', text: `Draft saved successfully. Draft ID: ${draftId}` }] };
        }

        case 'create_draft': {
          const { to, cc, bcc, from, mailboxId, subject, textBody, htmlBody } = args as any;
          if (!to?.length && !subject && !textBody && !htmlBody) throw new McpError(ErrorCode.InvalidParams, 'At least one field must be provided');
          const emailId = await client.createDraft({ to, cc, bcc, from, mailboxId, subject, textBody, htmlBody });
          return { content: [{ type: 'text', text: `Draft created successfully. Email ID: ${emailId}` }] };
        }

        case 'search_emails': {
          const { query, limit = 20 } = args as any;
          if (!query) throw new McpError(ErrorCode.InvalidParams, 'query is required');
          const session = await client.getSession();
          const request: JmapRequest = {
            using: ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail'],
            methodCalls: [
              ['Email/query', { accountId: session.accountId, filter: { text: query }, sort: [{ property: 'receivedAt', isAscending: false }], limit }, 'query'],
              ['Email/get', { accountId: session.accountId, '#ids': { resultOf: 'query', name: 'Email/query', path: '/ids' }, properties: ['id', 'subject', 'from', 'to', 'receivedAt', 'preview', 'hasAttachment'] }, 'emails'],
            ],
          };
          const response = await client.makeRequest(request);
          const emailResult = response.methodResponses[1];
          if (emailResult[0] === 'error') throw new McpError(ErrorCode.InternalError, `JMAP error: ${emailResult[1].type}`);
          return { content: [{ type: 'text', text: JSON.stringify(emailResult[1].list || [], null, 2) }] };
        }

        case 'list_contacts': {
          const { limit = 50 } = args as any;
          const result = await contacts.getContacts(limit);
          return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
        }

        case 'get_contact': {
          const { contactId } = args as any;
          if (!contactId) throw new McpError(ErrorCode.InvalidParams, 'contactId is required');
          const contact = await contacts.getContactById(contactId);
          return { content: [{ type: 'text', text: JSON.stringify(contact, null, 2) }] };
        }

        case 'search_contacts': {
          const { query, limit = 20 } = args as any;
          if (!query) throw new McpError(ErrorCode.InvalidParams, 'query is required');
          const result = await contacts.searchContacts(query, limit);
          return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
        }

        case 'list_calendars': {
          const calendars = await contacts.getCalendars();
          return { content: [{ type: 'text', text: JSON.stringify(calendars, null, 2) }] };
        }

        case 'list_calendar_events': {
          const { calendarId, limit = 50 } = args as any;
          const events = await contacts.getCalendarEvents(calendarId, limit);
          return { content: [{ type: 'text', text: JSON.stringify(events, null, 2) }] };
        }

        case 'get_calendar_event': {
          const { eventId } = args as any;
          if (!eventId) throw new McpError(ErrorCode.InvalidParams, 'eventId is required');
          const event = await contacts.getCalendarEventById(eventId);
          return { content: [{ type: 'text', text: JSON.stringify(event, null, 2) }] };
        }

        case 'create_calendar_event': {
          const { calendarId, title, description, start, end, location, participants } = args as any;
          if (!calendarId || !title || !start || !end) throw new McpError(ErrorCode.InvalidParams, 'calendarId, title, start, and end are required');
          const eventId = await contacts.createCalendarEvent({ calendarId, title, description, start, end, location, participants });
          return { content: [{ type: 'text', text: `Calendar event created successfully. Event ID: ${eventId}` }] };
        }

        case 'list_identities': {
          const identities = await client.getIdentities();
          return { content: [{ type: 'text', text: JSON.stringify(identities, null, 2) }] };
        }

        case 'get_recent_emails': {
          const { limit = 10, mailboxName = 'inbox' } = args as any;
          const emails = await client.getRecentEmails(limit, mailboxName);
          return { content: [{ type: 'text', text: JSON.stringify(emails, null, 2) }] };
        }

        case 'mark_email_read': {
          const { emailId, read = true } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          await client.markEmailRead(emailId, read);
          return { content: [{ type: 'text', text: `Email ${read ? 'marked as read' : 'marked as unread'} successfully` }] };
        }

        case 'delete_email': {
          const { emailId } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          await client.deleteEmail(emailId);
          return { content: [{ type: 'text', text: 'Email deleted successfully (moved to trash)' }] };
        }

        case 'move_email': {
          const { emailId, targetMailboxId } = args as any;
          if (!emailId || !targetMailboxId) throw new McpError(ErrorCode.InvalidParams, 'emailId and targetMailboxId are required');
          await client.moveEmail(emailId, targetMailboxId);
          return { content: [{ type: 'text', text: 'Email moved successfully' }] };
        }

        case 'add_labels': {
          const { emailId, mailboxIds } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          if (!mailboxIds || !Array.isArray(mailboxIds) || mailboxIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'mailboxIds array is required');
          await client.addLabels(emailId, mailboxIds);
          return { content: [{ type: 'text', text: 'Labels added successfully' }] };
        }

        case 'remove_labels': {
          const { emailId, mailboxIds } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          if (!mailboxIds || !Array.isArray(mailboxIds) || mailboxIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'mailboxIds array is required');
          await client.removeLabels(emailId, mailboxIds);
          return { content: [{ type: 'text', text: 'Labels removed successfully' }] };
        }

        case 'get_email_attachments': {
          const { emailId } = args as any;
          if (!emailId) throw new McpError(ErrorCode.InvalidParams, 'emailId is required');
          const attachments = await client.getEmailAttachments(emailId);
          return { content: [{ type: 'text', text: JSON.stringify(attachments, null, 2) }] };
        }

        case 'download_attachment': {
          const { emailId, attachmentId, savePath } = args as any;
          if (!emailId || !attachmentId) throw new McpError(ErrorCode.InvalidParams, 'emailId and attachmentId are required');
          try {
            if (savePath) {
              const result = await client.downloadAttachmentToFile(emailId, attachmentId, savePath);
              return { content: [{ type: 'text', text: `Saved to: ${savePath} (${result.bytesWritten} bytes)` }] };
            } else {
              const downloadUrl = await client.downloadAttachment(emailId, attachmentId);
              return { content: [{ type: 'text', text: `Download URL: ${downloadUrl}` }] };
            }
          } catch {
            throw new McpError(ErrorCode.InternalError, 'Attachment download failed. Verify emailId and attachmentId.');
          }
        }

        case 'advanced_search': {
          const { query, from, to, subject, hasAttachment, isUnread, mailboxId, after, before, limit } = args as any;
          const emails = await client.advancedSearch({ query, from, to, subject, hasAttachment, isUnread, mailboxId, after, before, limit });
          return { content: [{ type: 'text', text: JSON.stringify(emails, null, 2) }] };
        }

        case 'get_thread': {
          const { threadId } = args as any;
          if (!threadId) throw new McpError(ErrorCode.InvalidParams, 'threadId is required');
          try {
            const thread = await client.getThread(threadId);
            return { content: [{ type: 'text', text: JSON.stringify(thread, null, 2) }] };
          } catch (error) {
            throw new McpError(ErrorCode.InternalError, `Thread access failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        case 'get_mailbox_stats': {
          const { mailboxId } = args as any;
          const stats = await client.getMailboxStats(mailboxId);
          return { content: [{ type: 'text', text: JSON.stringify(stats, null, 2) }] };
        }

        case 'get_account_summary': {
          const summary = await client.getAccountSummary();
          return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
        }

        case 'bulk_mark_read': {
          const { emailIds, read = true } = args as any;
          if (!emailIds || !Array.isArray(emailIds) || emailIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'emailIds array is required');
          await client.bulkMarkRead(emailIds, read);
          return { content: [{ type: 'text', text: `${emailIds.length} emails ${read ? 'marked as read' : 'marked as unread'} successfully` }] };
        }

        case 'bulk_move': {
          const { emailIds, targetMailboxId } = args as any;
          if (!emailIds || !Array.isArray(emailIds) || emailIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'emailIds array is required');
          if (!targetMailboxId) throw new McpError(ErrorCode.InvalidParams, 'targetMailboxId is required');
          await client.bulkMove(emailIds, targetMailboxId);
          return { content: [{ type: 'text', text: `${emailIds.length} emails moved successfully` }] };
        }

        case 'bulk_delete': {
          const { emailIds } = args as any;
          if (!emailIds || !Array.isArray(emailIds) || emailIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'emailIds array is required');
          await client.bulkDelete(emailIds);
          return { content: [{ type: 'text', text: `${emailIds.length} emails deleted successfully (moved to trash)` }] };
        }

        case 'bulk_add_labels': {
          const { emailIds, mailboxIds } = args as any;
          if (!emailIds || !Array.isArray(emailIds) || emailIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'emailIds array is required');
          if (!mailboxIds || !Array.isArray(mailboxIds) || mailboxIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'mailboxIds array is required');
          await client.bulkAddLabels(emailIds, mailboxIds);
          return { content: [{ type: 'text', text: `Labels added successfully to ${emailIds.length} emails` }] };
        }

        case 'bulk_remove_labels': {
          const { emailIds, mailboxIds } = args as any;
          if (!emailIds || !Array.isArray(emailIds) || emailIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'emailIds array is required');
          if (!mailboxIds || !Array.isArray(mailboxIds) || mailboxIds.length === 0) throw new McpError(ErrorCode.InvalidParams, 'mailboxIds array is required');
          await client.bulkRemoveLabels(emailIds, mailboxIds);
          return { content: [{ type: 'text', text: `Labels removed successfully from ${emailIds.length} emails` }] };
        }

        case 'check_function_availability': {
          const session = await client.getSession();
          const availability = {
            email: { available: true, functions: ['list_mailboxes', 'list_emails', 'get_email', 'send_email', 'create_draft', 'search_emails', 'get_recent_emails', 'mark_email_read', 'delete_email', 'move_email', 'get_email_attachments', 'download_attachment', 'advanced_search', 'get_thread', 'get_mailbox_stats', 'get_account_summary', 'bulk_mark_read', 'bulk_move', 'bulk_delete', 'add_labels', 'remove_labels', 'bulk_add_labels', 'bulk_remove_labels'] },
            identity: { available: true, functions: ['list_identities'] },
            contacts: { available: !!session.capabilities['urn:ietf:params:jmap:contacts'], functions: ['list_contacts', 'get_contact', 'search_contacts'] },
            calendar: { available: !!session.capabilities['urn:ietf:params:jmap:calendars'], functions: ['list_calendars', 'list_calendar_events', 'get_calendar_event', 'create_calendar_event'] },
            capabilities: Object.keys(session.capabilities),
          };
          return { content: [{ type: 'text', text: JSON.stringify(availability, null, 2) }] };
        }

        default:
          throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
      }
    } catch (error) {
      if (error instanceof McpError) throw error;
      throw new McpError(ErrorCode.InternalError, `Tool execution failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  return server;
}
