%global extension_id thunderbird-mcp@luthriel.dev
%global tb_distribution_dir %{_libdir}/thunderbird/distribution

Name:           thunderbird-mcp
Version:        0.1.0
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
install -d %{buildroot}%{tb_distribution_dir}/extensions
install -m 644 dist/thunderbird-mcp.xpi %{buildroot}%{tb_distribution_dir}/extensions/%{extension_id}.xpi

# Install policies.json for automatic extension loading
install -d %{buildroot}%{tb_distribution_dir}
cat > %{buildroot}%{tb_distribution_dir}/policies.json << 'EOF'
{
  "policies": {
    "Extensions": {
      "Install": [
        "%{tb_distribution_dir}/extensions/%{extension_id}.xpi"
      ]
    }
  }
}
EOF

%files
%license LICENSE
%doc README.md
%{tb_distribution_dir}/extensions/%{extension_id}.xpi
%config(noreplace) %{tb_distribution_dir}/policies.json

%changelog
* Tue Jan 28 2025 Mathieu <mathieu@luthriel.dev> - 0.1-1
- Initial RPM package
- System-wide installation for all Thunderbird profiles
