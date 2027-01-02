### 0.2.0

Added: the delivery log and dashboard widget show a warning when deliveries keep failing (3+ of the latest 10 in 7 days, or the latest 3 all failed). Calculated from the existing log; nothing new is stored.

Added: consent text may include HTML such as links.

Added: the admin warns when a form has no email field, because replies then have no address to go to. The FAQ explains how to reply.

Fixed: line breaks never reach the Reply-To header of notification emails.

### 0.1.0

First release: multiple forms at their own URLs, 11 field types with validation presets, editable notification and auto-reply emails, Turnstile, honeypot and hourly limit, delivery log, admin in English and Japanese.
