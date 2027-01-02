Contact Mail sends contact-form messages straight to your inbox and **never stores them on your site**. Names, email addresses and message bodies are not written to the database; only a delivery log (time, form, result, character count) is kept for 90 days.

- **Several forms**, each at its own URL (for example `/contact` and `/work/apply`)
- **11 field types** (text, email, phone, URL, number, date, dropdown, radio, checkboxes, consent; consent text may include HTML links) with validation presets, checked in the browser and again on the server
- **Input → review → sent** flow
- **Editable emails**: the notification to you and an optional auto-reply, with placeholders such as `{{name}}` and `{{all_fields}}`
- **Spam protection**: Cloudflare Turnstile, a honeypot field and an hourly limit per sender (IP addresses are hashed, never stored)
- **Admin in English and Japanese**; each public form can be English or Japanese

If an email cannot be sent, nothing is saved and the sender is told it did not go through.
