FROM fedora:41

# Build tools
RUN dnf install -y \
  zip \
  rpm-build \
  python3 \
  curl

# Taskfile support
RUN sh -c "$(curl --location https://taskfile.dev/install.sh)" -- -d -b /usr/local/bin
