"use strict";

(() => {
  const entry = document.querySelector("#membership-entry");
  const dialog = document.querySelector("#membership-dialog");
  const query = new URLSearchParams(location.search);
  const previewQuery = query.get("preview");
  const accessQuery = new URLSearchParams();
  if (previewQuery) accessQuery.set("preview", previewQuery);
  if (query.get("checkout") === "success") accessQuery.set("checkout", "success");
  const accessUrl = `/api/access?${accessQuery}`;
  const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const escape = value => String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
  let access;
  let address = "";
  let deadline;
  let refreshing = false;

  async function request(path, payload) {
    const signal = AbortSignal.timeout(payload === undefined ? 12_000 : 45_000);
    const response = await fetch(path, payload === undefined ? { cache: "no-store", signal } : {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Try again in a moment.");
    return data;
  }

  function brand() {
    return '<a class="brand membership-brand" href="/"><img class="brand-mark" src="/assets/favicon.png" width="37" height="37" alt=""><span class="brand-text">Stu<span>kit</span></span></a>';
  }

  function statusMessage() {
    if (access.status === "owner") return "Owner access is free on any device you sign in on.";
    if (access.status === "trial") return `Your free trial ends ${date.format(access.until)}. You can choose a paid plan after that.`;
    if (access.status === "paid") return `Your membership is paid through ${date.format(access.until)}.`;
    return "Choose a plan to unlock your checklists, study timer, progress, and history.";
  }

  function plans() {
    const canSubscribe = access.status === "locked";
    return `<div class="membership-plans">
      ${access.plans.map(plan => `<div class="membership-plan surface">
        <h3>${escape(plan.label)}</h3><strong>${price.format(plan.amount)}</strong>
        <p>per ${escape(plan.interval)}</p>
        ${canSubscribe ? `<button class="button primary" type="button" data-membership="buy" data-plan="${escape(plan.interval)}">Choose ${escape(plan.label.toLowerCase())}</button>` : ""}
      </div>`).join("")}
    </div>
    <p class="membership-note">Plans renew automatically until canceled. Manage your subscription in billing.</p>
    ${access.preview ? '<p class="membership-note">Preview mode. Real payments are disabled.</p>' : ""}`;
  }

  function accountButtons() {
    if (access.preview) return '<a class="button text-button" href="/">Back to owner preview</a>';
    return `${access.hasBilling ? '<button class="button" type="button" data-membership="manage">Manage subscription</button>' : ""}
      <button class="button text-button" type="button" data-membership="sign-out">Sign out</button>`;
  }

  function showEntry() {
    if (access.status === "signed-out") {
      entry.innerHTML = `${brand()}<article class="surface membership-panel">
        <h1>${address ? "Check your email" : "Sign in to Stukit"}</h1>
        <p>${address ? `Enter the one-time code for <strong>${escape(address)}</strong>.`
          : "Start with seven free days. Returning members can sign in on any device."}</p>
        <form class="dialog-form" id="sign-in-form">
          ${address ? `<label class="form-field"><span>Email code</span>
            <input class="field" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}" required></label>`
            : `<label class="form-field"><span>Email address</span>
            <input class="field" name="email" type="email" autocomplete="email" maxlength="254" required></label>`}
          <div class="membership-actions"><button class="button primary" type="submit">${address ? "Verify and sign in" : "Send sign-in code"}</button>
          ${address ? '<button class="button text-button" type="button" data-membership="different-email">Use a different email</button>' : ""}</div>
        </form><p class="membership-status" role="status"></p>
      </article>`;
      return;
    }
    entry.innerHTML = `${brand()}<article class="surface membership-panel membership-wide">
      <div class="membership-icon"><i data-lucide="lock-keyhole" aria-hidden="true"></i></div>
      <h1>Your seven-day trial has ended</h1>
      <p>${statusMessage()}</p>
      ${plans()}<div class="membership-actions">${accountButtons()}</div><p class="membership-status" role="status"></p>
    </article>`;
    window.lucide.createIcons();
  }

  function showPlans() {
    dialog.innerHTML = `<div class="dialog-head"><h2 id="membership-title">Stukit Premium</h2>
      <button class="icon-button ghost" type="button" data-membership="close" aria-label="Close subscription window"><i data-lucide="x" aria-hidden="true"></i></button></div>
      <p class="dialog-description">${statusMessage()}</p>
      ${plans()}<div class="membership-actions">${access.preview ? '<a class="button text-button" href="/?preview=locked">Preview the trial lock</a>' : accountButtons()}</div>
      <p class="membership-status" role="status"></p>`;
    window.lucide.createIcons();
    dialog.showModal();
  }

  function report(message) {
    const container = dialog.open ? dialog : entry;
    const status = container.querySelector(".membership-status");
    if (status) status.textContent = message;
  }

  function setDeadline() {
    clearTimeout(deadline);
    if (!access.allowed || !access.until || access.preview) return;
    const timeLeft = Math.min(2_147_000_000, Math.max(100, access.until - access.now));
    deadline = setTimeout(() => refreshAccess(true), timeLeft);
  }

  async function refreshAccess(reachedDeadline = false) {
    if (refreshing) {
      if (reachedDeadline) deadline = setTimeout(() => refreshAccess(true), 200);
      return;
    }
    refreshing = true;
    try {
      const updated = await request(accessUrl);
      if (updated.allowed !== access.allowed || updated.scope !== access.scope) {
        location.reload();
        return;
      }
      access = updated;
      setDeadline();
    } catch {
      if (reachedDeadline) location.reload();
    } finally {
      refreshing = false;
    }
  }

  document.addEventListener("submit", async event => {
    if (event.target.id !== "sign-in-form") return;
    event.preventDefault();
    const submit = event.submitter;
    const fields = new FormData(event.target);
    submit.disabled = true;
    report("");
    try {
      if (address) {
        await request("/api/verify", { email: address, code: fields.get("code") });
        location.replace("/");
      } else {
        const email = String(fields.get("email")).trim();
        await request("/api/sign-in", { email });
        address = email;
        showEntry();
        entry.querySelector('[name="code"]').focus();
      }
    } catch (error) {
      report(error.message);
    } finally {
      submit.disabled = false;
    }
  });

  document.addEventListener("click", async event => {
    const button = event.target.closest("[data-membership]");
    if (!button) return;
    const action = button.dataset.membership;
    if (action === "show") return showPlans();
    if (action === "close") return dialog.close();
    if (action === "different-email") {
      address = "";
      showEntry();
      entry.querySelector('[name="email"]').focus();
      return;
    }
    if (access.preview) return report("Real checkout is disabled in this preview.");
    if (!["buy", "manage", "sign-out"].includes(action)) return;

    button.disabled = true;
    report("");
    try {
      const path = { buy: "/api/checkout", manage: "/api/billing", "sign-out": "/api/sign-out" }[action];
      const result = await request(path, { plan: button.dataset.plan });
      location.assign(result.url || "/");
    } catch (error) {
      report(error.message);
    } finally {
      button.disabled = false;
    }
  });

  async function start() {
    try {
      access = await request(accessUrl);
      if (!access.allowed) {
        showEntry();
        if (access.status === "locked" && query.get("checkout") === "success") {
          report("Checking payment status. This can take a moment.");
          setInterval(refreshAccess, 4000);
        }
        return;
      }
      window.stukitAccess = access;
      const script = document.createElement("script");
      script.src = previewQuery ? `/app.js?preview=${encodeURIComponent(previewQuery)}` : "/app.js";
      script.onload = () => {
        entry.hidden = true;
        document.querySelector("#app").hidden = false;
        document.querySelector("#skip").hidden = false;
      };
      script.onerror = () => location.reload();
      document.head.append(script);
      if (!access.preview) {
        setDeadline();
        setInterval(refreshAccess, 30_000);
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) refreshAccess();
        });
      }
    } catch {
      entry.innerHTML = `${brand()}<article class="surface membership-panel"><h1>Stukit is unavailable</h1>
        <p>The membership service could not be reached.</p><a class="button primary" href="/">Try again</a></article>`;
    }
  }

  start();
})();
