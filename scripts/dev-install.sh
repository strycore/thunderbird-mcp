#!/bin/bash
# Install extension in development mode (pointer file)
# Thunderbird reads directly from source - just restart TB to pick up changes

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
EXTENSION_DIR="$PROJECT_DIR/extension"
EXTENSION_ID="thunderbird-mcp@luthriel.dev"

# Find Thunderbird profile directory
find_profile() {
    local profiles_dir="$HOME/.thunderbird"
    local profile=$(ls -d "$profiles_dir"/*.default-release 2>/dev/null | head -1)
    if [[ -z "$profile" ]]; then
        profile=$(ls -d "$profiles_dir"/*.default 2>/dev/null | head -1)
    fi
    echo "$profile"
}

PROFILE_DIR=$(find_profile)
EXTENSIONS_DIR="$PROFILE_DIR/extensions"

mkdir -p "$EXTENSIONS_DIR"

# Remove XPI if exists, create pointer file instead
rm -f "$EXTENSIONS_DIR/$EXTENSION_ID.xpi"
echo "$EXTENSION_DIR" > "$EXTENSIONS_DIR/$EXTENSION_ID"

echo "Development mode installed!"
echo "Extension points to: $EXTENSION_DIR"
echo ""
echo "Restart Thunderbird to pick up changes."
