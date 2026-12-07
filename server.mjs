import { createServer } from "node:http";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const DAY = 24 * 60 * 60 * 1000;
const SESSION_AGE = 30 * DAY;
const TRIAL_AGE = 7 * DAY;
const PLANS = [
  { interval: "week", label: "Weekly", amount: 49 },
  { interval: "month", label: "Monthly", amount: 99 },
  { interval: "year", label: "Yearly", amount: 299 },
];
const cookieName = "__Host-stukit";
const actions = new Set(["/api/sign-in", "/api/verify", "/api/sign-out", "/api/checkout", "/api/billing"]);
const stripeEvents = new Set([
  "checkout.session.completed", "customer.subscription.created", "customer.subscription.updated",
  "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed",
  "invoice.paid", "invoice.payment_failed",
]);
const fileTypes = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"], [".png", "image/png"], [".webp", "image/webp"],
  [".woff2", "font/woff2"], [".zip", "application/zip"],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function emailAddress(input) {
  const value = typeof input === "string" ? input.trim().toLowerCase() : "";
  return value.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? value : "";
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function body(request, maxBytes = 8000) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new RequestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(buffer) {
  try {
    const data = JSON.parse(buffer);
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // The caller receives the same response for invalid JSON and invalid structure.
  }
  throw new RequestError(400, "Invalid request.");
}

function json(response, status, payload, headers = {}) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  response.end(JSON.stringify(payload));
}

function setCookie(value, maxAge = SESSION_AGE / 1000) {
  return `${cookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function sessionToken(request) {
  return (request.headers.cookie ?? "").match(/(?:^|;\s*)__Host-stukit=([\da-f]{64})(?:;|$)/)?.[1];
}

function openDatabase(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, trial_started INTEGER NOT NULL,
      stripe_customer TEXT UNIQUE, paid_until INTEGER NOT NULL DEFAULT 0,
      checkout_key TEXT, checkout_plan TEXT, checkout_session TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
  `);
  return db;
}

function file(response, path, method) {
  let content;
  try {
    content = readFileSync(join(directory, path));
  } catch {
    throw new RequestError(404, "Page not found.");
  }
  const suffix = path.slice(path.lastIndexOf("."));
  const headers = { "Content-Type": fileTypes.get(suffix), "Content-Length": content.length };
  if (suffix === ".zip") headers["Content-Disposition"] = `attachment; filename="${basename(path)}"`;
  response.writeHead(200, headers);
  response.end(method === "HEAD" ? undefined : content);
}

function checkStripeSignature(raw, signature, secret, now) {
  const fields = (signature ?? "").split(",").map(pair => pair.trim().split("="));
  const stamp = fields.find(([key]) => key === "t")?.[1];
  if (!/^\d+$/.test(stamp ?? "") || Math.abs(now / 1000 - Number(stamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${stamp}.`).update(raw).digest();
  return fields.some(([key, value]) => key === "v1" && /^[\da-f]{64}$/i.test(value ?? "") &&
    timingSafeEqual(expected, Buffer.from(value, "hex")));
}

export function createStukit(config, { now = Date.now, fetcher = fetch } = {}) {
  const preview = config.preview === true;
  const origin = config.origin;
  const ownerEmail = emailAddress(config.ownerEmail);
  const prices = config.prices ?? {};
  if (!preview && (
    !origin || !origin.startsWith("https://") || new URL(origin).origin !== origin ||
    !ownerEmail || !config.supabaseUrl?.startsWith("https://") || !config.supabaseKey ||
    !/^sk_(test|live)_/.test(config.stripeKey ?? "") || !config.stripeWebhookSecret?.startsWith("whsec_") ||
    PLANS.some(plan => !prices[plan.interval]?.startsWith("price_")) || new Set(Object.values(prices)).size !== PLANS.length
  )) {
    throw new Error("Set the Stukit environment values in SETUP.md before starting the membership server.");
  }
  const db = openDatabase(config.dbPath ?? ":memory:");
  const billingInProgress = new Set();
  const accountById = db.prepare("SELECT * FROM accounts WHERE id = ?");
  const accountByCustomer = db.prepare("SELECT * FROM accounts WHERE stripe_customer = ?");
  const accountBySession = db.prepare(`
    SELECT accounts.* FROM accounts JOIN sessions ON sessions.account_id = accounts.id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `);

  function currentAccount(request) {
    const token = sessionToken(request);
    return token ? accountBySession.get(hash(token), now()) : null;
  }

  function accessFor(account, previewState) {
    const base = { now: now(), plans: PLANS, preview };
    if (preview) {
      if (previewState === "locked") return { ...base, status: "locked", allowed: false };
      if (previewState === "trial") return { ...base, status: "trial", allowed: true, until: now() + TRIAL_AGE };
      return { ...base, status: "owner", allowed: true };
    }
    if (!account) return { ...base, status: "signed-out", allowed: false };
    const details = { ...base, scope: account.id, hasBilling: Boolean(account.stripe_customer) };
    if (account.email === ownerEmail) return { ...details, status: "owner", allowed: true };
    const trialEnd = account.trial_started + TRIAL_AGE;
    if (account.paid_until > base.now) {
      return { ...details, status: "paid", allowed: true, until: account.paid_until };
    }
    if (trialEnd > base.now) return { ...details, status: "trial", allowed: true, until: trialEnd };
    return { ...details, status: "locked", allowed: false };
  }

  async function supabase(path, content) {
    let response;
    try {
      response = await fetcher(new URL(`/auth/v1/${path}`, config.supabaseUrl), {
        method: "POST",
        headers: { apikey: config.supabaseKey, "Content-Type": "application/json" },
        body: JSON.stringify(content),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new RequestError(503, "Email sign-in is temporarily unavailable.");
    }
    if (response.status === 429) throw new RequestError(429, "Wait a minute before trying another code.");
    if (!response.ok) {
      if (path === "verify" && response.status < 500) throw new RequestError(400, "That code is invalid or expired.");
      throw new RequestError(503, "Email sign-in is temporarily unavailable.");
    }
    return response.json();
  }

  async function stripe(path, parameters, idempotencyKey) {
    let response;
    try {
      const headers = { Authorization: `Bearer ${config.stripeKey}`, "Stripe-Version": "2024-06-20" };
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      if (parameters) headers["Content-Type"] = "application/x-www-form-urlencoded";
      response = await fetcher(new URL(`/v1/${path}`, "https://api.stripe.com"), {
        method: parameters ? "POST" : "GET",
        headers,
        body: parameters ? new URLSearchParams(parameters) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new RequestError(502, "Billing is temporarily unavailable. Try again shortly.");
    }
    if (!response.ok) {
      console.error("Stripe request failed", path.split("?")[0].replace(/\/(?:cs|cus|price)_[^/]+/g, "/[id]"), response.status);
      throw new RequestError(502, "Billing is temporarily unavailable. Try again shortly.");
    }
    return response.json();
  }

  async function subscriptionsFor(customer) {
    const subscriptions = [];
    const query = new URLSearchParams({
      customer, status: "all", limit: "100", "expand[]": "data.latest_invoice",
    });
    let page;
    do {
      page = await stripe(`subscriptions?${query}`);
      subscriptions.push(...page.data);
      if (page.has_more) query.set("starting_after", page.data.at(-1).id);
    } while (page.has_more);
    return subscriptions.filter(subscription => subscription.items.data.some(item => Object.values(prices).includes(item.price.id)));
  }

  async function refreshBilling(account) {
    const subscriptions = await subscriptionsFor(account.stripe_customer);
    const paidUntil = subscriptions.reduce((end, subscription) => {
      const paid = subscription.status === "active" && subscription.latest_invoice?.status === "paid";
      return paid ? Math.max(end, subscription.current_period_end * 1000) : end;
    }, 0);
    db.prepare("UPDATE accounts SET paid_until = ? WHERE id = ?").run(paidUntil, account.id);
    return subscriptions;
  }

  async function withBillingLock(id, operation) {
    if (billingInProgress.has(id)) throw new RequestError(409, "A billing update is in progress. Try again shortly.");
    billingInProgress.add(id);
    try {
      return await operation();
    } finally {
      billingInProgress.delete(id);
    }
  }

  async function openCheckout(account, interval) {
    if (account.email === ownerEmail) throw new RequestError(403, "Your owner access is free.");
    if (now() < account.trial_started + TRIAL_AGE) throw new RequestError(403, "You can subscribe when your free trial ends.");
    const plan = PLANS.find(item => item.interval === interval);
    if (!plan) throw new RequestError(400, "Choose a weekly, monthly, or yearly plan.");

    const priceId = prices[interval];
    const price = await stripe(`prices/${encodeURIComponent(priceId)}`);
    if (!price.active || price.currency !== "inr" || price.unit_amount !== plan.amount * 100 ||
        price.recurring?.interval !== interval || price.recurring.interval_count !== 1) {
      throw new RequestError(503, "This plan’s checkout price needs to be configured.");
    }

    if (!account.stripe_customer) {
      const customer = await stripe("customers", {
        email: account.email, "metadata[stukit_account_id]": account.id,
      }, `stukit-customer-${hash(account.id)}`);
      db.prepare("UPDATE accounts SET stripe_customer = ? WHERE id = ?").run(customer.id, account.id);
      account = accountById.get(account.id);
    }
    const subscriptions = await refreshBilling(account);
    if (subscriptions.some(item => ["active", "trialing", "past_due", "incomplete", "paused", "unpaid"].includes(item.status))) {
      throw new RequestError(409, "An existing subscription is on this account. Open Manage subscription to update it.");
    }

    // Keep the attempt key while the create request is outstanding so a retry can recover its checkout.
    async function createCheckout(checkoutInterval, attempt) {
      const session = await stripe("checkout/sessions", {
        mode: "subscription", customer: account.stripe_customer, client_reference_id: account.id,
        "line_items[0][price]": prices[checkoutInterval], "line_items[0][quantity]": "1",
        "payment_method_types[0]": "card", success_url: `${origin}/?checkout=success`,
        cancel_url: `${origin}/?checkout=canceled`,
      }, `stukit-checkout-${attempt}`);
      db.prepare("UPDATE accounts SET checkout_session = ? WHERE id = ?").run(session.id, account.id);
      return session;
    }

    if (account.checkout_key) {
      const previous = account.checkout_session
        ? await stripe(`checkout/sessions/${encodeURIComponent(account.checkout_session)}`)
        : await createCheckout(account.checkout_plan, account.checkout_key);
      if (previous.status === "open") {
        if (interval === account.checkout_plan) return previous.url;
        await stripe(`checkout/sessions/${encodeURIComponent(previous.id)}/expire`, {});
      }
      if (previous.status === "complete") {
        const updated = await refreshBilling(account);
        if (!updated.length || updated.some(item => ["active", "trialing", "past_due", "incomplete", "paused", "unpaid"].includes(item.status))) {
          throw new RequestError(409, "Your existing payment is being processed. Check Manage subscription shortly.");
        }
      }
    }

    const attempt = randomUUID();
    db.prepare("UPDATE accounts SET checkout_key = ?, checkout_plan = ?, checkout_session = NULL WHERE id = ?")
      .run(attempt, interval, account.id);
    const session = await createCheckout(interval, attempt);
    return session.url;
  }

  async function webhook(request, response) {
    if (preview) throw new RequestError(404, "Page not found.");
    const raw = await body(request, 1_048_576);
    if (!checkStripeSignature(raw, request.headers["stripe-signature"], config.stripeWebhookSecret, now())) {
      throw new RequestError(400, "Invalid payment notification.");
    }
    const event = parseJson(raw);
    const customer = event.data?.object?.customer;
    if (stripeEvents.has(event.type) && event.livemode === config.stripeKey.startsWith("sk_live_") && typeof customer === "string") {
      const account = accountByCustomer.get(customer);
      if (account) await withBillingLock(account.id, () => refreshBilling(account));
    }
    json(response, 200, { received: true });
  }

  async function handle(request, response) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "same-origin");
    const framePolicy = preview ? "" : "; frame-ancestors 'none'";
    response.setHeader("Content-Security-Policy", `default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'${framePolicy}`);
    const url = new URL(request.url, "http://localhost");
    const path = url.pathname;
    const method = request.method;
    const previewState = url.searchParams.get("preview");

    if (method === "POST" && path === "/api/webhooks/stripe") return webhook(request, response);
    if (method === "GET" || method === "HEAD") {
      if (path === "/" || path === "/index.html") return file(response, "index.html", method);
      if (path === "/api/access") {
        let account = currentAccount(request);
        if (account?.stripe_customer && url.searchParams.get("checkout") === "success" && !accessFor(account).allowed) {
          try {
            await withBillingLock(account.id, () => refreshBilling(account));
            account = accountById.get(account.id);
          } catch (error) {
            if (!(error instanceof RequestError)) throw error;
          }
        }
        return json(response, 200, accessFor(account, previewState));
      }
      if (path === "/app.js") {
        if (!accessFor(currentAccount(request), previewState).allowed) throw new RequestError(403, "An active membership is required.");
        return file(response, "app.js", method);
      }
      if (path === "/membership.js" || path === "/styles.css" || /^\/assets\/[\w-]+\.(png|webp|woff2|js)$/.test(path)) {
        return file(response, path.slice(1), method);
      }
      if (preview && (path === "/publish/" || path === "/publish/stukit.zip" || path === "/publish/studyspace.zip")) {
        return file(response, path === "/publish/" ? "publish/index.html" : path.slice(1), method);
      }
    }

    if (method !== "POST" || !actions.has(path)) throw new RequestError(404, "Page not found.");
    if (preview) throw new RequestError(503, "Account changes and real payments are disabled in this preview.");
    if (request.headers.origin !== origin) throw new RequestError(403, "This request must come from Stukit.");
    const data = parseJson(await body(request));

    if (path === "/api/sign-in" || path === "/api/verify") {
      const email = emailAddress(data.email);
      if (!email) throw new RequestError(400, "Enter a valid email address.");
      if (path === "/api/sign-in") {
        await supabase("otp", { email, create_user: true });
        return json(response, 200, { sent: true });
      }

      if (!/^\d{6,10}$/.test(String(data.code))) throw new RequestError(400, "Enter the code from your email.");
      const result = await supabase("verify", { email, token: String(data.code), type: "email" });
      const user = result.user;
      if (!user?.id || emailAddress(user.email) !== email || !user.email_confirmed_at) {
        throw new RequestError(403, "Verify this email before signing in.");
      }
      db.prepare(`INSERT INTO accounts (id, email, trial_started) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET email = excluded.email`).run(user.id, email, now());
      const token = randomBytes(32).toString("hex");
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now());
      db.prepare("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)")
        .run(hash(token), user.id, now() + SESSION_AGE);
      return json(response, 200, { signedIn: true }, { "Set-Cookie": setCookie(token) });
    }

    if (path === "/api/sign-out") {
      const token = sessionToken(request);
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
      return json(response, 200, { signedOut: true }, { "Set-Cookie": setCookie("", 0) });
    }

    const account = currentAccount(request);
    if (!account) throw new RequestError(401, "Sign in first.");
    if (path === "/api/billing") {
      if (!account.stripe_customer) throw new RequestError(400, "This account has no Stripe billing profile yet.");
      const portal = await stripe("billing_portal/sessions", { customer: account.stripe_customer, return_url: `${origin}/` });
      return json(response, 200, { url: portal.url });
    }

    const checkoutUrl = await withBillingLock(account.id, () => openCheckout(accountById.get(account.id), data.plan));
    return json(response, 200, { url: checkoutUrl });
  }

  return createServer((request, response) => {
    handle(request, response).catch(error => {
      const known = error instanceof RequestError;
      if (!known) console.error("Unexpected Stukit server error", error.name);
      if (!response.headersSent) json(response, known ? error.status : 500, {
        error: known ? error.message : "Stukit encountered an error. Try again shortly.",
      });
    });
  }).on("close", () => db.close());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const preview = process.env.STUKIT_PREVIEW === "1";
  const server = createStukit({
    preview, origin: process.env.APP_ORIGIN, ownerEmail: process.env.OWNER_EMAIL,
    supabaseUrl: process.env.SUPABASE_URL, supabaseKey: process.env.SUPABASE_ANON_KEY,
    stripeKey: process.env.STRIPE_SECRET_KEY, stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    prices: { week: process.env.STRIPE_PRICE_WEEK, month: process.env.STRIPE_PRICE_MONTH, year: process.env.STRIPE_PRICE_YEAR },
    dbPath: preview ? ":memory:" : (process.env.STUKIT_DB_PATH || join(directory, "data", "stukit.sqlite")),
  });
  const port = Number(process.env.PORT || 3000);
  server.listen(port, "0.0.0.0", () => console.log(`Stukit listening on ${port} (${preview ? "preview" : "membership"})`));
}
