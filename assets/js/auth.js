// Passwordless sign-in via Supabase Auth: email one-time code, Google, or Microsoft.
import { db, esc, configured, url } from "./site.js";
import * as CFG from "./config.js";
const { SUPABASE_URL, SUPABASE_ANON_KEY } = CFG;
const GOOGLE_CLIENT_ID = CFG.GOOGLE_CLIENT_ID || "";

// Google and Microsoft buttons appear only for providers switched on in Supabase
// (Authentication -> Sign In / Providers), so the page is safe before setup.
const PROVIDERS = [
  { id: "google", label: "Continue with Google", icon: `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.1z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-2.9-.8-4.7s.3-3.3.8-4.7l-7.8-6C1 16.5 0 20.1 0 24s1 7.5 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>` },
  { id: "azure", label: "Continue with Microsoft", scopes: "email", icon: `<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><path fill="#F25022" d="M1 1h9v9H1z"/><path fill="#7FBA00" d="M11 1h9v9h-9z"/><path fill="#00A4EF" d="M1 11h9v9H1z"/><path fill="#FFB900" d="M11 11h9v9h-9z"/></svg>` },
];
let enabledProviders;
function providersOn() {
  enabledProviders ??= fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } })
    .then((r) => (r.ok ? r.json() : {})).then((j) => j.external || {}).catch(() => ({}));
  return enabledProviders;
}
// Google's own sign-in button (Google Identity Services). Google hands the page a
// signed ID token, which Supabase checks against the nonce, so the user never
// visits the Supabase address and Google's screen names this site.
let gisScript;
function loadGis() {
  gisScript ??= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => ok(window.google); s.onerror = () => { gisScript = null; fail(new Error("Google sign-in could not load.")); };
    document.head.append(s);
  });
  return gisScript;
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function googleButton(c, slot, show) {
  const google = await loadGis();
  const nonce = crypto.randomUUID() + crypto.randomUUID();
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: await sha256Hex(nonce),
    use_fedcm_for_prompt: true,
    callback: async ({ credential }) => {
      show("");
      const { error } = await c.auth.signInWithIdToken({ provider: "google", token: credential, nonce });
      if (error) show(`Google sign-in did not finish: ${esc(error.message)}. Try again, or use a one-time code.`);
    },
  });
  google.accounts.id.renderButton(slot, {
    type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "pill",
    logo_alignment: "center", width: Math.min(400, Math.max(200, slot.clientWidth || 320)),
  });
  google.accounts.id.prompt();
}

// An error the provider sent back (for example a cancelled sign-in or a blocked account).
function oauthError() {
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
  const msg = q.get("error_description") || h.get("error_description");
  if (msg) history.replaceState(null, "", location.pathname);
  return msg ? msg.replace(/\+/g, " ") : "";
}

export async function session() {
  const c = await db();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session;
}

export function notConfigured(el) {
  el.innerHTML = `<div class="wrap narrow" style="padding:56px 24px">
    <div class="alert alert-warn"><strong>The submission system is not connected yet.</strong>
    <p style="margin:.4em 0 0">Organizers: follow the setup guide in <code>README.md</code> to connect the free Supabase project, then add its URL and anon key to <code>assets/js/config.js</code>.</p></div></div>`;
}

const WHO = {
  new: "No account needed. Enter your email and we'll send a one-time code to verify it. Then you'll fill in the authors, presenters and your abstract. No password.",
  back: "Enter the email you used before. We'll send a one-time code, then you can start a new abstract or check your earlier ones under My submissions.",
};
const ROLES = [["student", "Author"], ["reviewer", "Reviewer"], ["chief_editor", "Chief Editor"], ["organizer", "Organizer"]];
// Which "Log in as" option starts selected: the last one picked, if it fits this page.
function loginAs(staff) {
  const last = sessionStorage.getItem("mastc-as-role");
  if (last && (last !== "student") === staff) return last;
  return staff ? "reviewer" : "student";
}

// Renders the sign-in box into `el`. Resolves when the user is signed in.
export function signIn(el, { heading = "Log in", intro = "", staff = false, submit = false } = {}) {
  return new Promise(async (resolve) => {
    const c = await db();
    if (!c) return notConfigured(el);
    el.innerHTML = `<section class="block"><div class="wrap auth-box">
      <span class="eyebrow">MASTC 2027</span>
      <h1 style="font-size:2rem">${esc(submit ? "Start your abstract" : heading)}</h1>
      ${submit ? `<div class="toolbar" role="radiogroup" aria-label="Have you submitted before?" style="margin:8px 0 6px">
          <label class="check" style="margin-right:18px"><input type="radio" name="who" value="new" checked> First time submitting</label>
          <label class="check"><input type="radio" name="who" value="back"> I've submitted before</label></div>
        <p class="muted" id="who-text">${WHO.new}</p>`
      : `<p class="muted">${intro || "Authors, reviewers, Chief Editors and organizers all log in here. " + "Enter your email address. We'll email you a one-time code. No password needed."}</p>`}
      <div class="field" style="margin:0 0 14px" ${submit ? "hidden" : ""}><span class="label" style="font-weight:600">Log in as</span>
        <div class="toolbar" role="radiogroup" aria-label="Log in as" style="margin:6px 0 0">
          ${ROLES.map(([k, l]) => `<label class="check" style="margin-right:16px"><input type="radio" name="login-as" value="${k}" ${k === loginAs(staff) ? "checked" : ""}> ${l}</label>`).join("")}</div></div>
      <div id="auth-msg" role="alert" aria-live="assertive"></div>
      <div id="oauth" class="oauth" hidden>
        <div class="oauth-buttons"></div>
        <p class="oauth-or"><span>or use a one-time code</span></p>
      </div>
      <form id="f-email" class="card" novalidate>
        <div class="field"><label for="email">Email address</label>
          <input id="email" type="email" autocomplete="email" required inputmode="email"></div>
        <button class="btn btn-primary" style="width:100%">Email me a code</button>
      </form>
      <form id="f-code" class="card" hidden novalidate>
        <p style="margin-top:0">We sent a code to <strong id="sent-to"></strong>. Enter it below. It can take a few minutes to arrive; check your junk or spam folder too.</p>
        <div class="field"><label for="code">One-time code</label>
          <input id="code" class="otp-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></div>
        <button class="btn btn-primary" style="width:100%">Verify and continue</button>
        <p style="margin:14px 0 0;text-align:center"><button type="button" class="btn-link" id="restart">Use a different email</button></p>
      </form>
      ${submit ? "" : `<p class="muted" style="font-size:.88rem;margin-top:16px">Reviewers, Chief Editors and organizers open the staff workspace. Staff access only works for email addresses an administrator added to the team.</p>`}
    </div></section>`;
    el.querySelectorAll('input[name="login-as"]').forEach((r) => r.addEventListener("change", () => {
      const isStaff = r.value !== "student";
      sessionStorage.setItem("mastc-as-role", r.value); localStorage.setItem("mastc-as-role", r.value);
      sessionStorage.setItem("mastc-as", isStaff ? "staff" : "student");
      // Switch to the page for that role, unless we're already on it.
      if (isStaff !== staff) location.href = url(isStaff ? "staff/index.html" : "portal/index.html");
    }));
    el.querySelectorAll('input[name="who"]').forEach((r) => r.addEventListener("change", () => {
      el.querySelector("#who-text").textContent = WHO[r.value];
      el.querySelector("#f-email button").textContent = r.value === "new" ? "Verify my email" : "Email me a code";
    }));
    if (submit) el.querySelector("#f-email button").textContent = "Verify my email";
    const msg = el.querySelector("#auth-msg");
    const fe = el.querySelector("#f-email"), fc = el.querySelector("#f-code");
    let email = "";
    const show = (html, kind = "error") => (msg.innerHTML = html ? `<div class="alert alert-${kind}">${html}</div>` : "");
    const err = oauthError();
    if (err) show(`Sign-in did not finish: ${esc(err)}. Try again, or use a one-time code.`);
    const wire = (b) => b.addEventListener("click", async () => {
      const p = PROVIDERS.find((x) => x.id === b.dataset.provider);
      b.disabled = true;
      const { error } = await c.auth.signInWithOAuth({ provider: p.id, options: { redirectTo: location.origin + location.pathname, scopes: p.scopes } });
      if (error) { b.disabled = false; show(esc(error.message)); }
    });
    providersOn().then((on) => {
      const list = PROVIDERS.filter((p) => on[p.id]);
      if (!list.length) return;
      const box = el.querySelector("#oauth");
      const gis = GOOGLE_CLIENT_ID && on.google;
      box.querySelector(".oauth-buttons").innerHTML = list.map((p) => gis && p.id === "google"
        ? `<div class="gis-slot" id="gis-slot"></div>`
        : `<button type="button" class="btn btn-ghost btn-oauth" data-provider="${p.id}">${p.icon}<span>${esc(p.label)}</span></button>`).join("");
      box.hidden = false;
      if (gis) googleButton(c, box.querySelector("#gis-slot"), show).catch(() => {
        // Google's script is blocked (for example by a content blocker): fall back to the redirect button.
        const p = PROVIDERS[0];
        box.querySelector("#gis-slot").outerHTML = `<button type="button" class="btn btn-ghost btn-oauth" data-provider="google">${p.icon}<span>${esc(p.label)}</span></button>`;
        wire(box.querySelector('[data-provider="google"]'));
      });
      box.querySelectorAll("[data-provider]").forEach(wire);
    });
    fe.addEventListener("submit", async (e) => {
      e.preventDefault();
      email = fe.email.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { fe.email.setAttribute("aria-invalid", "true"); return show("Enter a valid email address."); }
      fe.querySelector("button").disabled = true;
      const { error } = await c.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.href } });
      fe.querySelector("button").disabled = false;
      if (error) return show(esc(error.message));
      show("");
      fe.hidden = true; fc.hidden = false;
      el.querySelector("#sent-to").textContent = email;
      fc.code.focus();
    });
    fc.addEventListener("submit", async (e) => {
      e.preventDefault();
      const { error } = await c.auth.verifyOtp({ email, token: fc.code.value.trim(), type: "email" });
      if (error) { fc.code.setAttribute("aria-invalid", "true"); return show(esc(error.message)); }
    });
    el.querySelector("#restart").addEventListener("click", () => { fc.hidden = true; fe.hidden = false; fe.email.focus(); });
    const { data: sub } = c.auth.onAuthStateChange((_e, s) => { if (s) { sub.subscription.unsubscribe(); resolve(s); } });
  });
}

// Returns the session, prompting for sign-in first if needed (then resumes).
export async function requireSession(el, opts) {
  if (!configured) { notConfigured(el); return null; }
  return (await session()) || (await signIn(el, opts));
}

export async function signOut() {
  const c = await db();
  await c?.auth.signOut();
  location.href = url("index.html");
}
