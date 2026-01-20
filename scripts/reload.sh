#!/bin/bash
# Rebuild extension and restart Thunderbird

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "Stopping Thunderbird..."
pkill -x thunderbird 2>/dev/null || true

# Wait for Thunderbird to fully exit
sleep 2

# Check if using dev mode (pointer file) or XPI mode
PROFILE_DIR=$(ls -d ~/.thunderbird/*.default-release 2>/dev/null | head -1)
EXTENSIONS_DIR="$PROFILE_DIR/extensions"
EXTENSION_ID="thunderbird-mcp@luthriel.dev"

if [[ -f "$EXTENSIONS_DIR/$EXTENSION_ID" ]]; then
    echo "Dev mode detected - no rebuild needed"
else
    echo "Rebuilding extension..."
    "$SCRIPT_DIR/build.sh"
    "$SCRIPT_DIR/install.sh"
fi

echo "Starting Thunderbird..."
nohup thunderbird > /dev/null 2>&1 &

echo "Waiting for extension to load..."
sleep 5

# Test if extension is responding
if curl -s -X POST http://localhost:8765 -H "Content-Type: application/json" \
   -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | grep -q "searchMessages"; then
    echo "Extension loaded successfully!"
else
    echo "Extension may still be loading, try testing in a few seconds..."
fi
