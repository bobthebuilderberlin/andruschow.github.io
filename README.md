# andruschow.github.io
CV of Robert Andruschow

## PDF

The downloadable PDF is generated from the page with Google Chrome. The hook in
`.githooks` does this on every commit that changes the page.

- Enable it in a fresh clone with `yarn install`, or `git config core.hooksPath .githooks`
- Generate it by hand with `yarn pdf`
- Commit without a new PDF with `git commit --no-verify`

## Contact form

The form in `docs/index.html` (`docs/contact.js`) sends to the Cloudflare Worker in
`contact-worker/`, which checks the visitor with Turnstile and emails the message to
robert@andruschow.de. Nothing is stored. The form stays hidden until `data-sitekey` is set.

Set up once, in `contact-worker/`:

```sh
npx wrangler@4 login
# Adds records for cf-bounce.andruschow.de, the Google MX record stays as it is
npx wrangler@4 email sending enable andruschow.de
# Then click the link in the email from Cloudflare
npx wrangler@4 email routing addresses create robert@andruschow.de
# Prints the sitekey (for data-sitekey in docs/index.html) and the secret
npx wrangler@4 turnstile widget create andruschow-contact --domain andruschow.de --mode managed
npx wrangler@4 secret put TURNSTILE_SECRET
npx wrangler@4 deploy
```

After changes to the Worker, only the last command is needed. Don't enable Email
*Routing* for the domain, that would take over the incoming mail from Google.

Try it locally, without sending real emails: `cp .dev.vars.example .dev.vars`, then
`npx wrangler@4 dev` in `contact-worker/` and `yarn serve` in the main folder.
