**Is anything stored?**
Only a delivery log: time, form name, result, failure reason and the number of characters entered. It is deleted after 90 days. A salted hash of the sender's IP address is kept for up to two days for the hourly limit.

**What happens if the email fails?**
Nothing is saved. The sender sees an error asking them to try again later, and the log records the failure.

**Can someone abuse the auto-reply?**
The auto-reply goes to the address typed into the form, so it could be pointed at someone else. Turnstile and the hourly limit apply, and we recommend keeping free-text fields out of the auto-reply body.

**The "Plugin pages" button in the plugin list shows an error.**
This is an EmDash 1.6 issue: that button opens the plugin without a page name. Use the Contact Mail entries in the sidebar instead.

**Why does the browser Back button leave the forms screen?**
Admin screens built with Block Kit do not change the URL as you move between them. Use the back buttons at the top of each screen.

**How do I reply to a message?**
The notification email's Reply-To is, by default, the form's email field, so pressing "Reply" in your mail app answers the sender.
You can change the field in Form → Notification email → "Field to use as Reply-To".
A form without an email field can't set Reply-To; add an email field in the Fields tab.
