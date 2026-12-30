/* global ExtensionCommon, ChromeUtils, Services, Cc, Ci */
"use strict";

/**
 * Thunderbird MCP Server Extension
 * Exposes email, calendar, and contacts via MCP protocol over HTTP.
 *
 * Architecture: MCP Client <-> mcp-bridge.cjs (stdio<->HTTP) <-> This extension (port 8765)
 *
 * Key quirks documented inline:
 * - MIME header decoding (mime2Decoded* properties)
 * - HTML body charset handling (emojis require HTML entity encoding)
 * - Compose window body preservation (must use New type, not Reply)
 * - IMAP folder sync (msgDatabase may be stale)
 */

const resProto = Cc[
  "@mozilla.org/network/protocol;1?name=resource"
].getService(Ci.nsISubstitutingProtocolHandler);

const MCP_PORT = 8765;
const MAX_SEARCH_RESULTS = 50;

var mcpServer = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    const extensionRoot = context.extension.rootURI;
    const resourceName = "thunderbird-mcp";

    resProto.setSubstitutionWithFlags(
      resourceName,
      extensionRoot,
      resProto.ALLOW_CONTENT_ACCESS
    );

    const tools = [
      {
        name: "searchMessages",
        title: "Search Mail",
        description: "Find messages using Thunderbird's search index",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Text to search for in messages (searches subject, body, author)" }
          },
          required: ["query"],
        },
      },
      {
        name: "getMessage",
        title: "Get Message",
        description: "Read the full content of an email message by its ID",
        inputSchema: {
          type: "object",
          properties: {
            messageId: { type: "string", description: "The message ID (from searchMessages results)" },
            folderPath: { type: "string", description: "The folder URI path (from searchMessages results)" }
          },
          required: ["messageId", "folderPath"],
        },
      },
      {
        name: "getRawMessage",
        title: "Get Raw Message",
        description: "Get the original, unmodified RFC822 source of a message (suitable for saving as a .eml file). Returns the bytes base64-encoded to preserve attachments and 8-bit content.",
        inputSchema: {
          type: "object",
          properties: {
            messageId: { type: "string", description: "The message ID (from searchMessages results)" },
            folderPath: { type: "string", description: "The folder URI path (from searchMessages results)" }
          },
          required: ["messageId", "folderPath"],
        },
      },
      {
        name: "sendMail",
        title: "Compose Mail",
        description: "Open a compose window with pre-filled recipient, subject, and body for user review before sending",
        inputSchema: {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient email address" },
            subject: { type: "string", description: "Email subject line" },
            body: { type: "string", description: "Email body text" },
            cc: { type: "string", description: "CC recipient (optional)" },
            isHtml: { type: "boolean", description: "Set to true if body contains HTML markup (default: false)" },
          },
          required: ["to", "subject", "body"],
        },
      },
      {
        name: "sendMailDirect",
        title: "Send Mail Direct",
        description: "Send an email immediately without requiring user confirmation. The compose window briefly opens and auto-sends.",
        inputSchema: {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient email address" },
            subject: { type: "string", description: "Email subject line" },
            body: { type: "string", description: "Email body text" },
            cc: { type: "string", description: "CC recipient (optional)" },
            isHtml: { type: "boolean", description: "Set to true if body contains HTML markup (default: false)" },
          },
          required: ["to", "subject", "body"],
        },
      },
      {
        name: "listCalendars",
        title: "List Calendars",
        description: "Return the user's calendars",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
      {
        name: "searchContacts",
        title: "Search Contacts",
        description: "Find contacts by name or email. Returns basic info; use getContact for full details.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Email address or name to search for" },
            addressBookId: { type: "string", description: "Limit search to a specific address book (optional)" },
            limit: { type: "number", description: "Maximum results to return (default: 50)" },
          },
          required: ["query"],
        },
      },
      {
        name: "listAddressBooks",
        title: "List Address Books",
        description: "List all available address books",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
      {
        name: "getContact",
        title: "Get Contact",
        description: "Get full details of a contact including phone numbers, addresses, job info, and notes",
        inputSchema: {
          type: "object",
          properties: {
            contactId: { type: "string", description: "Contact UID (from searchContacts results)" },
            addressBookId: { type: "string", description: "Address book UID (optional, searches all if omitted)" },
          },
          required: ["contactId"],
        },
      },
      {
        name: "createContact",
        title: "Create Contact",
        description: "Create a new contact in an address book",
        inputSchema: {
          type: "object",
          properties: {
            email: { type: "string", description: "Primary email address" },
            firstName: { type: "string", description: "First name (optional)" },
            lastName: { type: "string", description: "Last name (optional)" },
            displayName: { type: "string", description: "Display name (optional, auto-generated from first/last if omitted)" },
            addressBookId: { type: "string", description: "Address book UID (optional, uses first writable book)" },
            nickName: { type: "string", description: "Nickname (optional)" },
            secondEmail: { type: "string", description: "Secondary email (optional)" },
            workPhone: { type: "string", description: "Work phone (optional)" },
            homePhone: { type: "string", description: "Home phone (optional)" },
            cellPhone: { type: "string", description: "Mobile phone (optional)" },
            jobTitle: { type: "string", description: "Job title (optional)" },
            company: { type: "string", description: "Company (optional)" },
            department: { type: "string", description: "Department (optional)" },
            notes: { type: "string", description: "Notes (optional)" },
          },
          required: ["email"],
        },
      },
      {
        name: "updateContact",
        title: "Update Contact",
        description: "Update an existing contact's fields",
        inputSchema: {
          type: "object",
          properties: {
            contactId: { type: "string", description: "Contact UID to update" },
            addressBookId: { type: "string", description: "Address book UID containing the contact" },
            email: { type: "string", description: "New primary email (optional)" },
            firstName: { type: "string", description: "New first name (optional)" },
            lastName: { type: "string", description: "New last name (optional)" },
            displayName: { type: "string", description: "New display name (optional)" },
            nickName: { type: "string", description: "Nickname (optional)" },
            secondEmail: { type: "string", description: "Secondary email (optional)" },
            workPhone: { type: "string", description: "Work phone (optional)" },
            homePhone: { type: "string", description: "Home phone (optional)" },
            cellPhone: { type: "string", description: "Mobile phone (optional)" },
            jobTitle: { type: "string", description: "Job title (optional)" },
            company: { type: "string", description: "Company (optional)" },
            department: { type: "string", description: "Department (optional)" },
            notes: { type: "string", description: "Notes (optional)" },
          },
          required: ["contactId", "addressBookId"],
        },
      },
      {
        name: "deleteContact",
        title: "Delete Contact",
        description: "Delete a contact from an address book",
        inputSchema: {
          type: "object",
          properties: {
            contactId: { type: "string", description: "Contact UID to delete" },
            addressBookId: { type: "string", description: "Address book UID containing the contact" },
          },
          required: ["contactId", "addressBookId"],
        },
      },
      {
        name: "replyToMessage",
        title: "Reply to Message",
        description: "Open a reply compose window for a specific message with proper threading",
        inputSchema: {
          type: "object",
          properties: {
            messageId: { type: "string", description: "The message ID to reply to (from searchMessages results)" },
            folderPath: { type: "string", description: "The folder URI path (from searchMessages results)" },
            body: { type: "string", description: "Reply body text" },
            replyAll: { type: "boolean", description: "Reply to all recipients (default: false)" },
            isHtml: { type: "boolean", description: "Set to true if body contains HTML markup (default: false)" },
          },
          required: ["messageId", "folderPath", "body"],
        },
      },
      {
        name: "trashMessage",
        title: "Trash Message",
        description: "Move a message to the trash folder",
        inputSchema: {
          type: "object",
          properties: {
            messageId: { type: "string", description: "The message ID to trash (from searchMessages results)" },
            folderPath: { type: "string", description: "The folder URI path (from searchMessages results)" },
          },
          required: ["messageId", "folderPath"],
        },
      },
      {
        name: "getUnreadCount",
        title: "Get Unread Count",
        description: "Get the total unread message count across all accounts",
        inputSchema: {
          type: "object",
          properties: {},
          required: [],
        },
      },
      {
        name: "listUnreadMessages",
        title: "List Unread Messages",
        description: "List unread messages, optionally filtered by account",
        inputSchema: {
          type: "object",
          properties: {
            account: { type: "string", description: "Filter by account email (optional, lists all if omitted)" },
            limit: { type: "number", description: "Maximum number of messages to return (default: 20)" },
          },
          required: [],
        },
      },
      {
        name: "listMessages",
        title: "List Messages",
        description: "List messages in a folder (or the inbox), regardless of read state, newest first, with pagination. Pass folderPath (from listFolders/searchMessages) to page through a specific folder; omit it to list inbox folders.",
        inputSchema: {
          type: "object",
          properties: {
            folderPath: { type: "string", description: "Folder URI to list (optional; if omitted, lists inbox folders across accounts)" },
            account: { type: "string", description: "Filter by account email when folderPath is omitted (optional)" },
            limit: { type: "number", description: "Page size — max messages to return (default: 50)" },
            offset: { type: "number", description: "Number of messages to skip from the start of the sorted list (default: 0)" },
            unreadOnly: { type: "boolean", description: "Only include unread messages (default: false)" },
          },
          required: [],
        },
      },
      {
        name: "listFolders",
        title: "List Folders",
        description: "List all mail folders with their URI, total and unread message counts. Use the returned path with listMessages to page through a folder.",
        inputSchema: {
          type: "object",
          properties: {
            account: { type: "string", description: "Filter by account email (optional, lists all if omitted)" },
          },
          required: [],
        },
      },
      {
        name: "getCalendarEvents",
        title: "Get Calendar Events",
        description: "Query calendar events within a date range. Can retrieve past, present, and future events by specifying startDate and endDate. Optionally filter by title.",
        inputSchema: {
          type: "object",
          properties: {
            calendarId: { type: "string", description: "Specific calendar ID to query (optional, queries all if omitted)" },
            startDate: { type: "string", description: "Start date in ISO format, e.g. '2024-06-15' (default: 7 days ago). Use any past date to query historical events." },
            endDate: { type: "string", description: "End date in ISO format, e.g. '2025-12-31' (default: 30 days from now). Can be in the past for historical queries." },
            title: { type: "string", description: "Filter events by title (case-insensitive partial match)" },
            status: { type: "string", description: "Filter by status: CONFIRMED, TENTATIVE, or CANCELLED" },
            sort: { type: "string", description: "Sort order: 'start' (ascending by start date, default), 'start-desc' (descending), 'title'" },
            limit: { type: "number", description: "Maximum number of events to return (default: 50)" },
          },
          required: [],
        },
      },
      {
        name: "createCalendarEvent",
        title: "Create Calendar Event",
        description: "Create a new calendar event",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", description: "Event title" },
            startDate: { type: "string", description: "Start date/time in ISO format, e.g. '2024-06-15T14:00:00'" },
            endDate: { type: "string", description: "End date/time in ISO format (optional, defaults to 1 hour after start)" },
            calendarId: { type: "string", description: "Calendar ID to add event to (optional, uses first writable calendar)" },
            location: { type: "string", description: "Event location (optional)" },
            description: { type: "string", description: "Event description (optional)" },
            isAllDay: { type: "boolean", description: "All-day event (default: false)" },
            attendees: { type: "array", items: { type: "string" }, description: "List of attendee email addresses (optional)" },
          },
          required: ["title", "startDate"],
        },
      },
      {
        name: "updateCalendarEvent",
        title: "Update Calendar Event",
        description: "Update an existing calendar event",
        inputSchema: {
          type: "object",
          properties: {
            eventId: { type: "string", description: "Event ID to update" },
            calendarId: { type: "string", description: "Calendar ID containing the event" },
            title: { type: "string", description: "New event title (optional)" },
            startDate: { type: "string", description: "New start date/time in ISO format (optional)" },
            endDate: { type: "string", description: "New end date/time in ISO format (optional)" },
            location: { type: "string", description: "New event location (optional)" },
            description: { type: "string", description: "New event description (optional)" },
          },
          required: ["eventId", "calendarId"],
        },
      },
      {
        name: "deleteCalendarEvent",
        title: "Delete Calendar Event",
        description: "Delete a calendar event",
        inputSchema: {
          type: "object",
          properties: {
            eventId: { type: "string", description: "Event ID to delete" },
            calendarId: { type: "string", description: "Calendar ID containing the event" },
          },
          required: ["eventId", "calendarId"],
        },
      },
    ];

    return {
      mcpServer: {
        start: async function() {
          try {
            const { HttpServer } = ChromeUtils.importESModule(
              "resource://thunderbird-mcp/httpd.sys.mjs?" + Date.now()
            );
            const { NetUtil } = ChromeUtils.importESModule(
              "resource://gre/modules/NetUtil.sys.mjs"
            );
            const { MailServices } = ChromeUtils.importESModule(
              "resource:///modules/MailServices.sys.mjs"
            );

            let cal = null;
            try {
              const calModule = ChromeUtils.importESModule(
                "resource:///modules/calendar/calUtils.sys.mjs"
              );
              cal = calModule.cal;
            } catch {
              // Calendar not available
            }

            /**
             * CRITICAL: Must specify { charset: "UTF-8" } or emojis/special chars
             * will be corrupted. NetUtil defaults to Latin-1.
             */
            function readRequestBody(request) {
              const stream = request.bodyInputStream;
              return NetUtil.readInputStreamToString(stream, stream.available(), { charset: "UTF-8" });
            }

            /**
             * Decode MIME-encoded headers manually as a fallback
             * Handles =?charset?encoding?text?= format
             */
            function decodeMimeHeader(header) {
              if (!header) return header;

              // First, sanitize any control characters that might be in the raw header
              // This catches cases where Thunderbird's decoder left them in
              header = header.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');

              // Clean up any stray quoted-printable sequences (=XX) that weren't decoded
              let cleaned = header.replace(/=([0-9A-F]{2})/gi, (match, hex) => {
                const code = parseInt(hex, 16);
                // Replace with space if it's a control char, otherwise decode it
                return code < 32 ? ' ' : String.fromCharCode(code);
              });

              // Pattern: =?charset?encoding?encoded-text?=
              const mimePattern = /=\?([^?]+)\?([QB])\?([^?]+)\?=/gi;

              const decoded = cleaned.replace(mimePattern, (match, charset, encoding, text) => {
                try {
                  let bytes;

                  if (encoding.toUpperCase() === 'B') {
                    // Base64 decoding - decode to binary string then to byte array
                    const binaryString = atob(text);
                    bytes = new Uint8Array(binaryString.length);
                    for (let i = 0; i < binaryString.length; i++) {
                      bytes[i] = binaryString.charCodeAt(i);
                    }
                  } else if (encoding.toUpperCase() === 'Q') {
                    // Quoted-printable decoding
                    const qpDecoded = text
                      .replace(/_/g, ' ')
                      .replace(/=([0-9A-F]{2})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)));

                    bytes = new Uint8Array(qpDecoded.length);
                    for (let i = 0; i < qpDecoded.length; i++) {
                      bytes[i] = qpDecoded.charCodeAt(i);
                    }
                  } else {
                    return match;
                  }

                  // Decode bytes using the specified charset
                  const decoder = new TextDecoder(charset);
                  return decoder.decode(bytes);
                } catch (e) {
                  console.error("Error decoding MIME header:", e, match);
                  return match;
                }
              });

              // Sanitize control characters that break JSON (but preserve \n, \r, \t)
              return decoded.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
            }

            /**
             * Email bodies may contain control characters (BEL, etc.) that break
             * JSON.stringify. Remove them but preserve \n, \r, \t.
             */
            function sanitizeForJson(text) {
              if (!text) return text;
              return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
            }

            function searchMessages(query) {
              const results = [];
              const lowerQuery = query.toLowerCase();
              const searchedFolders = new Set();

              function searchFolder(folder, recursive = true) {
                if (results.length >= MAX_SEARCH_RESULTS) return;
                if (searchedFolders.has(folder.URI)) return;
                searchedFolders.add(folder.URI);

                try {
                  // Attempt to refresh IMAP folders. This is async and may not
                  // complete before we read, but helps with stale data.
                  if (folder.server && folder.server.type === "imap") {
                    try {
                      folder.updateFolder(null);
                    } catch {
                      // updateFolder may fail, continue anyway
                    }
                  }

                  const db = folder.msgDatabase;
                  if (!db) return;

                  for (const msgHdr of db.enumerateMessages()) {
                    if (results.length >= MAX_SEARCH_RESULTS) break;

                    // IMPORTANT: Use mime2Decoded* properties for searching.
                    // Raw headers contain MIME encoding like "=?UTF-8?Q?...?="
                    // which won't match plain text searches.
                    const subject = (msgHdr.mime2DecodedSubject || msgHdr.subject || "").toLowerCase();
                    const author = (msgHdr.mime2DecodedAuthor || msgHdr.author || "").toLowerCase();
                    const recipients = (msgHdr.mime2DecodedRecipients || msgHdr.recipients || "").toLowerCase();

                    if (subject.includes(lowerQuery) ||
                        author.includes(lowerQuery) ||
                        recipients.includes(lowerQuery)) {
                      // Use mime2Decoded* first, then fallback to manual decoding
                      // mime2Decoded* doesn't always work correctly for all encodings
                      const rawSubject = msgHdr.mime2DecodedSubject || msgHdr.subject || "";
                      const rawAuthor = msgHdr.mime2DecodedAuthor || msgHdr.author || "";
                      const rawRecipients = msgHdr.mime2DecodedRecipients || msgHdr.recipients || "";

                      results.push({
                        id: msgHdr.messageId,
                        subject: decodeMimeHeader(rawSubject),
                        author: decodeMimeHeader(rawAuthor),
                        recipients: decodeMimeHeader(rawRecipients),
                        date: msgHdr.date ? new Date(msgHdr.date / 1000).toISOString() : null,
                        folder: folder.prettyName,
                        folderPath: folder.URI,
                        read: msgHdr.isRead,
                        flagged: msgHdr.isFlagged
                      });
                    }
                  }
                } catch {
                  // Skip inaccessible folders
                }

                if (recursive && folder.hasSubFolders) {
                  for (const subfolder of folder.subFolders) {
                    if (results.length >= MAX_SEARCH_RESULTS) break;
                    searchFolder(subfolder, true);
                  }
                }
              }

              // Helper to find Inbox folder for an account
              function findInbox(rootFolder) {
                if (rootFolder.flags & Ci.nsMsgFolderFlags.Inbox) {
                  return rootFolder;
                }
                if (rootFolder.hasSubFolders) {
                  for (const sub of rootFolder.subFolders) {
                    if (sub.flags & Ci.nsMsgFolderFlags.Inbox) {
                      return sub;
                    }
                  }
                }
                return null;
              }

              // Phase 1: Search Inbox folders first (no recursion into subfolders)
              for (const account of MailServices.accounts.accounts) {
                if (results.length >= MAX_SEARCH_RESULTS) break;
                const server = account.incomingServer;
                if (!server || server.type === "none") continue;

                const inbox = findInbox(server.rootFolder);
                if (inbox) {
                  searchFolder(inbox, false);
                }
              }

              // Phase 2: Search remaining folders if we haven't hit the limit
              for (const account of MailServices.accounts.accounts) {
                if (results.length >= MAX_SEARCH_RESULTS) break;
                searchFolder(account.incomingServer.rootFolder, true);
              }

              // Sort by date descending (newest first)
              results.sort((a, b) => {
                if (!a.date) return 1;
                if (!b.date) return -1;
                return new Date(b.date) - new Date(a.date);
              });

              return results;
            }

            // --- Contact helpers ---

            function getContactProperties(card, book) {
              return {
                id: card.UID,
                displayName: card.displayName || "",
                firstName: card.firstName || "",
                lastName: card.lastName || "",
                email: card.primaryEmail || "",
                secondEmail: card.getProperty("SecondEmail", ""),
                nickName: card.getProperty("NickName", ""),
                homePhone: card.getProperty("HomePhone", ""),
                workPhone: card.getProperty("WorkPhone", ""),
                cellPhone: card.getProperty("CellularNumber", ""),
                faxNumber: card.getProperty("FaxNumber", ""),
                jobTitle: card.getProperty("JobTitle", ""),
                department: card.getProperty("Department", ""),
                company: card.getProperty("Company", ""),
                notes: card.getProperty("Notes", ""),
                webPage1: card.getProperty("WebPage1", ""),
                webPage2: card.getProperty("WebPage2", ""),
                birthYear: card.getProperty("BirthYear", ""),
                birthMonth: card.getProperty("BirthMonth", ""),
                birthDay: card.getProperty("BirthDay", ""),
                homeAddress: card.getProperty("HomeAddress", ""),
                homeAddress2: card.getProperty("HomeAddress2", ""),
                homeCity: card.getProperty("HomeCity", ""),
                homeState: card.getProperty("HomeState", ""),
                homeZipCode: card.getProperty("HomeZipCode", ""),
                homeCountry: card.getProperty("HomeCountry", ""),
                workAddress: card.getProperty("WorkAddress", ""),
                workAddress2: card.getProperty("WorkAddress2", ""),
                workCity: card.getProperty("WorkCity", ""),
                workState: card.getProperty("WorkState", ""),
                workZipCode: card.getProperty("WorkZipCode", ""),
                workCountry: card.getProperty("WorkCountry", ""),
                addressBook: book.dirName,
                addressBookId: book.UID,
              };
            }

            function findAddressBook(addressBookId) {
              for (const book of MailServices.ab.directories) {
                if (book.UID === addressBookId) return book;
              }
              return null;
            }

            function findCardInBook(book, contactId) {
              for (const card of book.childCards) {
                if (card.UID === contactId && !card.isMailList) return card;
              }
              return null;
            }

            function findCardGlobally(contactId) {
              for (const book of MailServices.ab.directories) {
                const card = findCardInBook(book, contactId);
                if (card) return { card, book };
              }
              return null;
            }

            // --- Contact tools ---

            function searchContacts(query, addressBookId, limit) {
              const results = [];
              const lowerQuery = query.toLowerCase();
              const maxResults = limit || MAX_SEARCH_RESULTS;

              const books = addressBookId
                ? [findAddressBook(addressBookId)].filter(Boolean)
                : MailServices.ab.directories;

              for (const book of books) {
                for (const card of book.childCards) {
                  if (card.isMailList) continue;

                  const email = (card.primaryEmail || "").toLowerCase();
                  const displayName = (card.displayName || "").toLowerCase();
                  const firstName = (card.firstName || "").toLowerCase();
                  const lastName = (card.lastName || "").toLowerCase();

                  if (email.includes(lowerQuery) ||
                      displayName.includes(lowerQuery) ||
                      firstName.includes(lowerQuery) ||
                      lastName.includes(lowerQuery)) {
                    results.push({
                      id: card.UID,
                      displayName: card.displayName,
                      email: card.primaryEmail,
                      firstName: card.firstName,
                      lastName: card.lastName,
                      secondEmail: card.getProperty("SecondEmail", ""),
                      company: card.getProperty("Company", ""),
                      jobTitle: card.getProperty("JobTitle", ""),
                      addressBook: book.dirName,
                      addressBookId: book.UID,
                    });
                  }

                  if (results.length >= maxResults) break;
                }
                if (results.length >= maxResults) break;
              }

              return results;
            }

            function listAddressBooks() {
              try {
                const books = [];
                for (const book of MailServices.ab.directories) {
                  books.push({
                    id: book.UID,
                    name: book.dirName,
                    uri: book.URI,
                    readOnly: book.readOnly,
                    supportsMailingLists: book.supportsMailingLists,
                  });
                }
                return books;
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function getContact(contactId, addressBookId) {
              try {
                let card, book;
                if (addressBookId) {
                  book = findAddressBook(addressBookId);
                  if (!book) return { error: `Address book not found: ${addressBookId}` };
                  card = findCardInBook(book, contactId);
                } else {
                  const result = findCardGlobally(contactId);
                  if (result) {
                    card = result.card;
                    book = result.book;
                  }
                }

                if (!card) return { error: `Contact not found: ${contactId}` };
                return getContactProperties(card, book);
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function createContact(args) {
              try {
                let book;
                if (args.addressBookId) {
                  book = findAddressBook(args.addressBookId);
                  if (!book) return { error: `Address book not found: ${args.addressBookId}` };
                } else {
                  // Find first writable address book
                  for (const b of MailServices.ab.directories) {
                    if (!b.readOnly) {
                      book = b;
                      break;
                    }
                  }
                  if (!book) return { error: "No writable address book found" };
                }

                if (book.readOnly) {
                  return { error: `Address book is read-only: ${book.dirName}` };
                }

                const card = Cc["@mozilla.org/addressbook/cardproperty;1"]
                  .createInstance(Ci.nsIAbCard);

                card.primaryEmail = args.email;
                if (args.firstName) card.firstName = args.firstName;
                if (args.lastName) card.lastName = args.lastName;
                if (args.displayName) {
                  card.displayName = args.displayName;
                } else {
                  // Auto-generate display name
                  const parts = [args.firstName, args.lastName].filter(Boolean);
                  card.displayName = parts.length > 0 ? parts.join(" ") : args.email;
                }

                if (args.nickName) card.setProperty("NickName", args.nickName);
                if (args.secondEmail) card.setProperty("SecondEmail", args.secondEmail);
                if (args.workPhone) card.setProperty("WorkPhone", args.workPhone);
                if (args.homePhone) card.setProperty("HomePhone", args.homePhone);
                if (args.cellPhone) card.setProperty("CellularNumber", args.cellPhone);
                if (args.jobTitle) card.setProperty("JobTitle", args.jobTitle);
                if (args.company) card.setProperty("Company", args.company);
                if (args.department) card.setProperty("Department", args.department);
                if (args.notes) card.setProperty("Notes", args.notes);

                const addedCard = book.addCard(card);

                return {
                  success: true,
                  contact: getContactProperties(addedCard, book),
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function updateContact(args) {
              try {
                const book = findAddressBook(args.addressBookId);
                if (!book) return { error: `Address book not found: ${args.addressBookId}` };

                if (book.readOnly) {
                  return { error: `Address book is read-only: ${book.dirName}` };
                }

                const card = findCardInBook(book, args.contactId);
                if (!card) return { error: `Contact not found: ${args.contactId}` };

                if (args.email !== undefined) card.primaryEmail = args.email;
                if (args.firstName !== undefined) card.firstName = args.firstName;
                if (args.lastName !== undefined) card.lastName = args.lastName;
                if (args.displayName !== undefined) card.displayName = args.displayName;
                if (args.nickName !== undefined) card.setProperty("NickName", args.nickName);
                if (args.secondEmail !== undefined) card.setProperty("SecondEmail", args.secondEmail);
                if (args.workPhone !== undefined) card.setProperty("WorkPhone", args.workPhone);
                if (args.homePhone !== undefined) card.setProperty("HomePhone", args.homePhone);
                if (args.cellPhone !== undefined) card.setProperty("CellularNumber", args.cellPhone);
                if (args.jobTitle !== undefined) card.setProperty("JobTitle", args.jobTitle);
                if (args.company !== undefined) card.setProperty("Company", args.company);
                if (args.department !== undefined) card.setProperty("Department", args.department);
                if (args.notes !== undefined) card.setProperty("Notes", args.notes);

                book.modifyCard(card);

                return {
                  success: true,
                  contact: getContactProperties(card, book),
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function deleteContact(contactId, addressBookId) {
              try {
                const book = findAddressBook(addressBookId);
                if (!book) return { error: `Address book not found: ${addressBookId}` };

                if (book.readOnly) {
                  return { error: `Address book is read-only: ${book.dirName}` };
                }

                const card = findCardInBook(book, contactId);
                if (!card) return { error: `Contact not found: ${contactId}` };

                book.deleteCards([card]);

                return {
                  success: true,
                  message: `Contact deleted: ${card.displayName || card.primaryEmail}`,
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function listCalendars() {
              if (!cal) {
                return { error: "Calendar not available" };
              }
              try {
                return cal.manager.getCalendars().map(c => ({
                  id: c.id,
                  name: c.name,
                  type: c.type,
                  readOnly: c.readOnly
                }));
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function getUnreadCount() {
              // Folder flags to skip (Spam/Junk and Trash)
              const SKIP_FLAGS =
                Ci.nsMsgFolderFlags.Junk |
                Ci.nsMsgFolderFlags.Trash;
              // Gmail virtual folders that duplicate messages
              const SKIP_NAMES = [
                "[Gmail]/All Mail",
                "[Google Mail]/All Mail",
                "All Mail",
                "[Gmail]/Important",
                "[Google Mail]/Important",
                "Important",
              ];

              function countFolderUnread(folder) {
                let count = 0;
                // Skip junk and trash folders
                if (folder.flags & SKIP_FLAGS) return 0;
                // Skip Gmail's All Mail (duplicates everything)
                if (SKIP_NAMES.includes(folder.name) || SKIP_NAMES.includes(folder.prettyName)) return 0;

                // Count this folder's unread (non-recursive)
                count += folder.getNumUnread(false);
                // Recurse into subfolders
                for (const sub of folder.subFolders) {
                  count += countFolderUnread(sub);
                }
                return count;
              }

              try {
                const result = {
                  total: 0,
                  accounts: []
                };

                for (const account of MailServices.accounts.accounts) {
                  const server = account.incomingServer;
                  if (!server || server.type === "none") continue;

                  try {
                    const unread = countFolderUnread(server.rootFolder);
                    result.total += unread;
                    result.accounts.push({
                      name: server.prettyName,
                      type: server.type,
                      email: account.defaultIdentity?.email || null,
                      unread: unread
                    });
                  } catch {
                    // Skip accounts with errors
                  }
                }

                return result;
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function listUnreadMessages(accountFilter, maxResults) {
              // Reuse the same skip logic as getUnreadCount
              const SKIP_FLAGS =
                Ci.nsMsgFolderFlags.Junk |
                Ci.nsMsgFolderFlags.Trash;
              const SKIP_NAMES = [
                "[Gmail]/All Mail",
                "[Google Mail]/All Mail",
                "All Mail",
                "[Gmail]/Important",
                "[Google Mail]/Important",
                "Important",
              ];

              const results = [];
              const limit = maxResults || 20;

              function collectFromFolder(folder) {
                if (results.length >= limit) return;
                if (folder.flags & SKIP_FLAGS) return;
                if (SKIP_NAMES.includes(folder.name) || SKIP_NAMES.includes(folder.prettyName)) return;

                try {
                  const db = folder.msgDatabase;
                  if (!db) return;

                  for (const msgHdr of db.enumerateMessages()) {
                    if (results.length >= limit) break;
                    if (msgHdr.isRead) continue;

                    results.push({
                      id: msgHdr.messageId,
                      subject: decodeMimeHeader(msgHdr.mime2DecodedSubject || msgHdr.subject || ""),
                      author: decodeMimeHeader(msgHdr.mime2DecodedAuthor || msgHdr.author || ""),
                      date: msgHdr.date ? new Date(msgHdr.date / 1000).toISOString() : null,
                      folder: folder.prettyName,
                      folderPath: folder.URI,
                      flagged: msgHdr.isFlagged
                    });
                  }
                } catch {
                  // Skip inaccessible folders
                }

                if (folder.hasSubFolders) {
                  for (const subfolder of folder.subFolders) {
                    if (results.length >= limit) break;
                    collectFromFolder(subfolder);
                  }
                }
              }

              for (const account of MailServices.accounts.accounts) {
                if (results.length >= limit) break;
                const server = account.incomingServer;
                if (!server || server.type === "none") continue;

                // Filter by account if specified
                const email = account.defaultIdentity?.email || "";
                if (accountFilter && !email.toLowerCase().includes(accountFilter.toLowerCase())) {
                  continue;
                }

                collectFromFolder(server.rootFolder);

                // If filtering by account, stop after processing the matched account
                if (accountFilter) {
                  break;
                }
              }

              // Sort by date descending (newest first)
              results.sort((a, b) => {
                if (!a.date) return 1;
                if (!b.date) return -1;
                return new Date(b.date) - new Date(a.date);
              });

              return results;
            }

            /**
             * List messages in a folder (or inbox folders), newest first, with
             * limit/offset pagination. Unlike listUnreadMessages this includes
             * read messages. Pagination works by collecting headers, sorting by
             * date, then slicing — so for folders larger than MAX_SCAN headers,
             * `capped` is reported and deep paging is approximate.
             */
            function listMessages(folderPath, accountFilter, limit, offset, unreadOnly) {
              const lim = limit || 50;
              const off = offset || 0;
              const MAX_SCAN = 10000;
              const SKIP_FLAGS =
                Ci.nsMsgFolderFlags.Junk | Ci.nsMsgFolderFlags.Trash;
              const SKIP_NAMES = [
                "[Gmail]/All Mail", "[Google Mail]/All Mail", "All Mail",
                "[Gmail]/Important", "[Google Mail]/Important", "Important",
              ];

              const collected = [];
              let scanned = 0;
              let capped = false;

              function collectFolder(folder, recursive) {
                if (capped) return;
                if (folder.flags & SKIP_FLAGS) return;
                if (SKIP_NAMES.includes(folder.name) || SKIP_NAMES.includes(folder.prettyName)) return;

                try {
                  if (folder.server && folder.server.type === "imap") {
                    try { folder.updateFolder(null); } catch { /* stale ok */ }
                  }
                  const db = folder.msgDatabase;
                  if (db) {
                    for (const msgHdr of db.enumerateMessages()) {
                      if (unreadOnly && msgHdr.isRead) continue;
                      if (scanned >= MAX_SCAN) { capped = true; break; }
                      scanned++;
                      collected.push({
                        id: msgHdr.messageId,
                        subject: decodeMimeHeader(msgHdr.mime2DecodedSubject || msgHdr.subject || ""),
                        author: decodeMimeHeader(msgHdr.mime2DecodedAuthor || msgHdr.author || ""),
                        date: msgHdr.date ? new Date(msgHdr.date / 1000).toISOString() : null,
                        folder: folder.prettyName,
                        folderPath: folder.URI,
                        read: msgHdr.isRead,
                        flagged: msgHdr.isFlagged,
                      });
                    }
                  }
                } catch { /* skip inaccessible folders */ }

                if (recursive && !capped && folder.hasSubFolders) {
                  for (const subfolder of folder.subFolders) {
                    if (capped) break;
                    collectFolder(subfolder, true);
                  }
                }
              }

              if (folderPath) {
                const folder = MailServices.folderLookup.getFolderForURL(folderPath);
                if (!folder) return { error: `Folder not found: ${folderPath}` };
                collectFolder(folder, false);
              } else {
                for (const account of MailServices.accounts.accounts) {
                  const server = account.incomingServer;
                  if (!server || server.type === "none") continue;
                  const email = account.defaultIdentity?.email || "";
                  if (accountFilter && !email.toLowerCase().includes(accountFilter.toLowerCase())) continue;
                  const inbox = server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);
                  if (inbox) collectFolder(inbox, false);
                  if (accountFilter) break;
                }
              }

              collected.sort((a, b) => {
                if (!a.date) return 1;
                if (!b.date) return -1;
                return new Date(b.date) - new Date(a.date);
              });

              const page = collected.slice(off, off + lim);
              return {
                total: collected.length,
                scanned,
                capped,
                offset: off,
                limit: lim,
                returned: page.length,
                messages: page,
              };
            }

            function listFolders(accountFilter) {
              const out = [];

              function walk(folder, accountEmail) {
                try {
                  out.push({
                    name: folder.prettyName || folder.name,
                    path: folder.URI,
                    account: accountEmail,
                    total: folder.getTotalMessages(false),
                    unread: folder.getNumUnread(false),
                  });
                } catch { /* skip */ }
                try {
                  if (folder.hasSubFolders) {
                    for (const sub of folder.subFolders) walk(sub, accountEmail);
                  }
                } catch { /* skip */ }
              }

              for (const account of MailServices.accounts.accounts) {
                const server = account.incomingServer;
                if (!server || server.type === "none") continue;
                const email = account.defaultIdentity?.email || server.prettyName;
                if (accountFilter && !email.toLowerCase().includes(accountFilter.toLowerCase())) continue;
                try {
                  for (const sub of server.rootFolder.subFolders) walk(sub, email);
                } catch { /* skip */ }
              }

              return out;
            }

            async function getCalendarEvents(calendarId, startDate, endDate, title, status, sort, limit) {
              if (!cal) {
                return { error: "Calendar not available" };
              }

              try {
                const events = [];
                const maxEvents = limit || 50;

                // Parse dates or use defaults
                // cal.createDateTime() returns a mutable object we can set via nativeTime
                let start = cal.createDateTime();
                let end = cal.createDateTime();

                if (startDate) {
                  // nativeTime is microseconds since epoch
                  start.nativeTime = new Date(startDate).getTime() * 1000;
                } else {
                  // Default: 7 days ago
                  start = cal.dtz.now();
                  start.day -= 7;
                }

                if (endDate) {
                  end.nativeTime = new Date(endDate).getTime() * 1000;
                } else {
                  // Default: 30 days from now
                  end = cal.dtz.now();
                  end.day += 30;
                }

                // Get calendars to query
                let calendars;
                if (calendarId) {
                  const calendar = cal.manager.getCalendarById(calendarId);
                  calendars = calendar ? [calendar] : [];
                } else {
                  calendars = cal.manager.getCalendars();
                }

                // Query each calendar
                for (const calendar of calendars) {
                  if (events.length >= maxEvents) break;

                  try {
                    const items = await calendar.getItemsAsArray(
                      Ci.calICalendar.ITEM_FILTER_TYPE_EVENT |
                        Ci.calICalendar.ITEM_FILTER_CLASS_OCCURRENCES,
                      maxEvents - events.length,
                      start,
                      end
                    );

                    const titleFilter = title ? title.toLowerCase() : null;
                    const statusFilter = status ? status.toUpperCase() : null;
                    
                    for (const item of items) {
                      if (events.length >= maxEvents) break;

                      // Filter by title if specified
                      if (titleFilter && !(item.title || "").toLowerCase().includes(titleFilter)) {
                        continue;
                      }
                      
                      // Filter by status if specified
                      if (statusFilter) {
                        const itemStatus = item.getProperty("STATUS") || "CONFIRMED";
                        if (itemStatus.toUpperCase() !== statusFilter) {
                          continue;
                        }
                      }

                      // calIDateTime uses nativeTime (microseconds since epoch)
                      const startMs = item.startDate ? item.startDate.nativeTime / 1000 : null;
                      const endMs = item.endDate ? item.endDate.nativeTime / 1000 : null;

                      // Extract attendees
                      const eventAttendees = [];
                      for (const attendee of item.getAttendees()) {
                        const email = (attendee.id || "").replace(/^mailto:/i, "");
                        if (email) {
                          eventAttendees.push(email);
                        }
                      }

                      events.push({
                        id: item.id,
                        title: item.title || "(No title)",
                        start: startMs ? new Date(startMs).toISOString() : null,
                        end: endMs ? new Date(endMs).toISOString() : null,
                        location: item.getProperty("LOCATION") || null,
                        description: item.getProperty("DESCRIPTION") || null,
                        attendees: eventAttendees,
                        calendar: calendar.name,
                        calendarId: calendar.id,
                        isAllDay: item.startDate?.isDate || false
                      });
                    }
                  } catch {
                    // Skip calendars with errors
                  }
                }

                // Sort events
                switch (sort) {
                  case "start-desc":
                    events.sort((a, b) => new Date(b.start) - new Date(a.start));
                    break;
                  case "title":
                    events.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
                    break;
                  case "start":
                  default:
                    events.sort((a, b) => new Date(a.start) - new Date(b.start));
                }

                return events;
              } catch (e) {
                return { error: e.toString() };
              }
            }

            async function createCalendarEvent(title, startDate, endDate, calendarId, location, description, isAllDay, attendees) {
              if (!cal) {
                return { error: "Calendar not available" };
              }

              try {
                // Find calendar to use
                let calendar;
                if (calendarId) {
                  calendar = cal.manager.getCalendarById(calendarId);
                  if (!calendar) {
                    return { error: `Calendar not found: ${calendarId}` };
                  }
                } else {
                  // Find first writable EVENT calendar (skip todo lists, tasks, etc.)
                  const calendars = cal.manager.getCalendars();
                  // Filter: writable AND supports events (not todotxt, not task-only)
                  const eventCalendarTypes = ["storage", "caldav", "ics", "memory"];
                  calendar = calendars.find(c => !c.readOnly && eventCalendarTypes.includes(c.type));
                  if (!calendar) {
                    // Fallback: any writable calendar
                    calendar = calendars.find(c => !c.readOnly);
                  }
                  if (!calendar) {
                    return { error: "No writable calendar found" };
                  }
                }

                if (calendar.readOnly) {
                  return { error: `Calendar is read-only: ${calendar.name}` };
                }

                // Create new event using XPCOM
                const event = Cc["@mozilla.org/calendar/event;1"].createInstance(Ci.calIEvent);
                event.title = title;

                // Helper to convert ISO string to iCal format
                function toIcalString(isoStr) {
                  // "2026-02-21T14:00:00" -> "20260221T140000"
                  // "2026-02-21T14:00:00.000Z" -> "20260221T140000Z"
                  return isoStr.replace(/[-:]/g, '').replace(/\.\d+/, '');
                }

                // Set start date using iCal string for reliable parsing
                const start = cal.createDateTime();
                const isUtc = startDate.endsWith('Z');
                start.icalString = toIcalString(startDate);
                if (!isUtc) {
                  start.timezone = cal.dtz.defaultTimezone;
                }
                if (isAllDay) {
                  start.isDate = true;
                }
                event.startDate = start;

                // Set end date (default: 1 hour after start, or next day for all-day)
                const end = cal.createDateTime();
                if (endDate) {
                  const endIsUtc = endDate.endsWith('Z');
                  end.icalString = toIcalString(endDate);
                  if (!endIsUtc) {
                    end.timezone = cal.dtz.defaultTimezone;
                  }
                } else {
                  // Clone start and add duration
                  end.icalString = start.icalString;
                  end.timezone = start.timezone;
                  if (isAllDay) {
                    end.day += 1;
                  } else {
                    end.hour += 1;
                  }
                }
                if (isAllDay) {
                  end.isDate = true;
                }
                event.endDate = end;

                // Set optional properties
                if (location) {
                  event.setProperty("LOCATION", location);
                }
                if (description) {
                  event.setProperty("DESCRIPTION", description);
                }

                // Add attendees
                if (attendees && Array.isArray(attendees)) {
                  for (const email of attendees) {
                    const attendee = Cc["@mozilla.org/calendar/attendee;1"].createInstance(Ci.calIAttendee);
                    attendee.id = `mailto:${email}`;
                    attendee.commonName = email;
                    attendee.role = "REQ-PARTICIPANT";
                    attendee.participationStatus = "NEEDS-ACTION";
                    event.addAttendee(attendee);
                  }
                }

                // Add to calendar
                await calendar.addItem(event);

                return {
                  success: true,
                  event: {
                    id: event.id,
                    title: event.title,
                    start: new Date(start.nativeTime / 1000).toISOString(),
                    end: new Date(end.nativeTime / 1000).toISOString(),
                    calendar: calendar.name,
                    calendarId: calendar.id
                  }
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            async function updateCalendarEvent(eventId, calendarId, title, startDate, endDate, location, description) {
              if (!cal) {
                return { error: "Calendar not available" };
              }

              try {
                const calendar = cal.manager.getCalendarById(calendarId);
                if (!calendar) {
                  return { error: `Calendar not found: ${calendarId}` };
                }

                if (calendar.readOnly) {
                  return { error: `Calendar is read-only: ${calendar.name}` };
                }

                // Get the event
                const event = await calendar.getItem(eventId);
                if (!event) {
                  return { error: `Event not found: ${eventId}` };
                }

                // Clone for modification
                const newEvent = event.clone();

                // Update fields if provided
                if (title !== undefined) {
                  newEvent.title = title;
                }
                if (startDate !== undefined) {
                  const start = cal.createDateTime();
                  start.nativeTime = new Date(startDate).getTime() * 1000;
                  start.isDate = event.startDate.isDate;
                  newEvent.startDate = start;
                }
                if (endDate !== undefined) {
                  const end = cal.createDateTime();
                  end.nativeTime = new Date(endDate).getTime() * 1000;
                  end.isDate = event.endDate.isDate;
                  newEvent.endDate = end;
                }
                if (location !== undefined) {
                  newEvent.setProperty("LOCATION", location);
                }
                if (description !== undefined) {
                  newEvent.setProperty("DESCRIPTION", description);
                }

                // Modify the event
                await calendar.modifyItem(newEvent, event);

                return {
                  success: true,
                  event: {
                    id: newEvent.id,
                    title: newEvent.title,
                    start: new Date(newEvent.startDate.nativeTime / 1000).toISOString(),
                    end: new Date(newEvent.endDate.nativeTime / 1000).toISOString(),
                    calendar: calendar.name,
                    calendarId: calendar.id
                  }
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            async function deleteCalendarEvent(eventId, calendarId) {
              if (!cal) {
                return { error: "Calendar not available" };
              }

              try {
                const calendar = cal.manager.getCalendarById(calendarId);
                if (!calendar) {
                  return { error: `Calendar not found: ${calendarId}` };
                }

                if (calendar.readOnly) {
                  return { error: `Calendar is read-only: ${calendar.name}` };
                }

                // Get the event
                const event = await calendar.getItem(eventId);
                if (!event) {
                  return { error: `Event not found: ${eventId}` };
                }

                // Delete the event
                await calendar.deleteItem(event);

                return {
                  success: true,
                  message: `Event deleted: ${event.title}`
                };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function getMessage(messageId, folderPath) {
              return new Promise((resolve) => {
                try {
                  const folder = MailServices.folderLookup.getFolderForURL(folderPath);
                  if (!folder) {
                    resolve({ error: `Folder not found: ${folderPath}` });
                    return;
                  }

                  const db = folder.msgDatabase;
                  if (!db) {
                    resolve({ error: "Could not access folder database" });
                    return;
                  }

                  let msgHdr = null;
                  for (const hdr of db.enumerateMessages()) {
                    if (hdr.messageId === messageId) {
                      msgHdr = hdr;
                      break;
                    }
                  }

                  if (!msgHdr) {
                    resolve({ error: `Message not found: ${messageId}` });
                    return;
                  }

                  const { MsgHdrToMimeMessage } = ChromeUtils.importESModule(
                    "resource:///modules/gloda/MimeMessage.sys.mjs"
                  );

                  MsgHdrToMimeMessage(msgHdr, null, (aMsgHdr, aMimeMsg) => {
                    if (!aMimeMsg) {
                      resolve({ error: "Could not parse message" });
                      return;
                    }

                    let body = "";
                    try {
                      // sanitizeForJson removes control chars that break JSON
                      body = sanitizeForJson(aMimeMsg.coerceBodyToPlaintext());
                    } catch {
                      body = "(Could not extract body text)";
                    }

                    const rawSubject = msgHdr.mime2DecodedSubject || msgHdr.subject;
                    const rawAuthor = msgHdr.mime2DecodedAuthor || msgHdr.author;
                    const rawRecipients = msgHdr.mime2DecodedRecipients || msgHdr.recipients;

                    resolve({
                      id: msgHdr.messageId,
                      subject: decodeMimeHeader(rawSubject),
                      author: decodeMimeHeader(rawAuthor),
                      recipients: decodeMimeHeader(rawRecipients),
                      ccList: msgHdr.ccList,
                      date: msgHdr.date ? new Date(msgHdr.date / 1000).toISOString() : null,
                      body
                    });
                  }, true, { examineEncryptedParts: true });

                } catch (e) {
                  resolve({ error: e.toString() });
                }
              });
            }

            /**
             * Stream the original RFC822 source of a message and return it
             * base64-encoded. Base64 is used because the top-level response
             * serializer strips control characters, which would corrupt the
             * 8-bit / binary bytes of a raw MIME message. Streaming with
             * localOnly=false lets Thunderbird fetch the body from IMAP if it
             * is not already cached locally.
             */
            function getRawMessage(messageId, folderPath) {
              return new Promise((resolve) => {
                try {
                  const folder = MailServices.folderLookup.getFolderForURL(folderPath);
                  if (!folder) {
                    resolve({ error: `Folder not found: ${folderPath}` });
                    return;
                  }

                  const db = folder.msgDatabase;
                  if (!db) {
                    resolve({ error: "Could not access folder database" });
                    return;
                  }

                  let msgHdr = null;
                  for (const hdr of db.enumerateMessages()) {
                    if (hdr.messageId === messageId) {
                      msgHdr = hdr;
                      break;
                    }
                  }

                  if (!msgHdr) {
                    resolve({ error: `Message not found: ${messageId}` });
                    return;
                  }

                  const uri = folder.getUriForMsg(msgHdr);
                  const service = MailServices.messageServiceFromURI(uri);

                  const chunks = [];
                  const listener = {
                    QueryInterface: ChromeUtils.generateQI([
                      "nsIStreamListener",
                      "nsIRequestObserver",
                    ]),
                    onStartRequest() {},
                    onDataAvailable(request, inputStream, offset, count) {
                      const bis = Cc["@mozilla.org/binaryinputstream;1"]
                        .createInstance(Ci.nsIBinaryInputStream);
                      bis.setInputStream(inputStream);
                      chunks.push(bis.readByteArray(count));
                    },
                    onStopRequest(request, statusCode) {
                      try {
                        if (!Components.isSuccessCode(statusCode)) {
                          resolve({ error: `Stream failed with status ${statusCode}` });
                          return;
                        }
                        let total = 0;
                        for (const c of chunks) total += c.length;
                        const u8 = new Uint8Array(total);
                        let off = 0;
                        for (const c of chunks) {
                          u8.set(c, off);
                          off += c.length;
                        }
                        // btoa/atob are not defined in the experiment-API
                        // parent scope, so encode base64 by hand.
                        const B64 =
                          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
                        let b64 = "";
                        let i = 0;
                        for (; i + 2 < u8.length; i += 3) {
                          const n = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
                          b64 += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
                                 B64[(n >> 6) & 63] + B64[n & 63];
                        }
                        const rem = u8.length - i;
                        if (rem === 1) {
                          const n = u8[i] << 16;
                          b64 += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + "==";
                        } else if (rem === 2) {
                          const n = (u8[i] << 16) | (u8[i + 1] << 8);
                          b64 += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
                                 B64[(n >> 6) & 63] + "=";
                        }
                        resolve({
                          id: msgHdr.messageId,
                          size: u8.length,
                          rawBase64: b64,
                        });
                      } catch (e) {
                        resolve({ error: e.toString() });
                      }
                    },
                  };

                  service.streamMessage(uri, listener, null, null, false, "", false);
                } catch (e) {
                  resolve({ error: e.toString() });
                }
              });
            }

            /**
             * Opens a compose window with pre-filled fields.
             *
             * HTML body handling quirks:
             * 1. Strip newlines from HTML - Thunderbird adds <br> for each \n
             * 2. Encode non-ASCII as HTML entities - compose window has charset issues
             *    with emojis/unicode even with <meta charset="UTF-8">
             */
            function composeMail(to, subject, body, cc, isHtml) {
              try {
                const msgComposeService = Cc["@mozilla.org/messengercompose;1"]
                  .getService(Ci.nsIMsgComposeService);

                const msgComposeParams = Cc["@mozilla.org/messengercompose/composeparams;1"]
                  .createInstance(Ci.nsIMsgComposeParams);

                const composeFields = Cc["@mozilla.org/messengercompose/composefields;1"]
                  .createInstance(Ci.nsIMsgCompFields);

                composeFields.to = to || "";
                composeFields.cc = cc || "";
                composeFields.subject = subject || "";

                if (isHtml) {
                  let bodyText = (body || "").replace(/\n/g, '');
                  // Convert non-ASCII to HTML entities (handles emojis > U+FFFF)
                  bodyText = [...bodyText].map(c => c.codePointAt(0) > 127 ? `&#${c.codePointAt(0)};` : c).join('');
                  composeFields.body = bodyText.includes('<html')
                    ? bodyText
                    : `<html><head><meta charset="UTF-8"></head><body>${bodyText}</body></html>`;
                } else {
                  const htmlBody = (body || "")
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/\n/g, '<br>');
                  composeFields.body = `<html><body>${htmlBody}</body></html>`;
                }

                msgComposeParams.type = Ci.nsIMsgCompType.New;
                msgComposeParams.format = Ci.nsIMsgCompFormat.HTML;
                msgComposeParams.composeFields = composeFields;

                const defaultAccount = MailServices.accounts.defaultAccount;
                if (defaultAccount) {
                  msgComposeParams.identity = defaultAccount.defaultIdentity;
                }

                msgComposeService.OpenComposeWindowWithParams(null, msgComposeParams);

                return { success: true, message: "Compose window opened" };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            /**
             * Sends an email by opening a compose window and auto-sending.
             *
             * Opens the compose window with pre-filled fields, waits for it
             * to load, then programmatically triggers send. The window closes
             * automatically after sending.
             */
            function sendMailDirect(to, subject, body, cc, isHtml) {
              return new Promise((resolve) => {
                try {
                  // First open the compose window (reuse composeMail logic)
                  const result = composeMail(to, subject, body, cc, isHtml);
                  if (result.error) {
                    resolve(result);
                    return;
                  }

                  // Wait for compose window to fully load, then auto-send
                  const timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
                  timer.initWithCallback({
                    notify() {
                      try {
                        const wm = Cc["@mozilla.org/appshell/window-mediator;1"]
                            .getService(Ci.nsIWindowMediator);
                        const composeWindow = wm.getMostRecentWindow("msgcompose");
                        if (!composeWindow) {
                          resolve({ error: "Compose window not found" });
                          return;
                        }
                        composeWindow.GenericSendMessage(Ci.nsIMsgCompDeliverMode.Now);
                        resolve({ success: true, message: "Email sending initiated" });
                      } catch (e) {
                        resolve({ error: "Failed to auto-send: " + e.toString() });
                      }
                    }
                  }, 1500, Ci.nsITimer.TYPE_ONE_SHOT);
                } catch (e) {
                  resolve({ error: "Failed to send: " + e.toString() });
                }
              });
            }

            /**
             * Opens a reply compose window for a message.
             *
             * IMPORTANT: Uses nsIMsgCompType.New instead of Reply/ReplyAll.
             * Using Reply type causes Thunderbird to overwrite our body with
             * the quoted original message. We manually set To, Subject, and
             * References headers for proper threading.
             *
             * Limitation: Does not include quoted original message text.
             */
            function replyToMessage(messageId, folderPath, body, replyAll, isHtml) {
              try {
                const folder = MailServices.folderLookup.getFolderForURL(folderPath);
                if (!folder) {
                  return { error: `Folder not found: ${folderPath}` };
                }

                const db = folder.msgDatabase;
                if (!db) {
                  return { error: "Could not access folder database" };
                }

                let msgHdr = null;
                for (const hdr of db.enumerateMessages()) {
                  if (hdr.messageId === messageId) {
                    msgHdr = hdr;
                    break;
                  }
                }

                if (!msgHdr) {
                  return { error: `Message not found: ${messageId}` };
                }

                const msgComposeService = Cc["@mozilla.org/messengercompose;1"]
                  .getService(Ci.nsIMsgComposeService);

                const msgComposeParams = Cc["@mozilla.org/messengercompose/composeparams;1"]
                  .createInstance(Ci.nsIMsgComposeParams);

                const composeFields = Cc["@mozilla.org/messengercompose/composefields;1"]
                  .createInstance(Ci.nsIMsgCompFields);

                if (replyAll) {
                  composeFields.to = msgHdr.author;
                  const otherRecipients = (msgHdr.recipients || "").split(",")
                    .map(r => r.trim())
                    .filter(r => r && !r.includes(folder.server.username));
                  if (otherRecipients.length > 0) {
                    composeFields.cc = otherRecipients.join(", ");
                  }
                } else {
                  composeFields.to = msgHdr.author;
                }

                const origSubject = msgHdr.subject || "";
                composeFields.subject = origSubject.startsWith("Re:") ? origSubject : `Re: ${origSubject}`;

                // References header enables proper email threading
                composeFields.references = `<${messageId}>`;

                // Same HTML/charset handling as composeMail
                if (isHtml) {
                  let bodyText = (body || "").replace(/\n/g, '');
                  bodyText = [...bodyText].map(c => c.codePointAt(0) > 127 ? `&#${c.codePointAt(0)};` : c).join('');
                  composeFields.body = `<html><head><meta charset="UTF-8"></head><body>${bodyText}</body></html>`;
                } else {
                  const htmlBody = (body || "")
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/\n/g, '<br>');
                  composeFields.body = `<html><body>${htmlBody}</body></html>`;
                }

                // New type preserves our body; Reply type overwrites it
                msgComposeParams.type = Ci.nsIMsgCompType.New;
                msgComposeParams.format = Ci.nsIMsgCompFormat.HTML;
                msgComposeParams.composeFields = composeFields;

                const account = MailServices.accounts.findAccountForServer(folder.server);
                if (account) {
                  msgComposeParams.identity = account.defaultIdentity;
                }

                msgComposeService.OpenComposeWindowWithParams(null, msgComposeParams);

                return { success: true, message: "Reply window opened" };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            function trashMessage(messageId, folderPath) {
              try {
                const folder = MailServices.folderLookup.getFolderForURL(folderPath);
                if (!folder) {
                  return { error: `Folder not found: ${folderPath}` };
                }

                const db = folder.msgDatabase;
                if (!db) {
                  return { error: "Could not access folder database" };
                }

                let msgHdr = null;
                for (const hdr of db.enumerateMessages()) {
                  if (hdr.messageId === messageId) {
                    msgHdr = hdr;
                    break;
                  }
                }

                if (!msgHdr) {
                  return { error: `Message not found: ${messageId}` };
                }

                // Find the trash folder for this account
                const trashFolder = folder.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Trash);
                if (!trashFolder) {
                  return { error: "Could not find trash folder" };
                }

                // Move the message to trash using modern API
                MailServices.copy.copyMessages(
                  folder,
                  [msgHdr],
                  trashFolder,
                  true,  // isMove
                  null,  // listener
                  null,  // msgWindow
                  false  // allowUndo
                );

                return { success: true, message: "Message moved to trash" };
              } catch (e) {
                return { error: e.toString() };
              }
            }

            async function callTool(name, args) {
              switch (name) {
                case "searchMessages":
                  return searchMessages(args.query || "");
                case "getMessage":
                  return await getMessage(args.messageId, args.folderPath);
                case "getRawMessage":
                  return await getRawMessage(args.messageId, args.folderPath);
                case "searchContacts":
                  return searchContacts(args.query || "", args.addressBookId, args.limit);
                case "listAddressBooks":
                  return listAddressBooks();
                case "getContact":
                  return getContact(args.contactId, args.addressBookId);
                case "createContact":
                  return createContact(args);
                case "updateContact":
                  return updateContact(args);
                case "deleteContact":
                  return deleteContact(args.contactId, args.addressBookId);
                case "listCalendars":
                  return listCalendars();
                case "sendMail":
                  return composeMail(args.to, args.subject, args.body, args.cc, args.isHtml);
                case "sendMailDirect":
                  return await sendMailDirect(args.to, args.subject, args.body, args.cc, args.isHtml);
                case "replyToMessage":
                  return replyToMessage(args.messageId, args.folderPath, args.body, args.replyAll, args.isHtml);
                case "trashMessage":
                  return trashMessage(args.messageId, args.folderPath);
                case "getUnreadCount":
                  return getUnreadCount();
                case "listUnreadMessages":
                  return listUnreadMessages(args.account, args.limit);
                case "listMessages":
                  return listMessages(args.folderPath, args.account, args.limit, args.offset, args.unreadOnly);
                case "listFolders":
                  return listFolders(args.account);
                case "getCalendarEvents":
                  return await getCalendarEvents(args.calendarId, args.startDate, args.endDate, args.title, args.status, args.sort, args.limit);
                case "createCalendarEvent":
                  return await createCalendarEvent(args.title, args.startDate, args.endDate, args.calendarId, args.location, args.description, args.isAllDay, args.attendees);
                case "updateCalendarEvent":
                  return await updateCalendarEvent(args.eventId, args.calendarId, args.title, args.startDate, args.endDate, args.location, args.description);
                case "deleteCalendarEvent":
                  return await deleteCalendarEvent(args.eventId, args.calendarId);
                default:
                  throw new Error(`Unknown tool: ${name}`);
              }
            }

            /**
             * Write a JSON response. response.write() emits one byte per UTF-16
             * code unit, so anything outside ASCII would be truncated into
             * invalid UTF-8 (or into quotes and control characters that break
             * the JSON). Escape those code units as \uXXXX to keep the body
             * pure ASCII.
             */
            function writeUtf8Response(response, jsonData) {
              const json = JSON.stringify(jsonData).replace(
                /[\u0080-\uffff]/g,
                (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
              );
              response.write(json);
            }

            const server = new HttpServer();

            server.registerPathHandler("/", (req, res) => {
              res.processAsync();

              if (req.method !== "POST") {
                res.setStatusLine("1.1", 405, "Method Not Allowed");
                res.write("POST only");
                res.finish();
                return;
              }

              let message;
              try {
                message = JSON.parse(readRequestBody(req));
              } catch {
                res.setStatusLine("1.1", 400, "Bad Request");
                res.write("Invalid JSON");
                res.finish();
                return;
              }

              const { id, method, params } = message;

              (async () => {
                try {
                  let result;
                  switch (method) {
                    case "tools/list":
                      result = { tools };
                      break;
                    case "tools/call":
                      if (!params?.name) {
                        throw new Error("Missing tool name");
                      }
                      // Sanitize all string values in the result to remove control characters
                      const sanitizeStrings = (key, value) => {
                        if (typeof value === 'string') {
                          return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');
                        }
                        return value;
                      };
                      result = {
                        content: [{
                          type: "text",
                          text: JSON.stringify(await callTool(params.name, params.arguments || {}), sanitizeStrings, 2)
                        }]
                      };
                      break;
                    default:
                      res.setStatusLine("1.1", 404, "Not Found");
                      res.write(`Unknown method: ${method}`);
                      res.finish();
                      return;
                  }
                  res.setStatusLine("1.1", 200, "OK");
                  // charset=utf-8 is critical for proper emoji handling in responses
                  res.setHeader("Content-Type", "application/json; charset=utf-8", false);
                  writeUtf8Response(res, { jsonrpc: "2.0", id, result });
                } catch (e) {
                  res.setStatusLine("1.1", 200, "OK");
                  res.setHeader("Content-Type", "application/json; charset=utf-8", false);
                  writeUtf8Response(res, {
                    jsonrpc: "2.0",
                    id,
                    error: { code: -32000, message: e.toString() }
                  });
                }
                res.finish();
              })();
            });

            server.start(MCP_PORT);
            console.log(`Thunderbird MCP server listening on port ${MCP_PORT}`);
            return { success: true, port: MCP_PORT };
          } catch (e) {
            console.error("Failed to start MCP server:", e);
            return { success: false, error: e.toString() };
          }
        }
      }
    };
  }

  onShutdown(isAppShutdown) {
    if (isAppShutdown) return;
    resProto.setSubstitution("thunderbird-mcp", null);
    Services.obs.notifyObservers(null, "startupcache-invalidate");
  }
};
