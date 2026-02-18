# Used as reference: https://src.fedoraproject.org/rpms/external-editor-revived/blob/rawhide/f/external-editor-revived.spec

%global extension_id thunderbird-mcp@luthriel.dev
%global thunderbird_app_id \{3550f703-e582-4d05-9a08-453d09bdfdc6\}
%global extensions_dir /usr/lib64/mozilla/extensions/%{thunderbird_app_id}

Name:           thunderbird-mcp
Version: 1.0.0
Release:        1%{?dist}
Summary:        MCP server extension for Thunderbird - AI assistant email access

License:        MIT
URL:            https://github.com/AugustDev/thunderbird-mcp
Source0:        %{name}-%{version}.tar.gz

BuildArch:      noarch
Requires:       thunderbird >= 102.0

%description
Thunderbird MCP is an MCP (Model Context Protocol) server that lets AI 
assistants read email, search contacts, query calendars, and draft replies 
in Thunderbird. The extension runs an HTTP server on localhost:8765 that 
MCP clients can connect to.

This package installs the extension system-wide so it's available to all
user profiles without manual installation.

%prep
%setup -q

%build
# Extension is pre-built as .xpi, nothing to compile

%install
# Install extension to distribution/extensions directory
install -d %{buildroot}%{extensions_dir}
install -m 644 dist/thunderbird-mcp.xpi %{buildroot}%{extensions_dir}/%{extension_id}.xpi

%files
%license LICENSE
%doc README.md
%{extensions_dir}/%{extension_id}.xpi

%changelog
* Tue Jan 28 2025 Mathieu <mathieu@luthriel.dev> - 0.1-1
- Initial RPM package
- System-wide installation for all Thunderbird profiles
