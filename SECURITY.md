# Security policy

## Reporting a vulnerability

Please don't report security problems in public issues, pull requests or discussions. Report them privately instead:

- **Preferred:** [report a vulnerability](https://github.com/Supertext/Supertext-Webflow-Translation/security/advisories/new) through GitHub's private vulnerability reporting.
- **Or by email:** support@supertext.com, with "Security" in the subject.

Please include what you found, the steps to reproduce it, the affected version and the impact you see. We'll confirm that we received it, keep you posted while we work on a fix and credit you in the release notes if you like.

## How fast we fix

Time frames from a confirmed report, or from a published advisory for a dependency or base image this app uses (OWASP ASVS V15.1.1):

| Severity (CVSS) | Fixed and deployed within |
| --- | --- |
| Critical (9.0–10) | 7 days |
| High (7.0–8.9) | 30 days |
| Medium (4.0–6.9) | 90 days |
| Low (0.1–3.9) | with the next release |

Dependabot proposes dependency and base image updates weekly; a monthly security check reviews what is still open. If a fix has to wait for an upstream release (the platform's SDK or framework), the advisory is noted in `docs/DEVELOPER.md` with the reason until it is fixed.

## Supported versions

Security fixes go into the latest release and `main`. Please check that the problem still exists there before reporting.

This policy covers the code in this repository. For the Supertext service itself (supertext.com, the Supertext API), use the same contacts.
