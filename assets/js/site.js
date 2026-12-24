// Shared layout, data loading and helpers for every page.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import * as D from "./defaults.js";

export const ROOT = new URL("../../", import.meta.url).href;
export const url = (p) => new URL(p, ROOT).href;
export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const TZ = "America/New_York";

let clientPromise;
export function db() {
  if (!configured) return Promise.resolve(null);
  clientPromise ??= import("https://esm.sh/@supabase/supabase-js@2.49.4").then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }));
  return clientPromise;
}

// ── Formatting ──
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const paras = (s) => esc(s).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");

export function fmtET(iso, opts = {}) {
  if (!iso) return "";
  const d = new Date(iso);
  const base = { timeZone: TZ, year: "numeric", month: "long", day: "numeric" };
  const o = opts.time === false ? base : { ...base, hour: "numeric", minute: "2-digit" };
  if (opts.weekday) o.weekday = "long";
  return new Intl.DateTimeFormat("en-US", o).format(d) + (opts.time === false ? "" : " ET");
}
// Exclusive cutoffs (midnight) are displayed as 11:59 p.m. the previous day.
export const fmtCutoff = (iso, opts) => fmtET(new Date(new Date(iso).getTime() - 60000).toISOString(), opts);
export const fmtDay = (ymd, weekday = true) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: weekday ? "long" : undefined, month: "long", day: "numeric", year: "numeric" }).format(new Date(ymd + "T00:00:00Z"));
export function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "a.m." : "p.m."}`;
}

// Words = nonempty whitespace-delimited tokens. Same rule as the server.
const USPACE = /[  -   　]/g;
export const normalizeSpaces = (t) => (t || "").replace(USPACE, " ");
export const wordCount = (t) => normalizeSpaces(t).split(/[ \t\n\r\f\v]+/).filter(Boolean).length;

export function windowState(s, now = Date.now()) {
  const t = (x) => (x ? new Date(x).getTime() : NaN);
  if (now >= t(s.call_opens) && now < t(s.deadline)) return { open: true, kind: "regular", closes: s.deadline };
  if (s.late_enabled && now >= t(s.late_opens) && now < t(s.late_closes)) return { open: true, kind: "late", closes: s.late_closes };
  if (now < t(s.call_opens)) return { open: false, kind: "before", opens: s.call_opens };
  return { open: false, kind: "closed" };
}

export function countdown(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "Closed";
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  return d > 0 ? `${d} day${d === 1 ? "" : "s"}, ${h} hr remaining` : `${h} hr ${m} min remaining`;
}

export function toast(msg, err = false) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.setAttribute("role", err ? "alert" : "status");
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 4200);
}

// ── Public data (published records only; RLS enforces this server-side) ──
let publicCache;
export function loadPublic() {
  publicCache ??= (async () => {
    const c = await db();
    if (!c) return { settings: D.SETTINGS, tracks: D.TRACKS, milestones: D.MILESTONES, content: D.CONTENT, sessions: D.SESSIONS, speakers: D.SPEAKERS, live: false };
    const [s, t, m, b, se, sp] = await Promise.all([
      c.from("public_settings").select("*").single(),
      c.from("tracks").select("*").eq("active", true).order("sort"),
      c.from("milestones").select("*").eq("published", true).order("sort"),
      c.from("public_content").select("key,title,body"),
      c.from("sessions").select("*").eq("published", true).order("day").order("sort").order("start_time"),
      c.from("speakers").select("*").eq("published", true).order("sort"),
    ]);
    const content = { ...D.CONTENT };
    (b.data || []).forEach((r) => (content[r.key] = r.body));
    return {
      settings: s.data || D.SETTINGS, tracks: t.data?.length ? t.data : D.TRACKS, milestones: m.data || D.MILESTONES,
      content, sessions: se.data || [], speakers: sp.data || [], live: true,
    };
  })().catch((e) => {
    console.error(e);
    return { settings: D.SETTINGS, tracks: D.TRACKS, milestones: D.MILESTONES, content: D.CONTENT, sessions: D.SESSIONS, speakers: D.SPEAKERS, live: false };
  });
  return publicCache;
}

// ── Layout ──
export const MARK = "";

const NAV = [
  ["index.html", "Home"], ["call.html", "Call for Abstracts"], ["program.html", "Program"],
  ["speakers.html", "Speakers"], ["presenters.html", "Presenters"], ["venue.html", "Venue & Contact"],
];

export function header(active) {
  const h = document.createElement("header");
  h.className = "site-header";
  h.innerHTML = `<a class="skip" href="#main">Skip to content</a>
  <div class="wrap">
    <a class="brand" href="${url("index.html")}">${MARK}<span class="brand-text"><strong>Mid-Atlantic Student Transportation Conference</strong><span>University of Maryland · April 16–17, 2027, College Park</span></span></a>
    <button class="nav-toggle" aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav class="nav" id="site-nav" aria-label="Main">
      ${NAV.map(([href, label]) => `<a href="${url(href)}" ${active === href ? 'aria-current="page"' : ""}>${label}</a>`).join("")}
      <a class="btn btn-primary btn-sm" data-portal href="${url("portal/index.html?login=1")}">Log in</a>
    </nav>
  </div>`;
  document.body.prepend(h);
  if (!configured) {
    const n = document.createElement("div");
    n.className = "notice-config no-print";
    n.textContent = "Preview mode: the submission database is not connected yet. Public pages show the working plan.";
    h.after(n);
  }
  const btn = h.querySelector(".nav-toggle"), nav = h.querySelector(".nav");
  btn.addEventListener("click", () => { const o = nav.classList.toggle("open"); btn.setAttribute("aria-expanded", o); });
  // Remember that this visit started from "Log in", so staff land in their workspace
  // even when the sign-in round-trips through Google or Microsoft.
  h.querySelector("[data-portal]").addEventListener("click", (e) => { if (/login=1/.test(e.currentTarget.href)) sessionStorage.setItem("mastc-login", "1"); });
  staffLink(h, active);
  if (configured && active !== "staff") import("./chat.js").then((m) => m.mountChat({ live: active === "portal" })).catch(() => {});
}

// The header button reads "Log in" for visitors. Once signed in it becomes
// "My submissions" for students and "Staff workspace" for reviewers, Chief Editors
// and admins, so Home and the public pages lead back to each person's own work.
// Supabase is only loaded when a saved sign-in exists, so visitors pay nothing.
async function staffLink(h, active) {
  if (!configured) return;
  const hasSession = Object.keys(localStorage).some((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
  // Public pages only load Supabase when a saved sign-in exists. Portal and staff
  // pages load it anyway, and people sign in there without a page reload, so
  // follow sign-in and sign-out live.
  const live = active === "portal" || active === "staff";
  if (!hasSession && !live) return;
  const a = h.querySelector("[data-portal]");
  const set = (href, label) => { a.href = url(href); a.textContent = label; };
  const swap = () => (active === "staff" ? set("portal/index.html", "My submissions") : set("staff/index.html", "Staff workspace"));
  const show = async (session) => {
    if (!session) return set("portal/index.html?login=1", "Log in");
    set("portal/index.html", "My submissions");
    const key = "mastc-staff-" + session.user.id;
    const cached = sessionStorage.getItem(key);
    if (cached === "1") return swap();
    if (cached === "0") return;
    const { data } = await c.rpc("my_roles");
    const staff = Boolean(data?.roles?.length);
    sessionStorage.setItem(key, staff ? "1" : "0");
    if (staff) swap();
  };
  let c;
  try {
    c = await db();
    const { data: { session } } = await c.auth.getSession();
    await show(session);
    // Defer: Supabase calls made inside this callback can deadlock the auth client.
    if (live) c.auth.onAuthStateChange((e, s) => { if (e === "SIGNED_IN" || e === "SIGNED_OUT") setTimeout(() => show(s).catch(() => {}), 0); });
  } catch { /* keep the default Log in link */ }
}

export function footer(settings = D.SETTINGS) {
  const f = document.createElement("footer");
  f.className = "site-footer";
  f.innerHTML = `<div class="wrap">
    <div class="cols">
      <div>
        <a class="brand" href="${url("index.html")}">${MARK}<span class="brand-text"><strong>${esc(settings.name)}</strong><span>Department of Civil and Environmental Engineering<br>University of Maryland, College Park</span></span></a>
        <p style="margin-top:16px">${esc(settings.venue)}, ${esc(settings.venue_detail)}.<br>Friday–Saturday, ${esc(fmtDay(settings.day1, false).replace(/, \d{4}$/, ""))}–${new Date(settings.day2 + "T00:00:00Z").getUTCDate()}, ${settings.day2.slice(0, 4)}.</p>
      </div>
      <div><h4>Conference</h4><ul>
        ${NAV.slice(1).map(([h, l]) => `<li><a href="${url(h)}">${l}</a></li>`).join("")}
      </ul></div>
      <div><h4>Authors</h4><ul>
        <li><a href="${url("portal/edit.html")}">New submission</a></li>
        <li><a href="${url("portal/index.html")}">My submissions</a></li>
        ${settings.mailbox ? `<li><a href="mailto:${esc(settings.mailbox)}">${esc(settings.mailbox)}</a></li>` : ""}
        <li><a href="${D.PHONE.href}">${D.PHONE.label}</a></li>
        <li><a href="${url("staff/index.html")}">Organizer sign-in</a></li>
      </ul></div>
    </div>
    <div class="legal"><span>All times are Eastern Time (America/New_York). Dates are subject to committee confirmation.</span><span>Hosted by the Department of Civil and Environmental Engineering, University of Maryland. Photos from <a href="https://unsplash.com" rel="noopener">Unsplash</a>. <a href="${url("privacy.html")}">Privacy</a></span></div>
  </div>`;
  document.body.append(f);
}

export function trackClass(id) { return `t${((Number(id) - 1) % 4) + 1}`; }
export const trackName = (tracks, id) => tracks.find((t) => String(t.id) === String(id))?.name || "—";
export const splitTopics = (s) => (s || "").split(/\.\s+/).map((x) => x.replace(/\.$/, "").trim()).filter(Boolean);

// Authors line: "Ada Lovelace* (presenter), Alan Turing"; * marks the corresponding author.
export const authorsHtml = (c) => (c.authors || []).map((a, i) => `${esc(personName(a))}${i === c.corresponding ? "*" : ""}${a.presenter ? ` <span class="muted">(presenter)</span>` : a.affiliation ? ` <span class="muted">(${esc(a.affiliation)})</span>` : ""}`).join(", ")
  + (c.copresenter ? `; co-presenter ${esc(personName(c.copresenter))}` : "")
  + (Number.isInteger(c.corresponding) ? ` <span class="muted" style="font-size:.85rem">· * corresponding author</span>` : "");
export const presentersOf = (c) => [...(c.authors || []).filter((a) => a.presenter), ...(c.copresenter ? [c.copresenter] : [])].map(personName).join(" and ") || c.presenter_name || "";
// Only old entries without a (presenter) tag on an author need a separate "Presenting" line.
export const presenterUntagged = (c) => !(c.authors || []).some((a) => a.presenter);
export const personName = (a = {}) => [a.first_name, a.surname].filter(Boolean).join(" ") || a.name || "";
