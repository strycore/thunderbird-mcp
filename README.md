# Thunderbird MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Thunderbird](https://img.shields.io/badge/Thunderbird-102%2B-0a84ff.svg)](https://www.thunderbird.net/)
[![MCP](https://img.shields.io/badge/MCP-compatible-green.svg)](https://modelcontextprotocol.io/)

> Inspired by [bb1/thunderbird-mcp](https://github.com/bb1/thunderbird-mcp). Rewritten from scratch with a bundled HTTP server, proper MIME decoding, and UTF-8 handling throughout.

An MCP server that lets you read email, search contacts, and draft replies in Thunderbird.

## How it works

```
MCP Client <--stdio--> mcp-bridge.cjs <--HTTP--> Thunderbird Extension
```

The Thunderbird extension runs a local HTTP server on port 8765. The Node.js bridge translates between MCP's stdio protocol and HTTP so MCP clients can talk to it.

## Setup

**1. Install the extension**

```bash
./scripts/build.sh
./scripts/install.sh
```

Restart Thunderbird.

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
| `searchContacts` | Look up contacts by name/email |
| `listAddressBooks` | List all address books |
| `getContact` | Get full contact details |
| `createContact` | Create a new contact |
| `updateContact` | Update a contact's fields |
| `deleteContact` | Delete a contact |
| `listCalendars` | List your calendars |
| `getCalendarEvents` | Query events within a date range |
| `getUnreadCount` | Get total unread count across all accounts |
| `sendMail` | Open a compose window with pre-filled content |
| `replyToMessage` | Open a reply with proper threading |

Compose tools open a window for you to review before sending. Nothing gets sent automatically.

## Security

The extension only listens on localhost, but any local process can access it while Thunderbird is running. Keep this in mind on shared machines.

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
./scripts/build.sh

# Install for development (pointer file - no rebuild needed)
./scripts/dev-install.sh

# Reload extension (stops TB, rebuilds if needed, restarts)
./scripts/reload.sh

# Test the HTTP API directly
curl -X POST http://localhost:8765 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Test the bridge
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp-bridge.cjs
```

**Development mode**: Use `dev-install.sh` to install the extension as a pointer file. Thunderbird reads directly from source, so you just restart TB to pick up changes (no rebuild/reinstall cycle).

**Production mode**: After changing extension code with a regular install, you'll need to remove it from Thunderbird, restart, reinstall, and restart again. Thunderbird caches aggressively.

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
└── scripts/
    ├── build.sh                # Build .xpi package
    ├── install.sh              # Install .xpi to profile
    ├── dev-install.sh          # Install as pointer (dev mode)
    └── reload.sh               # Restart TB and reload extension
```

## License

MIT. The bundled `httpd.sys.mjs` is from Mozilla and licensed under MPL-2.0.
