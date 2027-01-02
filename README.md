# Contact Mail

A sandboxed [EmDash](https://emdashcms.com) plugin for contact forms that **email you and store nothing**.

[日本語の README](./README.ja.md)

Contact Mail sends contact-form messages straight to your inbox and **never stores them on your site**. Names, email addresses and message bodies are not written to the database; only a delivery log (time, form, result, character count) is kept for 90 days.

- **Several forms**, each at its own URL (for example `/contact` and `/work/apply`)
- **11 field types** (text, email, phone, URL, number, date, dropdown, radio, checkboxes, consent; consent text may include HTML links) with validation presets, checked in the browser and again on the server
- **Input → review → sent** flow
- **Editable emails**: the notification to you and an optional auto-reply, with placeholders such as `{{name}}` and `{{all_fields}}`
- **Spam protection**: Cloudflare Turnstile, a honeypot field and an hourly limit per sender (IP addresses are hashed, never stored)
- **Admin in English and Japanese**; each public form can be English or Japanese

If an email cannot be sent, nothing is saved and the sender is told it did not go through.

## Install

1. **Set up email delivery** for your EmDash site (Settings → Email, for example SMTP). Contact Mail sends through it.
2. **Create Cloudflare Turnstile keys** in the Cloudflare dashboard (Turnstile → Add widget) for your site's domain.
3. **Install Contact Mail** from the registry and approve its access (send email; call `challenges.cloudflare.com` to verify Turnstile; public routes for the form).
4. **Add the form pages to your site** — one package, one line:

   ```sh
   npm install emdash-contact-mail
   ```

   ```js
   // astro.config.mjs
   import contactMail from "emdash-contact-mail/astro";

   integrations: [emdash({ /* … */ }), contactMail({ layout: "./src/layouts/Base.astro" })],
   ```

   A sandboxed plugin cannot add pages, so this small Astro integration does it. `layout` is optional: your layout receives `title`, `description` and `lang` and renders `<slot />`. The plugin ID is found automatically. Forms take priority over other pages at the same URL. Restyle with the `--cm-*` CSS variables.
5. Open **Contact Mail → Settings** in the admin sidebar and enter the recipient address and both Turnstile keys.
6. Open **Contact Mail → Forms**, adjust the first form (it lives at `/contact`) and visit the page.

When every line under "Setup status" on the Settings page shows ✅, you are ready.

### Without the registry (from source)

```sh
npm install emdash-contact-mail
```

```js
// astro.config.mjs
import contactMail from "emdash-contact-mail";            // the plugin
import contactMailPages from "emdash-contact-mail/astro"; // the pages

integrations: [
	emdash({ sandboxed: [contactMail], sandboxRunner: "@emdash-cms/sandbox-workerd/sandbox" }),
	contactMailPages({ layout: "./src/layouts/Base.astro" }),
],
```

### Your own page instead

Turn the automatic pages off by not adding the integration, then render the form yourself:

```astro
---
import ContactMailForm from "emdash-contact-mail/astro/ContactMailForm.astro";
import { loadContactForm } from "emdash-contact-mail/astro/runtime";
const loaded = await loadContactForm(Astro.locals, Astro.url, "/contact");
---
{loaded && <ContactMailForm config={loaded.config} api={loaded.api} />}
```

## Admin

The sidebar gets a **Contact Mail** folder:

| Page | What it does |
|---|---|
| Forms | List, add, duplicate and delete forms. Each form has tabs for basics (URL, language, recipient, on/off), fields, wording, the notification email and the auto-reply. |
| Delivery log | The latest 50 deliveries. The dashboard widget shows the latest 10. |
| Settings | Recipient, Turnstile keys and the hourly limit, shared by every form. |

Email placeholders: `{{form_name}}`, `{{all_fields}}`, and `{{<field key>}}` for any field.

## Public routes

| Route | Purpose |
|---|---|
| `GET /_emdash/api/plugins/<id>/paths` | URLs of the forms that accept messages |
| `GET /_emdash/api/plugins/<id>/config?path=/contact` | The form at that URL (fields, wording, messages, Turnstile site key) |
| `POST /_emdash/api/plugins/<id>/send` | `{ form, values, token, _hp }` — validates, verifies Turnstile and sends |

## FAQ

**How do I reply to a message?**
The notification email's Reply-To is, by default, the form's email field, so pressing "Reply" in your mail app answers the sender.
You can change the field in Form → Notification email → "Field to use as Reply-To".
A form without an email field can't set Reply-To; add an email field in the Fields tab.

**Is anything stored?**
Only a delivery log: time, form name, result, failure reason and the number of characters entered. It is deleted after 90 days. The failure warning in the delivery log is calculated from this log only; nothing new is stored. A salted hash of the sender's IP address is kept for up to two days for the hourly limit.

**What happens if the email fails?**
Nothing is saved. The sender sees an error asking them to try again later, and the log records the failure. If 3 or more of the latest 10 deliveries in the past 7 days failed, or the latest 3 all failed, the delivery log and dashboard widget show a warning (spam-trap and hourly-limit entries are not counted).

**Can someone abuse the auto-reply?**
The auto-reply goes to the address typed into the form, so it could be pointed at someone else. Turnstile and the hourly limit apply, and we recommend keeping free-text fields out of the auto-reply body.

**The "Plugin pages" button in the plugin list shows an error.**
This is an EmDash 1.6 issue: that button opens the plugin without a page name. Use the Contact Mail entries in the sidebar instead.

**Why does the browser Back button leave the forms screen?**
Admin screens built with Block Kit do not change the URL as you move between them. Use the back buttons at the top of each screen.

## Security

- Messages are never stored. Only a delivery log without personal data is kept (90 days).
- Sender IP addresses are hashed with a per-site random salt before counting, and the counters are deleted after two days.
- The Turnstile secret key is stored encrypted with `EMDASH_ENCRYPTION_KEY` and never shown in the admin.
- Every public input is validated on the server against the form definition; email header injection is prevented by stripping line breaks from subjects and addresses.
- Outbound network access is limited to `challenges.cloudflare.com`.

Report vulnerabilities privately to endbear.dev@gmail.com. Please do not open a public issue for security problems.

## Develop

```sh
npm install
npm run validate
npm run typecheck
npm run test     # runs through EmDash's production sandbox wrapper
npm run build    # builds dist/ (the sandboxed plugin); astro/ ships as source
```

Wording lives in `src/i18n.ts` (one dictionary per language). To add a language, add a dictionary with the same keys and register it in `LANGS`.

## Publish

The plugin goes to the EmDash registry, the Astro integration to npm (same package):

```sh
npm run registry:login -- your-handle.example.com
npm run registry:publish   # EmDash registry
npm publish                # npm (emdash-contact-mail)
```

Bump `version` in `package.json` for every release, and always when `capabilities`, `allowedHosts` or `storage` change.

## License

MIT
