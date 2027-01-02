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
