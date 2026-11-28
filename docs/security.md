- Messages are never stored. Only a delivery log without personal data is kept (90 days).
- Sender IP addresses are hashed with a per-site random salt before counting, and the counters are deleted after two days.
- The Turnstile secret key is stored encrypted with `EMDASH_ENCRYPTION_KEY` and never shown in the admin.
- Every public input is validated on the server against the form definition; email header injection is prevented by stripping line breaks from subjects and addresses.
- Outbound network access is limited to `challenges.cloudflare.com`.

Report vulnerabilities privately to endbear.dev@gmail.com. Please do not open a public issue for security problems.
