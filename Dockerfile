FROM fedora:41

# Build tools
RUN dnf install -y \
  zip \
  rpm-build \
  python3

# Taskfile support
RUN curl -1sLf 'https://dl.cloudsmith.io/public/task/task/setup.rpm.sh' | bash
RUN dnf install -y task
