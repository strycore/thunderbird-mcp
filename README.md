# Thunderbird MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Thunderbird](https://img.shields.io/badge/Thunderbird-102%2B-0a84ff.svg)](https://www.thunderbird.net/)
[![MCP](https://img.shields.io/badge/MCP-compatible-green.svg)](https://modelcontextprotocol.io/)

> Inspired by [bb1/thunderbird-mcp](https://github.com/bb1/thunderbird-mcp). Rewritten from scratch with a bundled HTTP server, proper MIME decoding, and UTF-8 handling throughout.

An MCP server that lets you read, search, send and trash email, manage contacts, and manage calendar events in Thunderbird.

## How it works

```
MCP Client <--stdio--> mcp-bridge.cjs <--HTTP--> Thunderbird Extension
```

The Thunderbird extension runs a local HTTP server on port 8765. The Node.js bridge translates between MCP's stdio protocol and HTTP so MCP clients can talk to it.

## Requirements

- Thunderbird 102 or later
- Node.js 18 or later (runs the bridge)
- [Task](https://taskfile.dev/installation/) and `zip` (build and install the extension)

Only needed for packaging: Docker, or `rpmbuild` to build the RPM without Docker.

## Setup

**1. Install the extension**

```bash
git clone https://github.com/strycore/thunderbird-mcp.git
cd thunderbird-mcp
task install
```

This builds `dist/thunderbird-mcp.xpi` and copies it into your default Thunderbird profile (`~/.thunderbird/*.default-release`). Restart Thunderbird.

Without Task, build the `.xpi` by zipping the contents of `extension/` and install it from Tools → Add-ons and Themes → gear menu → Install Add-on From File.

On Fedora-based systems you can instead build and install the RPM, which makes the extension available to every profile on the machine:

```bash
task docker:run TARGET=dist:all
sudo dnf install dist/rpm/thunderbird-mcp-*.noarch.rpm
```

The RPM only contains the extension. You still need `mcp-bridge.cjs` from this repository for step 2.

**2. Configure your MCP client**

Example for `~/.claude.json`:

```json
{
  "mcpServers": {
    "thunderbird-mail": {
      "command": "node",
      "args": ["/path/to/thunderbird-mcp/mcp-bridge.cjs"]
    }
  }
}
```

## What you can do

| Tool | What it does |
|------|--------------|
| `searchMessages` | Find emails by subject, sender, or recipient |
| `getMessage` | Read full email content |
| `getRawMessage` | Get the original RFC822 source of a message, base64-encoded (can be saved as `.eml`) |
| `listFolders` | List all mail folders with total and unread counts |
| `listMessages` | List messages in a folder or the inbox, newest first, with pagination |
| `listUnreadMessages` | List unread messages, optionally filtered by account |
| `getUnreadCount` | Get total unread count across all accounts |
| `trashMessage` | Move a message to the trash folder |
| `sendMail` | Open a compose window with pre-filled content |
| `sendMailDirect` | Send an email immediately, without review |
| `replyToMessage` | Open a reply with proper threading |
| `searchContacts` | Look up contacts by name/email |
| `listAddressBooks` | List all address books |
| `getContact` | Get full contact details |
| `createContact` | Create a new contact |
| `updateContact` | Update a contact's fields |
| `deleteContact` | Delete a contact |
| `listCalendars` | List your calendars |
| `getCalendarEvents` | Query events within a date range, with title, status and sort filters; includes attendees |
| `createCalendarEvent` | Create a calendar event, optionally with attendees |
| `updateCalendarEvent` | Update an existing calendar event |
| `deleteCalendarEvent` | Delete a calendar event |

`sendMail` and `replyToMessage` open a compose window for you to review before sending. `sendMailDirect` does not: the compose window opens briefly and the message is sent without confirmation.

## Security

The extension only listens on localhost (port 8765), but there is no authentication: any local process can access it while Thunderbird is running. That includes sending email with `sendMailDirect`, trashing messages, and deleting contacts and calendar events. Keep this in mind on shared machines.

## Troubleshooting

**Extension not loading?**
Check Tools → Add-ons and Themes. For errors: Tools → Developer Tools → Error Console.

**Connection refused?**
Make sure Thunderbird is running and the extension is enabled.

**Can't find recent emails?**
IMAP folders can be stale. Click on the folder in Thunderbird to sync, or right-click → Properties → Repair Folder.

## Development

```bash
# Build the extension
task build

# Install for development (pointer file - no rebuild needed)
task install:dev

# Reload extension (stops TB, rebuilds if needed, restarts)
task reload

# Test the HTTP API directly
curl -X POST http://localhost:8765 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Test the bridge
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp-bridge.cjs
```

**Development mode**: Use `task install:dev` to install the extension as a pointer file. Thunderbird reads directly from source, so you just restart TB to pick up changes (no rebuild/reinstall cycle).

Run `task --list` to see every task.

**Production mode**: After changing extension code with a regular install, you'll need to remove it from Thunderbird, restart, reinstall, and restart again. Thunderbird caches aggressively.

## Packaging and releases

```bash
# Check the extension manifest
task test

# Build the .xpi and the RPM inside the Fedora build container
task docker:run TARGET=dist:all
```

Output goes to `dist/thunderbird-mcp.xpi` and `dist/rpm/`.

Commits follow [Conventional Commits](https://www.conventionalcommits.org/). The Test workflow runs on every push. The Release workflow is started manually from GitHub Actions: it runs semantic-release, which picks the next version from the commit messages, updates `CHANGELOG.md` and the version in `package.json`, `extension/manifest.json` and the RPM spec, and attaches the `.xpi` and RPM to a GitHub release.

## Known issues

- Replies don't include the quoted original message (Thunderbird limitation workaround)
- IMAP folder databases can be stale until you click on them
- Email bodies with weird control characters get sanitized to avoid breaking JSON
- Calendar module may not be available in all Thunderbird configurations

## Implementation notes

- **MIME decoding**: Use `mime2Decoded*` properties (e.g., `msgHdr.mime2DecodedSubject`) for searching/displaying, not raw headers which contain encoded strings like `=?UTF-8?Q?...?=`
- **UTF-8 handling**: Must specify `{ charset: "UTF-8" }` when reading request bodies via `NetUtil`, and set `Content-Type: application/json; charset=utf-8` on responses
- **HTML compose**: Non-ASCII characters (emojis) must be encoded as HTML entities (`&#...;`) for compose windows
- **Reply threading**: Uses `nsIMsgCompType.New` instead of `Reply` to preserve custom body content; sets `References` header manually for threading
- **JSON sanitization**: Email bodies may contain control characters (BEL, etc.) that break JSON; both the bridge and extension strip these

## Project structure

```
thunderbird-mcp/
├── mcp-bridge.cjs              # stdio-to-HTTP bridge
├── extension/
│   ├── manifest.json
│   ├── background.js           # Extension entry point
│   ├── httpd.sys.mjs           # Mozilla's HTTP server lib
│   └── mcp_server/
│       ├── api.js              # The actual MCP implementation
│       └── schema.json
├── pkg/rpm/                    # RPM spec
├── Dockerfile                  # Build environment for CI and packaging
└── Taskfile.yml                # build, install, install:dev, reload, dist
```

## License

MIT. The bundled `httpd.sys.mjs` is from Mozilla and licensed under MPL-2.0.
