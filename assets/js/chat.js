// Floating "Ask a question" chat for authors, on every public and author page.
// Organizers answer in the staff workspace (Questions tab) or by email.
// Loaded by header() in site.js; Supabase is only loaded once it is needed.
import { db, esc, fmtET, url } from "./site.js";

const ICON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2.2-3.1A8 8 0 1 1 21 12z"/></svg>`;
const OPEN_FLAG = "mastc-chat"; // open the chat again after logging in

// Messages as bubbles; also used by the staff Questions tab.
// `mine` is which side the reader is on: "staff" or "author".
export const bubbles = (list, mine) => list.map((m) => `<div class="msg ${(m.staff ? "staff" : "author") === mine ? "mine" : ""}">
    <div class="msg-body">${esc(m.body)}</div>
    <small>${m.staff ? esc(m.by || "Organizers") : mine === "staff" ? "Author" : "You"} · ${esc(fmtET(m.at))}${m.via === "email" ? " · by email" : ""}</small></div>`).join("");
// Enter sends, Shift+Enter starts a new line.
export const enterSends = (box) => box.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); box.form.requestSubmit(); }
});

export function mountChat({ live }) {
  const root = document.createElement("div");
  root.className = "chat no-print";
  root.innerHTML = `<section class="chat-panel" role="dialog" aria-label="Ask the organizers" hidden>
      <header><strong>Ask the organizers</strong><button type="button" class="chat-close" aria-label="Close chat">×</button></header>
      <div class="chat-log" role="log" tabindex="0" aria-label="Messages"></div>
      <div class="chat-foot"></div></section>
    <button type="button" class="chat-fab" aria-expanded="false">${ICON}<span>Ask a question</span><b class="chat-unread" hidden></b></button>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const panel = $(".chat-panel"), fab = $(".chat-fab"), log = $(".chat-log"), foot = $(".chat-foot");
  let c, user = null, shown = null, timer;

  const rpc = async (name, args) => { const { data, error } = await c.rpc(name, args); if (error) throw new Error(error.message); return data; };
  const hasSession = () => Object.keys(localStorage).some((k) => k.startsWith("sb-") && k.endsWith("-auth-token"));
  const isOpen = () => !panel.hidden;

  async function whoAmI() {
    if (!c && !live && !hasSession()) return null;
    c ??= await db();
    return (await c.auth.getSession()).data.session?.user || null;
  }

  function draw(chat) {
    const n = isOpen() ? 0 : chat.unread;
    $(".chat-unread").hidden = !n; $(".chat-unread").textContent = n;
    fab.setAttribute("aria-label", n ? `Ask a question, ${n} new` : "Ask a question");
    const key = chat.messages.map((m) => m.id).join();
    if (key !== shown) {
      shown = key;
      log.innerHTML = bubbles(chat.messages, "author") || `<p class="muted">Ask us anything about the conference. We'll also email you the answer.</p>`;
      log.scrollTop = log.scrollHeight;
    }
    if (isOpen() && chat.unread) rpc("chat_mark_read").catch(() => {});
  }

  function form() {
    foot.innerHTML = `<form><textarea rows="2" maxlength="4000" aria-label="Your question" placeholder="Type your question"></textarea>
      <button class="btn btn-primary btn-sm">Send</button></form><p class="error-text" role="alert"></p>`;
    const f = foot.querySelector("form"), box = f.querySelector("textarea"), err = foot.querySelector(".error-text");
    enterSends(box);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = f.querySelector("button"), body = box.value.trim();
      if (!body || btn.disabled) return;
      btn.disabled = true; err.textContent = "";
      try { const chat = await rpc("chat_ask", { p_body: body }); box.value = ""; draw(chat); }
      catch (x) { err.textContent = x.message; }
      btn.disabled = false; box.focus();
    });
  }

  function loggedOut() {
    shown = "";
    $(".chat-unread").hidden = true;
    log.innerHTML = `<p class="muted">Log in to ask a question. We'll also email you the answer.</p>`;
    foot.innerHTML = `<a class="btn btn-primary btn-sm" href="${url("portal/index.html")}">Log in</a>`;
    foot.querySelector("a").addEventListener("click", () => sessionStorage.setItem(OPEN_FLAG, "1"));
  }

  // Check for answers: often while open, now and then while closed, never in a hidden tab.
  async function refresh() {
    clearTimeout(timer);
    try {
      const u = await whoAmI();
      if (u?.id !== user?.id || (!u && !foot.childElementCount)) { user = u; shown = null; u ? form() : loggedOut(); }
      if (user && !document.hidden) draw(await rpc("my_chat"));
    } catch (e) {
      if (isOpen() && shown === null) log.innerHTML = `<p class="muted">Messages could not load. Trying again…</p>`;
      console.warn(e);
    }
    clearTimeout(timer);
    if (user || isOpen()) timer = setTimeout(refresh, isOpen() ? 8000 : 60000);
  }

  async function toggle(open) {
    panel.hidden = !open;
    root.classList.toggle("open", open);
    fab.setAttribute("aria-expanded", open);
    if (!open) return fab.focus();
    if (shown === null) log.innerHTML = `<p class="muted">Loading…</p>`;
    await refresh();
    log.scrollTop = log.scrollHeight;
    foot.querySelector("textarea, a")?.focus();
  }
  fab.addEventListener("click", () => toggle(!isOpen()));
  $(".chat-close").addEventListener("click", () => toggle(false));
  root.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) toggle(false); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && user) refresh(); });

  // Links in emails (?chat=1) and logging in from the chat both open it, once signed in.
  const q = new URLSearchParams(location.search);
  if (q.get("chat") === "1") { sessionStorage.setItem(OPEN_FLAG, "1"); q.delete("chat"); history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "") + location.hash); }
  const start = async () => {
    await refresh();
    if (user && sessionStorage.getItem(OPEN_FLAG)) { sessionStorage.removeItem(OPEN_FLAG); if (!isOpen()) toggle(true); }
  };
  start();
  // People log in on portal pages without a page reload. Deferred: Supabase calls
  // made inside this callback can deadlock the auth client.
  if (live) db().then((x) => x.auth.onAuthStateChange((e) => { if (e === "SIGNED_IN" || e === "SIGNED_OUT") setTimeout(start, 0); })).catch(() => {});
}
