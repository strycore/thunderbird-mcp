# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Thunderbird MCP is an MCP (Model Context Protocol) server that lets AI assistants read email, search contacts, query calendars, and draft replies in Thunderbird. It consists of two parts:
- A Thunderbird WebExtension that runs an HTTP server on localhost:8765
- A Node.js bridge (`mcp-bridge.cjs`) that translates between MCP's stdio protocol and HTTP

## Build and Install

Requires Node.js 18+.

```bash
# Build the extension (creates dist/thunderbird-mcp.xpi)
./scripts/build.sh

# Install to Thunderbird profile (auto-builds if needed)
./scripts/install.sh

# Restart Thunderbird after install
```

After changing extension code, you must remove the extension from Thunderbird, restart, reinstall, and restart again. Thunderbird caches aggressively.

Extension ID for manual management: `thunderbird-mcp@luthriel.dev`

## Testing

```bash
# Test HTTP API directly (requires Thunderbird running with extension)
curl -X POST http://localhost:8765 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Test the bridge
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node mcp-bridge.cjs
```

## Architecture

```
MCP Client <--stdio--> mcp-bridge.cjs <--HTTP--> Thunderbird Extension (port 8765)
```

**mcp-bridge.cjs**: Handles MCP protocol initialization locally (`initialize`, `notifications/*`), forwards other requests (like `tools/list`, `tools/call`) to Thunderbird via HTTP. Includes JSON sanitization for email bodies that contain control characters.

**extension/mcp_server/api.js**: The core implementation. Defines all MCP tools and their handlers. Uses Thunderbird's internal APIs:
- `MailServices` for email/contacts access
- `cal` module for calendar (imported dynamically, may not be available)
- Mozilla's `httpd.sys.mjs` for the HTTP server

**extension/background.js**: Entry point that starts the MCP server on extension load.

## Key Implementation Details

- **MIME decoding**: Use `mime2Decoded*` properties (e.g., `msgHdr.mime2DecodedSubject`) for searching/displaying, not raw headers which contain encoded strings like `=?UTF-8?Q?...?=`
- **UTF-8 handling**: Must specify `{ charset: "UTF-8" }` when reading request bodies via `NetUtil`, and set `Content-Type: application/json; charset=utf-8` on responses
- **HTML compose**: Non-ASCII characters (emojis) must be encoded as HTML entities (`&#...;`) for compose windows
- **Reply threading**: Uses `nsIMsgCompType.New` instead of `Reply` to preserve custom body content; sets `References` header manually for threading
- **JSON sanitization**: Email bodies may contain control characters (BEL, etc.) that break JSON; both the bridge and extension strip these

## MCP Tools

| Tool | Purpose |
|------|---------|
| `searchMessages` | Find emails by subject/sender/recipient |
| `getMessage` | Read full email content by ID |
| `searchContacts` | Look up contacts by name/email |
| `listCalendars` | List available calendars |
| `getCalendarEvents` | Query events within a date range |
| `sendMail` | Open compose window (user reviews before sending) |
| `replyToMessage` | Open reply compose with threading |
| `getUnreadCount` | Total unread count across accounts |

## Known Limitations

- IMAP folder databases can be stale until clicked in Thunderbird UI
- Replies don't include quoted original message (workaround for Thunderbird behavior)
- Calendar module may not be available in all Thunderbird configurations

## Future Improvements

- **Direct HTTP MCP support**: Implement full MCP protocol in the extension (including `initialize` and `notifications/*` handlers) so clients can connect directly to `http://localhost:8765` without needing the bridge. This would eliminate the Node.js dependency and simplify configuration.
