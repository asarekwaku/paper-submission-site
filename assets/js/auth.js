// Passwordless sign-in (email one-time code or magic link) via Supabase Auth.
import { db, esc, configured, url } from "./site.js";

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

// Renders the sign-in box into `el`. Resolves when the user is signed in.
export function signIn(el, { heading = "Sign in to the student portal", intro = "", staff = false } = {}) {
  return new Promise(async (resolve) => {
    const c = await db();
    if (!c) return notConfigured(el);
    el.innerHTML = `<section class="block"><div class="wrap auth-box">
      <span class="eyebrow">${staff ? "Organizers" : "Student portal"}</span>
      <h1 style="font-size:2rem">${esc(heading)}</h1>
      <p class="muted">${intro || "Enter your email address. We'll email you a sign-in link. No password needed."}</p>
      <div id="auth-msg" role="alert" aria-live="assertive"></div>
      <form id="f-email" class="card" novalidate>
        <div class="field"><label for="email">Email address</label>
          <input id="email" type="email" autocomplete="email" required inputmode="email"></div>
        <button class="btn btn-primary" style="width:100%">Email me a sign-in link</button>
      </form>
      <form id="f-code" class="card" hidden novalidate>
        <p style="margin-top:0">Check your email at <strong id="sent-to"></strong> and open the sign-in link in this browser. If the email shows a code instead, enter it below.</p>
        <div class="field"><label for="code">One-time code (if your email has one)</label>
          <input id="code" class="otp-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="10" required></div>
        <button class="btn btn-primary" style="width:100%">Verify and continue</button>
        <p style="margin:14px 0 0;text-align:center"><button type="button" class="btn-link" id="restart">Use a different email</button></p>
      </form>
      ${staff ? "" : `<p class="muted" style="font-size:.88rem;margin-top:16px">Organizer? <a href="${url("staff/index.html")}">Use the staff sign-in</a>.</p>`}
    </div></section>`;
    const msg = el.querySelector("#auth-msg");
    const fe = el.querySelector("#f-email"), fc = el.querySelector("#f-code");
    let email = "";
    const show = (html, kind = "error") => (msg.innerHTML = html ? `<div class="alert alert-${kind}">${html}</div>` : "");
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
