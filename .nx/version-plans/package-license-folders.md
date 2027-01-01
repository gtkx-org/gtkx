---
__default__: patch
---

A Debian package or an RPM with its own `packageName` now installs its license files under that name, such as `/usr/share/doc/<packageName>/copyright`. A license file that `deploy.extraFiles` installs there replaces the generated one.
