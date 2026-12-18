# Security policy

## Reporting a vulnerability

Please do not report a vulnerability in a public issue. Report it privately through GitHub instead: open the repository's [Security tab](https://github.com/zenineasa/Konjugate/security) and choose **Report a vulnerability**. Only the maintainer can read the report.

Say what is affected (the version, the platform and the part of Konjugate), how to reproduce it and what an attacker could do with it. A proof of concept helps but is not required.

## What happens next

- You get a first reply within 14 days, usually much sooner.
- The maintainer confirms the problem or explains why it is not one, and keeps you informed while a fix is made.
- A confirmed vulnerability is fixed in a release, aimed at within 60 days of the report. The release notes name it, and a GitHub security advisory describes it, crediting you unless you prefer not to be named.
- Please keep the report private until the fixed release is out.

## Supported versions

Security fixes go into the latest release. Update to it to receive them; older releases are not patched.

## Scope

This policy covers the code in this repository: the app, the engine and the web edition. Add-ons and toolboxes in their own repositories have their own maintainers; report a problem in one of them to its repository. Where Konjugate uses cryptography, and how, is described in [Post-quantum cryptography](docs/postQuantum.md).
