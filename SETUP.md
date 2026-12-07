# Deploy Stukit subscriptions

Stukit includes the website and a Node.js server. Use a host that supports Node.js 24 or later, HTTPS, and a persistent disk. Run one server instance against its SQLite database. GitHub can store the code. Deploy the app using the server so sign-in, the trial, and payments work.

## 1. Configure email sign-in

1. Create a Supabase project. Under Authentication, enable email sign-ups and confirm email ownership.
2. In the email templates, customize **Magic Link** and **Confirm signup** to send a code. Include `{{ .Token }}` in the email body.
3. Set up a custom SMTP sender for public signup. Supabase’s default mail service is for testing.
4. Put the project URL and a Supabase publishable key (or the legacy anon key) in the server’s `SUPABASE_URL` and `SUPABASE_ANON_KEY` environment variables.
5. Set `OWNER_EMAIL` to your own email address in the host’s environment settings. Sign in using the code emailed to that address on each device. Access is free for this verified account.

[Supabase email codes](https://supabase.com/docs/guides/auth/auth-email-passwordless#with-otp) · [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

## 2. Configure Stripe in a sandbox

1. Create a product named **Stukit Premium** and three separate recurring prices in **INR**. Use exactly ₹49 every week, ₹99 every month, and ₹299 every year. Each price must bill every one interval.
2. Copy the three `price_` IDs into `STRIPE_PRICE_WEEK`, `STRIPE_PRICE_MONTH`, and `STRIPE_PRICE_YEAR`. Put the sandbox secret key in `STRIPE_SECRET_KEY`.
3. Enable the Stripe customer portal and allow customers to cancel. Configure your renewal and failed-payment handling.
4. In Stripe Workbench, create a webhook endpoint at `https://YOUR-HOST/api/webhooks/stripe`. Subscribe to `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`, and `invoice.payment_failed`. Set `STRIPE_WEBHOOK_SECRET` to that endpoint’s signing secret.

[Stripe products and prices](https://docs.stripe.com/products-prices/manage-prices) · [Stripe webhooks](https://docs.stripe.com/webhooks) · [Stripe customer portal](https://docs.stripe.com/customer-management)

## 3. Start the server and verify it

1. Use `npm start` as the hosting start command.
2. Set `APP_ORIGIN` to the exact public HTTPS address, without a trailing slash. Set `STUKIT_DB_PATH` to a file on the persistent disk. The server reads the port from `PORT`.
3. Use the host’s private environment settings for all keys and the owner email. For a local configuration file, copy `.env.example` to `.env`, fill in the values, and use `node --env-file=.env server.mjs` behind your HTTPS proxy.
4. In the sandbox, confirm a new user gets seven days from their first verified sign-in and sees the same deadline on another device. Check that an expired user sees the plans and opens the selected checkout. Verify a successful test payment unlocks the tracker and that ended access locks it again. Sign in with the configured owner email to check free access.
5. When the account owner is eligible for live billing, create the same three live prices and live webhook, replace the matching environment values, and enable the live customer portal. For a user under 18, Stripe generally requires a legal guardian to own the account before it can accept charges. Availability and recurring payment methods vary by country.

[Stripe sandbox cards](https://docs.stripe.com/testing) · [Stripe age requirements](https://support.stripe.com/questions/age-requirement-to-create-a-stripe-account)

Study records and appearance are saved per account in the current browser. Subscription status is stored on the server. Records created on the old GitHub Pages address stay there. Users can export that history CSV from the old site.

For a private, no-charge design preview, start with `STUKIT_PREVIEW=1`. Open `/?preview=trial` to view trial status or `/?preview=locked` to view the paywall. Use production mode for a public launch.
