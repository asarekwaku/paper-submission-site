// Staff workspace: submissions, reviews, Chief Editor approvals, content and team.
// Navigation is derived from the signed-in user's roles; the server checks every
// call again, so hiding a tab is a convenience, not the security boundary.
import { header, db, loadPublic, esc, paras, fmtET, fmtCutoff, fmtDay, url, toast, trackName, trackClass, wordCount, authorsHtml, presentersOf, presenterUntagged, personName } from "./site.js";
import { requireSession, signOut } from "./auth.js";
import { bubbles, enterSends } from "./chat.js";
import { abstractPdf, pdfName, downloadAbstract } from "./pdf.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const AUTHOR_OUTCOME = { accepted: "Accepted", accepted_oral: "Accepted — Oral presentation", accepted_poster: "Accepted — Poster presentation", waitlisted: "Waitlisted", declined: "Not accepted" };
const OUTCOME = { accepted: "Accept", accepted_oral: "Accept — Oral presentation", accepted_poster: "Accept — Poster", waitlisted: "Waitlist", declined: "Reject" };
const isAcc = (o) => /^accepted/.test(o || "");
const CE_DECISION = { accepted_poster: "Accept for Poster Presentation", accepted_oral: "Accept for Oral Presentation", declined: "Reject" };
// Same wording as the database's make_decision_message, for previews.
const autoMessage = (o, ref, title) => isAcc(o)
  ? `Congratulations! Your abstract ${ref}, "${title}", has been accepted for ${o === "accepted_oral" ? "Oral Presentation" : o === "accepted_poster" ? "Poster Presentation" : "presentation"} at the ${PUB.settings.name} (${PUB.settings.short_name}).`
  : `Thank you for submitting your abstract ${ref}, "${title}", to the ${PUB.settings.name} (${PUB.settings.short_name}). After careful review, we regret that it has not been accepted for presentation.`;
const historyHtml = (h, { forCe = false } = {}) => (h || []).length ? `<div class="panel" style="margin-top:12px"><h3>${forCe ? "Your earlier feedback to the reviewer" : "Chief Editor feedback history"}</h3>
  ${h.map((f, i) => `<div style="border-left:3px solid var(--line, #ddd);padding:4px 0 4px 12px;margin:0 0 10px">
    <p class="muted" style="font-size:.85rem;margin:0">Round ${i + 1} · ${esc(fmtET(f.created_at))}${f.by ? ` · ${esc(f.by)}` : ""}${f.proposed_outcome ? ` · decision: <strong>${esc(CE_DECISION[f.proposed_outcome] || f.proposed_outcome)}</strong>` : ""}
      · ${f.resolution === "accepted" ? "reviewer accepted" : f.resolution === "revised" ? "reviewer revised the review" : "waiting for the reviewer"}</p>
    ${paras(f.note)}</div>`).join("")}</div>` : "";
const STATE = { queue: "Track queue", assigned: "Assigned", awaiting_ce: "Awaiting Chief Editor", changes_requested: "Feedback sent to reviewer", approved: "Decided (not sent yet)", sent: "Sent", none: "—" };
const STATUS = { undergraduate: "Undergraduate", masters: "Master's", doctoral: "Doctoral" };

let C, PUB, ME, UID, roles = new Set(), active, openChat;
const rpc = async (name, args) => { const { data, error } = await C.rpc(name, args); if (error) throw new Error(error.message); return data; };
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

export async function staff() {
  header("staff");
  const main = $("#main");
  const s = await requireSession(main, { staff: true });
  if (!s) return;
  if (location.hash.includes("access_token")) history.replaceState(null, "", location.pathname);
  C = await db(); PUB = await loadPublic();
  ME = await rpc("my_roles");
  roles = new Set(ME.roles.map((r) => r.role));
  if (!roles.size) {
    main.innerHTML = `<div class="wrap" style="padding:56px 24px"><div class="alert alert-warn"><strong>No staff role on this account.</strong>
      <p style="margin:.4em 0 0">${esc(s.user.email)} is not on the organizing team. Ask an administrator to add you, then sign in again. Authors should log in as Author to reach <a href="${url("portal/index.html")}">their submissions</a>.</p></div>
      <button class="btn btn-ghost" id="so">Sign out</button></div>`;
    return $("#so").addEventListener("click", signOut);
  }
  if (roles.has("admin") && ME.mfa_required && !ME.admin_ok) { await mfa(main, s); ME = await rpc("my_roles"); }
  // One browser holds one sign-in. If another tab signs in as someone else (or signs out),
  // reload so this page never shows one person's name while loading another person's data.
  UID = s.user.id;
  C.auth.onAuthStateChange((_e, sess) => { if ((sess?.user?.id || null) !== UID) location.reload(); });
  shell(main, s);
}

// ── MFA for administrators (TOTP, free in Supabase Auth) ──
// Supabase returns the QR code as an SVG data URL with raw markup (quotes and all);
// encode it so it is safe inside an <img src="...">.
function qrSrc(q) {
  if (!q) return "";
  const m = q.match(/^data:image\/svg\+xml;[^,]*,([\s\S]*)$/);
  const svg = m ? m[1] : q.trim().startsWith("<svg") ? q : null;
  return svg === null ? q : "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

function mfa(main, s) {
  return new Promise(async (resolve) => {
    const { data: f } = await C.auth.mfa.listFactors();
    const factor = f?.totp?.find((x) => x.status === "verified");
    let factorId = factor?.id, qr = "", secret = "";
    if (!factorId) {
      // Drop half-finished enrollments from earlier visits so they don't pile up (Supabase caps factors per user).
      for (const x of f?.all || []) if (x.factor_type === "totp" && x.status !== "verified") await C.auth.mfa.unenroll({ factorId: x.id });
      const { data, error } = await C.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator " + Date.now() });
      if (error) { main.innerHTML = `<div class="wrap" style="padding:40px"><div class="alert alert-error">${esc(error.message)}</div></div>`; return; }
      factorId = data.id; qr = qrSrc(data.totp.qr_code); secret = data.totp.secret || "";
    }
    main.innerHTML = `<section class="block"><div class="wrap auth-box"><span class="eyebrow">Administrator</span>
      <h1 style="font-size:2rem">Two-step verification</h1>
      <p class="muted">Administrator access requires an authenticator app (for example Google Authenticator, Microsoft Authenticator or 1Password).</p>
      <form class="card" id="mfa">
        ${qr ? `<p style="margin-top:0">Scan this code with your authenticator app, then enter the 6-digit code.</p><img src="${esc(qr)}" alt="QR code for authenticator enrollment" width="180" height="180" style="display:block;margin:0 auto 12px">
          ${secret ? `<p class="muted" style="font-size:.88rem;text-align:center;margin:0 0 16px">Can't scan it? Enter this key in the app instead:<br><code style="word-break:break-all;user-select:all">${esc(secret)}</code></p>` : ""}` : ""}
        <div class="field"><label for="totp">6-digit code</label><input id="totp" type="text" class="otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>
        <div id="mfa-err" role="alert"></div>
        <button class="btn btn-primary" style="width:100%">Verify</button>
        <p style="text-align:center;margin:12px 0 0"><button type="button" class="btn-link" id="skip">Continue without admin tools</button></p>
      </form></div></section>`;
    $("#mfa").addEventListener("submit", async (e) => {
      e.preventDefault();
      const { error } = await C.auth.mfa.challengeAndVerify({ factorId, code: $("#totp").value.trim() });
      if (error) return ($("#mfa-err").innerHTML = `<div class="alert alert-error">${esc(error.message)}</div>`);
      await C.auth.refreshSession(); resolve();
    });
    $("#skip").addEventListener("click", resolve);
  });
}

// ── Shell ──
// The role picked at "Log in as" decides which tabs show. Organizer-only tabs
// (submissions, website content, team) appear only when viewing as Organizer.
const VIEW_LABEL = { reviewer: "Reviewer", chief_editor: "Chief Editor", organizer: "Organizer" };
const viewRoles = () => [...["reviewer", "chief_editor"].filter((r) => roles.has(r)), ...(roles.has("admin") ? ["organizer"] : [])];
function viewAs() {
  const v = viewRoles(), picked = sessionStorage.getItem("mastc-as-role") || localStorage.getItem("mastc-as-role");
  return v.includes(picked) ? picked : v[v.length - 1];
}
const asOrg = () => viewAs() === "organizer" && roles.has("admin") && ME.admin_ok;
const TABS = [
  ["new", "New submissions", asOrg],
  ["questions", "Questions", asOrg],
  ["reviews", "Reviews", () => roles.has("reviewer") && viewAs() !== "chief_editor"],
  ["status", "Paper status", () => ["reviewer", "chief_editor"].some((r) => roles.has(r)) || asOrg()],
  ["authors", "Authors Database", asOrg],
  ["assign", "Assign papers", () => (roles.has("chief_editor") && viewAs() !== "reviewer") || asOrg()],
  ["approvals", "Chief Editor decisions", () => roles.has("chief_editor") && viewAs() !== "reviewer"],
  ["schedule", "Presentation schedule", asOrg],
  ["feedback", "Feedback", asOrg],
  ["content", "Website content", asOrg],
  ["team", "Staff", asOrg],
];

function shell(main, s) {
  const tabs = TABS.filter(([, , ok]) => ok());
  main.innerHTML = `<div class="staff-shell">
    <nav class="staff-nav" aria-label="Workspace">
      ${tabs.map(([k, l]) => `<button data-tab="${k}">${l}<span class="count" data-count="${k}" hidden></span></button>`).join("")}
      <div class="who">${esc(ME.name || s.user.email)}<br><span style="font-size:.8rem">${[...roles].map((r) => r.replace("_", " ")).join(", ")}</span><br>
        ${viewRoles().length > 1 ? `<label style="font-size:.8rem;display:block;margin:8px 0 4px">Viewing as <select id="view-as">${viewRoles().map((r) => `<option value="${r}" ${r === viewAs() ? "selected" : ""}>${VIEW_LABEL[r]}</option>`).join("")}</select></label>` : ""}
        <button class="btn-link" id="so">Sign out</button></div>
    </nav>
    <div class="staff-main" id="pane"></div></div>`;
  $("#so").addEventListener("click", signOut);
  $("#view-as")?.addEventListener("change", (e) => { sessionStorage.setItem("mastc-as-role", e.target.value); localStorage.setItem("mastc-as-role", e.target.value); shell(main, s); });
  $$(".staff-nav button[data-tab]").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab)));
  if (roles.has("admin") && !ME.admin_ok) toast("Admin tools need two-step verification. Sign in again to enable them.");
  const wanted = new URLSearchParams(location.search).get("tab");
  openChat = new URLSearchParams(location.search).get("q");
  go(tabs.some(([k]) => k === wanted) ? wanted : tabs[0]?.[0]);
  if (asOrg()) rpc("admin_chats").then((r) => count("questions", r.filter((x) => x.waiting).length)).catch(() => {});
  if (asOrg()) rpc("admin_submissions").then((r) => count("new", r.filter((x) => isNew(x)).length)).catch(() => {});
  if (asOrg()) Promise.all([rpc("status_board"), rpc("schedule_queue")]).then(([b, q]) => count("feedback",
    b.filter((r) => r.status !== "withdrawn" && r.ce_done && r.decision_id && !r.sent_at).length
    + q.filter((x) => x.response !== "declined" && x.pres_day && !x.schedule_sent_at).length)).catch(() => {});
}

async function go(tab) {
  const { data } = await C.auth.getSession();
  if ((data.session?.user?.id || null) !== UID) return location.reload();
  active = tab;
  $$(".staff-nav button[data-tab]").forEach((b) => b.setAttribute("aria-current", b.dataset.tab === tab));
  history.replaceState(null, "", `?tab=${tab}`);
  const pane = $("#pane");
  pane.onclick = null;
  pane.innerHTML = `<p class="loading">Loading…</p>`;
  ({ new: newSubs, questions, status, authors, reviews, assign, approvals, schedule, feedback, content, team })[tab]?.(pane).catch((e) => (pane.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`));
}
const count = (k, n) => { const el = $(`[data-count="${k}"]`); if (el) { el.hidden = !n; el.textContent = n; } };

function packetHtml(p, { blindNote = false } = {}) {
  return `<div class="preview">
    <span class="eyebrow">${esc(p.ref)} · version ${p.version} · ${esc(p.track_name || "")}</span>
    <h2>${esc(p.title)}</h2>
    ${p.authors ? `<div class="authors">${authorsHtml(p)}</div>
      ${presenterUntagged(p) || p.student_status || p.advisor ? `<p class="muted" style="font-size:.9rem;margin:6px 0 0">${presenterUntagged(p) ? `Presenting: <strong>${esc(presentersOf(p))}</strong>` : ""}${p.student_status ? ` (${STATUS[p.student_status]})` : ""}${p.advisor ? ` · Advisor: ${esc(p.advisor)}` : ""}</p>` : ""}`
      : blindNote ? `<p class="muted">Author details are hidden under blind review.</p>` : ""}
    ${p.secondary_topic ? `<p class="muted" style="font-size:.9rem;margin:4px 0 0">Secondary topic: ${esc(p.secondary_topic)}</p>` : ""}
    ${p.ongoing ? `<p><span class="chip">Ongoing research</span></p>` : ""}
    <div class="abstract-text">${esc(p.abstract)}</div>
    <p class="mono muted" style="margin-top:12px">${p.word_count} words · submitted ${esc(fmtET(p.submitted_at))}</p></div>`;
}
const pdfOf = (p) => downloadAbstract({ ...p, track_id: p.track_id }, { trackName: p.track_name, conference: PUB.settings.name });

// ───────────── Authors Database (organizers): one row per person named on an abstract ─────────────
async function authors(pane) {
  const subs = (await rpc("admin_submissions")).filter((r) => r.version > 0);
  const packets = subs.length ? await rpc("staff_packets", { p_ids: subs.map((r) => r.id), p_purpose: "authors" }) : [];
  const byId = Object.fromEntries(packets.map((p) => [p.id, p]));
  const map = new Map();
  for (const r of subs) {
    const p = byId[r.id] || {};
    (p.authors || []).forEach((a, i) => {
      const name = personName(a), email = (a.email || "").trim();
      const key = email.toLowerCase() || `name:${name.toLowerCase()}`;
      const x = map.get(key) || { name, email, papers: [], roles: new Set(), first: r.submitted_at, last: r.submitted_at };
      x.papers.push({ ref: r.ref, title: r.title || p.title || "",
        status: r.status === "withdrawn" ? "Withdrawn" : r.decision?.state === "sent" ? (AUTHOR_OUTCOME[r.decision.outcome] || "Decided") : "Under review" });
      x.roles.add(i === 0 ? "First author" : "Co-author");
      if (a.presenter) x.roles.add("Presenter");
      if (i === p.corresponding) x.roles.add("Corresponding");
      if ((r.submitted_at || "") < (x.first || "")) x.first = r.submitted_at;
      if ((r.submitted_at || "") > (x.last || "")) { x.last = r.submitted_at; x.name = name || x.name; }
      map.set(key, x);
    });
  }
  const people = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  pane.innerHTML = `<h1 style="font-size:1.9rem">Authors Database</h1>
    <p class="muted">Every author and co-author on a submitted abstract, for future conference mailings.</p>
    <div class="kpis"><div class="kpi"><b>${people.length}</b><span>People</span></div>
      <div class="kpi"><b>${people.filter((x) => x.email).length}</b><span>With email</span></div>
      <div class="kpi"><b>${subs.length}</b><span>Abstracts</span></div></div>
    <div class="toolbar">
      <input type="search" id="au-q" placeholder="Search name, email, ID or title" aria-label="Search authors">
      <span style="flex:1"></span>
      <button class="btn btn-ghost btn-sm" id="au-copy">Copy email list</button>
      <button class="btn btn-ghost btn-sm" id="au-csv">Export CSV</button></div>
    <div class="table-wrap"><table class="data"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Abstracts</th></tr></thead><tbody id="au-tb"></tbody></table></div>
    <p class="muted" id="au-n" style="font-size:.88rem"></p>`;
  const filtered = () => {
    const q = $("#au-q").value.trim().toLowerCase();
    return people.filter((x) => !q || [x.name, x.email, ...x.papers.flatMap((p) => [p.ref, p.title])].some((v) => (v || "").toLowerCase().includes(q)));
  };
  const draw = () => {
    const list = filtered();
    $("#au-tb").innerHTML = list.map((x) => `<tr><td>${esc(x.name || "—")}</td>
      <td>${x.email ? `<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : "—"}</td><td>${esc([...x.roles].join(", "))}</td>
      <td>${x.papers.map((p) => `<span class="mono">${esc(p.ref || "—")}</span> ${esc(p.title)} <small class="muted">(${esc(p.status)})</small>`).join("<br>")}</td></tr>`).join("")
      || `<tr><td colspan="4" class="empty">No authors match.</td></tr>`;
    $("#au-n").textContent = `${list.length} of ${people.length} shown`;
  };
  $("#au-q").addEventListener("input", draw);
  draw();
  $("#au-copy").addEventListener("click", guard(async () => {
    const list = filtered().map((x) => x.email).filter(Boolean);
    await navigator.clipboard.writeText(list.join(", "));
    toast(`${list.length} email address(es) copied`);
  }));
  $("#au-csv").addEventListener("click", () => {
    const head = ["name", "email", "roles", "submission_ids", "titles", "first_submitted", "last_submitted"];
    const csv = [head, ...filtered().map((x) => [x.name, x.email, [...x.roles].join("; "), x.papers.map((p) => p.ref).join("; "), x.papers.map((p) => p.title).join("; "), x.first, x.last])]
      .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    save(new Blob(["\ufeff" + csv], { type: "text/csv" }), `mastc2027_authors_database_${new Date().toISOString().slice(0, 10)}.csv`);
  });
}

// New submissions: sent in during the last 3 days and not yet opened by this organizer.
const seenKey = () => `mastc-seen-${UID}`;
const seen = () => new Set(JSON.parse(localStorage.getItem(seenKey()) || "[]"));
const markSeen = (id) => localStorage.setItem(seenKey(), JSON.stringify([...seen().add(id)]));
const isNew = (r, s = seen()) => r.status === "submitted" && !r.decision && r.submitted_at && Date.now() - new Date(r.submitted_at) < 3 * 864e5 && !s.has(r.id);
const newestFirst = (a, b) => (b.submitted_at || "").localeCompare(a.submitted_at || "");
// Where a submission is now, from the admin_submissions row.
function stage(r) {
  if (r.status === "draft") return "Draft";
  if (r.status === "withdrawn") return "Withdrawn";
  const d = r.decision?.state;
  if (d === "sent") return "Sent to author";
  if (d === "approved") return "Decided, not sent";
  if (d === "awaiting_ce" || r.review_done) return "With Chief Editor";
  if (d === "changes_requested") return "Back with reviewer";
  return r.reviewer ? "Under review" : "Awaiting a reviewer";
}

// ───────────── New submissions (organizers): last 7 days, newest first ─────────────
async function newSubs(pane) {
  const rows = (await rpc("admin_submissions")).filter((r) => r.status === "submitted" && r.submitted_at && Date.now() - new Date(r.submitted_at) < 7 * 864e5).sort(newestFirst);
  pane.innerHTML = `<h1 style="font-size:1.9rem">New submissions</h1>
    <p class="muted">Sent in during the last 7 days. Click one to open it.</p>
    <div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>Track</th><th>Submitted by</th><th>Submitted</th><th>Stage</th></tr></thead><tbody id="nw-tb"></tbody></table></div>
    <dialog id="det"><div class="dlg-body" id="det-body"></div><div class="dlg-foot"><button class="btn btn-ghost" id="det-close">Close</button></div></dialog>`;
  const draw = () => {
    const s = seen();
    count("new", rows.filter((r) => isNew(r, s)).length);
    $("#nw-tb").innerHTML = rows.map((r) => `<tr class="clickable" data-id="${r.id}" tabindex="0">
      <td class="mono">${esc(r.ref)}${isNew(r, s) ? ` <span class="chip chip-new">New</span>` : ""}</td>
      <td>${esc(r.title)}</td>
      <td><span class="chip ${trackClass(r.track_id)}"><span class="dot"></span>T${r.track_id}</span></td>
      <td>${esc(r.owner_email || "—")}</td><td>${esc(fmtET(r.submitted_at))}</td><td>${esc(stage(r))}</td></tr>`).join("")
      || `<tr><td colspan="6" class="empty">No new submissions in the last 7 days.</td></tr>`;
  };
  draw();
  const open = (id) => { markSeen(id); draw(); detail(rows.find((r) => r.id === id), [], true, () => go("new")); };
  $("#nw-tb").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) open(tr.dataset.id); });
  $("#nw-tb").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && e.key === "Enter") open(tr.dataset.id); });
  $("#det-close").addEventListener("click", () => $("#det").close());
}

// ───────────── Questions (organizers): the authors' chat ─────────────
async function questions(pane) {
  let list = [], cur = openChat, chat = null, drawn = "", timer;
  openChat = null;
  pane.innerHTML = `<h1 style="font-size:1.9rem">Questions</h1>
    <p class="muted">Questions from authors. They get your answer by email too.</p>
    <div class="qs"><div class="qs-list" id="q-list"></div><div class="panel qs-chat" id="q-chat"></div></div>`;
  const el = $("#q-chat");
  const drawList = () => {
    count("questions", list.filter((x) => x.waiting).length);
    $("#q-list").innerHTML = list.map((x) => `<button type="button" data-id="${x.id}" aria-pressed="${x.id === cur}">
      <strong>${esc(x.name || x.email)}</strong>${x.waiting ? ` <span class="chip chip-new">New</span>` : ""}
      <span class="qs-last">${esc(x.last)}</span><small>${esc(fmtET(x.last_at))}</small></button>`).join("") || `<p class="empty">No questions yet.</p>`;
  };
  // Redraws only the messages, so an answer being typed is never lost.
  const drawChat = () => {
    if (!chat) return (el.innerHTML = `<p class="empty">${list.length ? "Choose a question to read it." : "Questions will show here."}</p>`);
    if (el.dataset.id !== chat.id) {
      el.dataset.id = chat.id; drawn = "";
      el.innerHTML = `<h3 style="margin:0">${esc(chat.name || chat.email)}</h3>
        <p class="muted" style="font-size:.88rem;margin:2px 0 12px"><a href="mailto:${esc(chat.email)}">${esc(chat.email)}</a>${chat.papers.map((p) => `<br><span class="mono">${esc(p.ref)}</span> ${esc(p.title)}`).join("")}</p>
        <div class="chat-log" role="log" tabindex="0" aria-label="Messages"></div>
        <form><textarea rows="3" maxlength="4000" aria-label="Your answer" placeholder="Type your answer"></textarea>
          <div class="toolbar" style="margin:10px 0 0"><button class="btn btn-primary btn-sm">Send answer</button><button type="button" class="btn-link" id="q-done">No reply needed</button></div></form>`;
      const f = $("form", el), box = $("textarea", f), btn = $("button", f);
      enterSends(box);
      f.addEventListener("submit", guard(async (e) => {
        e.preventDefault();
        const body = box.value.trim(), id = chat.id;
        if (!body || btn.disabled) return;
        btn.disabled = true;
        try { const r = await rpc("admin_chat_reply", { p_thread: id, p_body: body }); box.value = ""; if (cur === id) chat = r; toast("Answer sent"); }
        finally { btn.disabled = false; }
        await load();
      }));
      $("#q-done", el).addEventListener("click", guard(async () => { await rpc("admin_chat_handled", { p_thread: chat.id }); await load(); }));
    }
    $("#q-done", el).hidden = !chat.waiting;
    const key = chat.messages.map((m) => m.id).join();
    if (key !== drawn) { drawn = key; const log = $(".chat-log", el); log.innerHTML = bubbles(chat.messages, "staff"); log.scrollTop = log.scrollHeight; }
  };
  const load = async () => {
    clearTimeout(timer);
    const id = cur;
    const [l, c] = await Promise.all([rpc("admin_chats"), id ? rpc("admin_chat", { p_thread: id }) : null]);
    if (!el.isConnected) return;
    list = l; drawList();
    if (id === cur) { chat = c; drawChat(); }
    again();
  };
  const again = () => { clearTimeout(timer); timer = setTimeout(() => { if (el.isConnected) document.hidden ? again() : load().catch(again); }, 15000); };
  $("#q-list").addEventListener("click", guard(async (e) => {
    const b = e.target.closest("[data-id]"); if (!b) return;
    cur = b.dataset.id; await load(); el.scrollIntoView({ block: "nearest" }); $("textarea", el)?.focus();
  }));
  await load();
}

// ───────────── Organizer exports (used on Paper status) ─────────────
const exportCsv = guard(async (list) => {
  const packets = await rpc("staff_packets", { p_ids: list.map((r) => r.id), p_purpose: "csv" });
  const byId = Object.fromEntries(packets.map((p) => [p.id, p]));
  const head = ["submission_id", "version", "title", "track", "secondary_topic", "authors", "corresponding_email", "presenters", "status", "review_state", "reviewer", "decision", "confirmation", "submitted_at"];
  const csv = [head, ...list.map((r) => { const p = byId[r.id] || {}; return [r.ref, r.version, r.title, trackName(PUB.tracks, r.track_id), p.secondary_topic, (p.authors || []).map((a) => personName(a) + (a.affiliation ? ` (${a.affiliation})` : "")).join("; "),
    p.authors?.[p.corresponding]?.email || "", presentersOf(p), r.status, STATE[r.review_state], r.reviewer, r.decision?.outcome ? OUTCOME[r.decision.outcome] : "", r.decision?.response || "", r.submitted_at]; })]
    .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  save(new Blob(["\ufeff" + csv], { type: "text/csv" }), `mastc2027_submissions_${new Date().toISOString().slice(0, 10)}.csv`);
});
const exportZip = guard(async (btn, all) => {
  const list = all.filter((r) => r.version > 0);
  if (!list.length) return toast("Nothing to download", true);
  btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const [{ default: JSZip }, packets] = await Promise.all([import("https://esm.sh/jszip@3.10.1"), rpc("staff_packets", { p_ids: list.map((r) => r.id), p_purpose: "zip" })]);
    const zip = new JSZip();
    for (const p of packets) zip.file(pdfName(p), (await abstractPdf(p, { trackName: p.track_name, conference: PUB.settings.name })).output("arraybuffer"));
    save(await zip.generateAsync({ type: "blob" }), `mastc2027_abstracts_${new Date().toISOString().slice(0, 10)}.zip`);
  } finally { btn.disabled = false; btn.textContent = "Download PDFs (ZIP)"; }
});

function alertList(title, items) {
  const d = Object.assign(document.createElement("dialog"), { innerHTML: `<div class="dlg-body"><p><strong>${esc(title)}</strong></p><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div><div class="dlg-foot"><button class="btn btn-ghost">Close</button></div>` });
  document.body.append(d); d.querySelector("button").addEventListener("click", () => { d.close(); d.remove(); }); d.showModal();
}

function save(blob, name) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function detail(r, reviewers, isAdmin, refresh) {
  const dlg = $("#det"), body = $("#det-body");
  body.innerHTML = `<p class="loading">Loading…</p>`; dlg.showModal();
  const [p, board] = await Promise.all([isAdmin ? rpc("staff_packets", { p_ids: [r.id], p_purpose: "view" }).then((x) => x[0]) : null, rpc("status_board")]);
  const [stage, stageCls, stageNote] = paperStatus(board.find((x) => x.id === r.id) || { status: r.status });
  const scr = r.screening || {};
  const eligible = reviewers.filter((u) => u.id !== r.reviewer_id);
  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:start;flex-wrap:wrap">
      <div><span class="eyebrow">${esc(r.ref)} · ${esc(r.owner_email || "")}</span><h2 style="font-size:1.4rem;margin:0">${esc(r.title)}</h2></div>
      <span class="${stageCls || "state-pill"}">${esc(stage)}</span></div>
    ${stageNote ? `<p class="muted" style="font-size:.9rem;margin:4px 0 0">${esc(stageNote)}</p>` : ""}
    <p class="muted" style="font-size:.9rem">Reviewer${(r.reviewer || "").includes(", ") ? "s" : ""}: <strong>${esc(r.reviewer || "unassigned")}</strong>${r.due_date ? ` · due ${esc(r.due_date)}` : ""} · Version ${r.version} · ${esc(trackName(PUB.tracks, r.track_id))}</p>
    ${p ? `${packetHtml(p)}<div class="toolbar" style="margin-top:12px"><button class="btn btn-ghost btn-sm" id="d-pdf">Download PDF</button>${p.attachment_path ? `<button class="btn btn-ghost btn-sm" id="d-att">Open author's attached PDF</button>` : ""}</div>` : `<p class="muted">Abstract text is available to administrators.</p>`}
    ${r.status === "submitted" ? `
    <p class="muted" style="font-size:.9rem">To add or remove reviewers, use the <strong>Assign papers</strong> tab.</p>
    ${isAdmin ? `<div class="panel"><h3>Initial screening</h3>
      <form id="d-scr">
        <label class="check"><input type="checkbox" name="eligible" ${scr.eligible !== false ? "checked" : ""}> Presenter is an eligible student</label>
        <label class="check"><input type="checkbox" name="in_scope" ${scr.in_scope !== false ? "checked" : ""}> Within transportation scope</label>
        <label class="check"><input type="checkbox" name="duplicate" ${scr.duplicate ? "checked" : ""}> Possible substantial duplicate</label>
        <div class="field" style="margin-top:10px"><label for="d-reason">Outcome reason</label><textarea id="d-reason" name="reason" style="min-height:70px">${esc(scr.reason || "")}</textarea></div>
        <p class="muted" style="font-size:.85rem">Flags don't reject. Flagged abstracts still go to the reviewer.</p>
        <button class="btn btn-ghost btn-sm">Record screening</button></form></div>
    <div class="panel"><h3>Request clarification from the author</h3>
      <form id="d-clar"><div class="field"><label for="d-cmsg">Message to author</label><textarea id="d-cmsg" required style="min-height:80px"></textarea></div>
        <div class="row"><div class="field"><label for="d-cdue">Response due (ET)</label><input id="d-cdue" type="datetime-local" required></div>
        <div class="field"><label class="check" style="margin-top:30px"><input type="checkbox" id="d-crev"> Allow a revised abstract</label></div></div>
        <button class="btn btn-ghost btn-sm">Send request</button></form></div>` : ""}` : ""}
    ${isAdmin && r.decision?.state === "sent" ? `<div class="panel"><h3>Follow-up decision</h3>
      <p class="muted" style="font-size:.9rem">Goes to the reviewer, then needs Chief Editor approval.</p>
      ${r.decision.outcome === "waitlisted" ? `<div class="toolbar"><select id="d-pout"><option value="accepted_oral">Promote to Oral</option><option value="accepted_poster">Promote to Poster</option></select>
        <label>Confirm by (ET) <input type="datetime-local" id="d-pdue"></label><button class="btn btn-dark btn-sm" id="d-promote">Start promotion</button></div>` : ""}
      <button class="btn btn-ghost btn-sm" id="d-correct">Open a correction</button></div>` : ""}`;

  $("#d-pdf")?.addEventListener("click", () => pdfOf(p));
  $("#d-att")?.addEventListener("click", guard(async () => {
    const { data, error } = await C.storage.from("abstract-files").createSignedUrl(p.attachment_path, 120);
    if (error) throw error; window.open(data.signedUrl, "_blank", "noopener");
  }));
  $("#d-assign")?.addEventListener("click", guard(async () => {
    const v = $("#d-rev").value; if (!v) return toast("Choose a reviewer", true);
    await rpc("admin_assign", { p_sub: r.id, p_reviewer: v }); toast("Assigned"); dlg.close(); refresh();
  }));
  $("#d-scr")?.addEventListener("submit", guard(async (e) => {
    e.preventDefault(); const f = e.target;
    const flagged = !f.eligible.checked || !f.in_scope.checked || f.duplicate.checked;
    await rpc("record_screening", { p_sub: r.id, p: { eligible: f.eligible.checked, in_scope: f.in_scope.checked, duplicate: f.duplicate.checked, outcome: flagged ? "flagged" : "clear", reason: f.reason.value } });
    toast(flagged ? "Screening recorded (flagged)" : "Screening recorded"); dlg.close(); refresh();
  }));
  $("#d-clar")?.addEventListener("submit", guard(async (e) => {
    e.preventDefault();
    await rpc("request_clarification", { p_sub: r.id, p_message: $("#d-cmsg").value, p_due: etToISO($("#d-cdue").value), p_allow_revision: $("#d-crev").checked });
    toast("Clarification request sent"); dlg.close(); refresh();
  }));
  $("#d-promote")?.addEventListener("click", guard(async () => {
    const due = $("#d-pdue").value; if (!due) return toast("Set a new confirmation deadline", true);
    await rpc("admin_new_decision", { p_sub: r.id, p_kind: "promotion", p_outcome: $("#d-pout").value, p_deadline: etToISO(due) });
    toast("Promotion sent to the reviewer"); dlg.close(); refresh();
  }));
  $("#d-correct")?.addEventListener("click", guard(async () => {
    if (!confirm("Open a correction? The reviewer will revise the decision and it must be approved again.")) return;
    await rpc("admin_new_decision", { p_sub: r.id, p_kind: "correction", p_outcome: null, p_deadline: null });
    toast("Correction opened"); dlg.close(); refresh();
  }));
}

// ───────────── Status board (reviewers, Chief Editor, chairs, admins) ─────────────
function paperStatus(r) {
  if (r.status === "withdrawn") return ["Withdrawn", ""];
  if (r.final) {
    const label = isAcc(r.final) ? "Accepted" : r.final === "waitlisted" ? "Waitlisted" : "Rejected";
    const stage = !r.sent_at ? "not yet released to the author" : !isAcc(r.final) ? `released ${fmtET(r.sent_at)}`
      : r.schedule_sent_at ? "decision, format and time sent" : r.format_sent_at ? "decision and format sent" : `decision released ${fmtET(r.sent_at)}`;
    return [label, isAcc(r.final) ? "badge-yes" : "badge-no", stage];
  }
  if (r.review_done) return ["Review complete, with Chief Editor", ""];
  if (r.ce_feedback) return ["Chief Editor feedback with reviewer", ""];
  if (r.with_reviewer) return ["Back with reviewer", ""];
  if (r.reviewer) return r.reviewer_response === "accepted" ? ["Accepted by reviewer, under review", ""] : ["Assigned, awaiting reviewer's answer", ""];
  if (r.declined) return ["Declined by reviewer, reassign", "badge-no", declinedNote(r.declined)];
  return ["Not assigned", "badge-no"];
}
const declinedNote = (x) => `${x.by || "Reviewer"} declined${x.note ? `: ${x.note}` : ""}`;

// Where one reviewer of a paper on the Assign papers tab is now.
function assignStage(r) {
  if (r.decision_state === "approved") return ["Decided, not sent yet", "badge-yes"];
  if (r.decision_state === "awaiting_ce") return ["Review in, with Chief Editor", "badge-yes"];
  if (r.decision_state === "changes_requested") return ["Back with reviewer", ""];
  if (r.response === "accepted" || r.decision_state === "draft") return ["Accepted, reviewing", ""];
  return ["Awaiting answer", ""];
}

let statusView = null, statusFilter = "";
async function status(pane) {
  const org = asOrg();
  const [all, subList] = await Promise.all([rpc("status_board"), org ? rpc("admin_submissions") : []]);
  const sub = Object.fromEntries(subList.map((r) => [r.id, r]));
  if (org) all.sort((a, b) => newestFirst(sub[a.id] || {}, sub[b.id] || {}));
  const queued = subList.filter((r) => r.review_state === "queue").length;
  if (org) count("new", subList.filter((r) => isNew(r)).length);
  const isMine = (r) => r.mine || r.mine_ce || (roles.has("chief_editor") && r.review_done && !r.ce_done && !r.mine);
  const mineRows = all.filter(isMine);
  if (!statusView) statusView = mineRows.length ? "mine" : "all";
  const rows = statusView === "mine" ? mineRows : all;
  const live = rows.filter((r) => r.status !== "withdrawn");
  const k = {
    total: live.length,
    reviewing: live.filter((r) => r.reviewer && !r.review_done && !r.ce_done).length,
    ce: live.filter((r) => r.review_done && !r.ce_done).length,
    acc: live.filter((r) => r.ce_done && isAcc(r.final)).length,
    rej: live.filter((r) => r.ce_done && !isAcc(r.final)).length,
    sent: live.filter((r) => r.sent_at).length,
    none: live.filter((r) => !r.reviewer && !r.ce_done).length,
    pres: live.filter((r) => r.pres).length,
  };
  pane.innerHTML = `<h1 style="font-size:1.9rem">Paper status</h1>
    <div class="toolbar" role="tablist" aria-label="Which papers">
      <button class="btn btn-sm ${statusView === "mine" ? "btn-dark" : "btn-ghost"}" data-view="mine" role="tab" aria-selected="${statusView === "mine"}">My papers (${mineRows.length})</button>
      <button class="btn btn-sm ${statusView === "all" ? "btn-dark" : "btn-ghost"}" data-view="all" role="tab" aria-selected="${statusView === "all"}">All paper updates (${all.length})</button></div>
    <p class="muted">${statusView === "mine"
      ? "Papers you're working on."
      : "Where every paper stands."}</p>
    <div class="kpis" role="group" aria-label="Filter papers by status">
      ${[...(org ? [["new", subList.filter((r) => isNew(r)).length, "New submissions"]] : []), ["", k.total, "Papers"], ["none", k.none, "Awaiting a reviewer"], ["reviewing", k.reviewing, "Under review"], ["ce", k.ce, "With Chief Editor"],
        ["acc", k.acc, "Accepted", "color:var(--ok, #1a7f37)"], ["rej", k.rej, "Rejected", "color:var(--danger)"], ["sent", k.sent, "Sent to author"], ["pres", k.pres, "Presentation details sent"]]
        .map(([f, n, label, css]) => `<button type="button" class="kpi" data-kpi="${f}" aria-pressed="${f === ""}"><b${css ? ` style="${css}"` : ""}>${n}</b><span>${label}</span></button>`).join("")}
    </div>
    <div class="toolbar">
      <input type="search" id="sb-q" placeholder="Search ID, title or reviewer" aria-label="Search">
      <select id="sb-f" aria-label="Filter by status"><option value="">All papers</option>${org ? `<option value="new">New</option><option value="flagged">Flagged in screening</option><option value="clar">Clarification open</option><option value="late">Late window</option>` : ""}<option value="none">Awaiting a reviewer</option><option value="reviewing">Under review</option>
        <option value="ce">With Chief Editor</option><option value="acc">Accepted</option><option value="rej">Rejected</option><option value="sent">Sent to author</option><option value="pres">Presentation details sent</option><option value="withdrawn">Withdrawn</option></select>
      ${org ? `<span style="flex:1"></span><button class="btn btn-ghost btn-sm" id="zip">Download PDFs (ZIP)</button><button class="btn btn-ghost btn-sm" id="csv">Export CSV</button>
        ${queued ? `<button class="btn btn-dark btn-sm" id="route">Route queued abstracts (${queued})</button>` : ""}` : ""}
    </div>
    <div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>Track</th><th>Reviewer</th><th>Review</th><th>Chief Editor</th><th>Sent to author</th><th>Paper status</th><th>Presentation</th></tr></thead><tbody id="sb-tb"></tbody></table></div>
    <p class="muted" id="sb-n" style="font-size:.88rem"></p>
    <dialog id="det"><div class="dlg-body" id="det-body"></div><div class="dlg-foot"><button class="btn btn-ghost" id="det-close">Close</button></div></dialog>`;
  const match = (r, f) => ({
    none: !r.reviewer && !r.ce_done && r.status !== "withdrawn", reviewing: r.reviewer && !r.review_done && !r.ce_done && r.status !== "withdrawn",
    ce: r.review_done && !r.ce_done && r.status !== "withdrawn", acc: r.ce_done && isAcc(r.final), rej: r.ce_done && !isAcc(r.final), sent: !!r.sent_at, pres: !!r.pres, withdrawn: r.status === "withdrawn",
    new: isNew(sub[r.id] || {}), flagged: r.status !== "withdrawn" && sub[r.id]?.screening?.outcome === "flagged",
    clar: !!sub[r.id]?.clarification && !sub[r.id].clarification.responded_at, late: r.status !== "withdrawn" && sub[r.id]?.window === "late",
  })[f];
  let shown = rows;
  const draw = () => {
    const q = $("#sb-q").value.trim().toLowerCase(), f = $("#sb-f").value;
    const list = shown = rows.filter((r) => (!q || [r.ref, r.title, r.reviewer, sub[r.id]?.owner_email].some((x) => (x || "").toLowerCase().includes(q))) && (!f || match(r, f)));
    const s = seen();
    $$("[data-kpi]", pane).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kpi === f)));
    $("#sb-tb").innerHTML = list.map((r) => {
      const [st, cls, note] = paperStatus(r), x = sub[r.id];
      return `<tr${x ? ` class="clickable" data-id="${r.id}" tabindex="0"` : ""}>
        <td class="mono">${esc(r.ref || "—")}${x && isNew(x, s) ? ` <span class="chip chip-new">New</span>` : ""}${x?.window === "late" ? ` <span class="chip">late</span>` : ""}</td>
        <td>${esc(r.title || "")}${x?.screening?.outcome === "flagged" ? ` <span class="chip">flagged</span>` : ""}${x?.clarification && !x.clarification.responded_at ? ` <span class="chip">clarification</span>` : ""}${r.mine ? ` <span class="chip">your review</span>` : ""}${r.mine_ce ? ` <span class="chip">your decision</span>` : ""}</td>
        <td>${r.track_id ? `<span class="chip ${trackClass(r.track_id)}"><span class="dot"></span>T${r.track_id}</span>` : "—"}</td>
        <td>${r.status === "withdrawn" ? `<span class="muted">—</span>` : esc(r.reviewer || "Not assigned")}</td>
        <td>${r.review_done ? `<span class="badge-yes">Reviewed, forwarded to Chief Editor</span><br><small class="muted">Recommended ${esc(OUTCOME[r.recommended] || "—")}${r.review_at ? ` · ${esc(fmtET(r.review_at))}` : ""}</small>`
          : r.with_reviewer ? `Revising<br><small class="muted">Chief Editor feedback</small>`
          : r.reviewer && r.status !== "withdrawn" ? `${r.reviewer_response === "accepted" ? "Accepted, in progress" : "Awaiting reviewer's answer"}${r.due_date ? `<br><small class="muted">due ${esc(r.due_date)}</small>` : ""}` : "—"}</td>
        <td>${r.ce_done ? `<span class="badge-yes">Decided</span><br><small class="muted">${esc(OUTCOME[r.final] || "")}${r.recommended && isAcc(r.recommended) !== isAcc(r.final) ? " (changed)" : ""}</small>`
          : r.review_done ? "Pending" : r.ce_feedback ? "Feedback sent" : "—"}</td>
        <td>${r.sent_at ? `<span class="badge-yes">Yes</span><br><small class="muted">${esc(fmtET(r.sent_at))}</small>` : r.status === "withdrawn" ? "—"
          : "Not yet"}</td>
        <td><span class="${cls}">${esc(st)}</span>${note ? `<br><small class="muted">${esc(note)}</small>` : ""}${r.response ? `<br><small class="muted">presenter ${esc(r.response)}</small>` : ""}</td>
        <td>${r.pres ? `<strong>${r.final === "accepted_oral" ? "Oral" : "Poster"}</strong><br><small>${esc(fmtDay(r.pres.day))}${r.pres.start ? `, ${esc(hhmm(r.pres.start))}${r.pres.end ? `–${esc(hhmm(r.pres.end))}` : ""}` : ""}${r.pres.room ? `<br>${esc(r.pres.room)}` : ""}${r.pres.session ? `<br>${esc(r.pres.session)}` : ""}${r.pres.pres_zone ? `<br>Zone ${esc(r.pres.pres_zone)}` : ""}${r.pres.poster_number ? `, poster ${esc(r.pres.poster_number)}` : ""}${r.schedule_sent_at ? `<br><span class="muted">sent to author ${esc(fmtET(r.schedule_sent_at))}</span>` : ""}</small>`
          : r.ce_done && isAcc(r.final) && r.sent_at ? `<small class="muted">Details not sent yet</small>` : "—"}</td></tr>`;
    }).join("") || `<tr><td colspan="9" class="empty">No papers match.</td></tr>`;
    $("#sb-n").textContent = `${list.length} of ${rows.length} shown`;
  };
  $$(".toolbar input, .toolbar select", pane).forEach((x) => x.addEventListener("input", draw));
  $$("[data-view]", pane).forEach((b) => b.addEventListener("click", () => { statusView = b.dataset.view; go("status"); }));
  const open = (id) => { markSeen(id); draw(); const n = subList.filter((r) => isNew(r)).length; count("new", n); const nb = $('[data-kpi="new"] b', pane); if (nb) nb.textContent = n; detail(sub[id], [], true, () => go("status")); };
  $("#sb-tb").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && e.key === "Enter" && e.target === tr) open(tr.dataset.id); });
  $("#det-close")?.addEventListener("click", () => $("#det").close());
  $("#csv")?.addEventListener("click", () => exportCsv(shown.map((r) => sub[r.id]).filter(Boolean)));
  $("#zip")?.addEventListener("click", (e) => exportZip(e.target, shown.map((r) => sub[r.id]).filter(Boolean)));
  $("#route")?.addEventListener("click", guard(async () => { const r = await rpc("admin_route_queue"); toast(`${r.assigned} abstract(s) assigned`); go("status"); }));
  $("#sb-tb").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) open(tr.dataset.id); });
  $$("[data-kpi]", pane).forEach((b) => b.addEventListener("click", () => {
    // New papers usually aren't "mine" yet, so show them from all papers.
    if (b.dataset.kpi === "new" && statusView === "mine") { statusView = "all"; statusFilter = "new"; return go("status"); }
    const f = $("#sb-f");
    f.value = b.dataset.kpi && f.value === b.dataset.kpi ? "" : b.dataset.kpi;
    draw();
  }));
  if (statusFilter) { $("#sb-f").value = statusFilter; statusFilter = ""; }
  draw();
}

// Opens the author's attached PDF through a short-lived signed link.
const openAttachment = guard(async (path) => {
  const { data, error } = await C.storage.from("abstract-files").createSignedUrl(path, 300);
  if (error) throw new Error("The attached PDF could not be opened: " + error.message);
  window.open(data.signedUrl, "_blank", "noopener");
});

// ───────────── Reviewer ─────────────
// The paper a reviewer has open, so saving a draft brings them back to it.
let openAssignment = null;

const needsAnswer = (a) => a.response !== "accepted" && !a.decision;
function myStatus(a) {
  const d = a.decision || {};
  if (needsAnswer(a)) return ["Accept or decline", "badge-no"];
  if (["approved", "sent"].includes(d.state)) return [`Decided: ${OUTCOME[d.outcome] || d.outcome}`, isAcc(d.outcome) ? "badge-yes" : "badge-no"];
  if (d.state === "awaiting_ce") return ["Submitted, with Chief Editor", ""];
  if (d.state === "changes_requested") return [d.ce_proposed_outcome ? "Chief Editor feedback: accept or revise" : "Sent back to you", "badge-no"];
  if (d.state === "draft") return ["Draft saved", ""];
  return ["Not started", ""];
}
const isTodo = (a) => !a.decision || ["draft", "changes_requested"].includes(a.decision.state);
async function answerAssignment(a, accept) {
  if (accept) { await rpc("reviewer_respond", { p_assignment: a.assignment_id, p_accept: true }); toast("Accepted. You can start the review."); return true; }
  const note = prompt(`Decline ${a.ref}? It goes back to the organizers to reassign.\n\nReason (optional):`);
  if (note === null) return false;
  await rpc("reviewer_respond", { p_assignment: a.assignment_id, p_accept: false, p_note: note });
  toast("Declined. The organizers have been told."); return true;
}

async function reviews(pane) {
  const list = await rpc("reviewer_queue");
  const st = (a) => a.decision?.state;
  const todo = list.filter(isTodo);
  count("reviews", todo.length);
  const current = list.find((a) => a.assignment_id === openAssignment);
  if (current) return reviewPaper(pane, current);
  openAssignment = null;
  const today = new Date().toISOString().slice(0, 10);
  let mode = todo.length ? "todo" : "all";
  // Count tiles double as filters for the table below.
  const MODES = { all: ["Assigned to you", () => true], todo: ["To review", isTodo],
    ce: ["With Chief Editor", (a) => st(a) === "awaiting_ce"], decided: ["Decided", (a) => ["approved", "sent"].includes(st(a))] };
  pane.innerHTML = `<h1 style="font-size:1.9rem">Reviews</h1>
    <p class="muted">Papers assigned to you. Open one to review.</p>
    <div class="kpis">${Object.entries(MODES).map(([k, [l, f]]) =>
      `<button type="button" class="kpi" data-mode="${k}" aria-pressed="false"><b>${list.filter(f).length}</b><span>${l}</span></button>`).join("")}</div>
    ${list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>Track</th><th>Due</th><th>Status</th><th></th></tr></thead><tbody id="ap"></tbody></table></div>`
      : `<div class="card empty">No papers assigned yet. You'll get an email when one is.</div>`}`;
  if (!list.length) return;
  const draw = () => {
    $$("[data-mode]", pane).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    const rows = list.filter(MODES[mode][1]);
    $("#ap").innerHTML = rows.map((a) => {
      const [label, cls] = myStatus(a), late = isTodo(a) && a.due_date && a.due_date < today;
      return `<tr class="clickable" data-a="${a.assignment_id}" tabindex="0">
        <td class="mono">${esc(a.ref)}</td><td>${esc(a.packet.title)}</td>
        <td>${a.packet.track_id ? `<span class="chip ${trackClass(a.packet.track_id)}"><span class="dot"></span>T${a.packet.track_id}</span>` : esc(a.packet.track_name || "")}</td>
        <td>${esc(a.due_date || "—")}${late ? ` <span class="badge-no">overdue</span>` : ""}</td>
        <td><span class="${cls}">${esc(label)}</span></td>
        <td>${needsAnswer(a) ? `<div class="toolbar" style="margin:0;flex-wrap:nowrap"><button class="btn btn-sm btn-primary" data-ans="1" data-id="${a.assignment_id}">Accept</button><button class="btn btn-sm btn-ghost" data-ans="0" data-id="${a.assignment_id}">Decline</button></div>`
          : `<button class="btn btn-sm ${isTodo(a) ? "btn-primary" : "btn-ghost"}" data-a="${a.assignment_id}">${isTodo(a) ? (st(a) ? "Continue" : "Start review") : "Open"}</button>`}</td></tr>`;
    }).join("") || `<tr><td colspan="6" class="empty">${mode === "todo" ? "Nothing left to review." : "No papers here."}</td></tr>`;
  };
  $$("[data-mode]", pane).forEach((b) => b.addEventListener("click", () => { mode = b.dataset.mode; draw(); }));
  const open = (id) => { openAssignment = id; reviewPaper(pane, list.find((a) => a.assignment_id === id)); };
  $("#ap").addEventListener("click", guard(async (e) => {
    const b = e.target.closest("[data-ans]");
    if (b) { if (await answerAssignment(list.find((a) => a.assignment_id === b.dataset.id), b.dataset.ans === "1")) go("reviews"); return; }
    const t = e.target.closest("[data-a]"); if (t) open(t.dataset.a);
  }));
  $("#ap").addEventListener("keydown", (e) => { const t = e.target.closest("tr[data-a]"); if (t && e.key === "Enter") open(t.dataset.a); });
  draw();
}

function reviewPaper(pane, a) {
  pane.innerHTML = `<p style="margin:0 0 12px"><button class="btn-link" id="back">← Back to Reviews</button></p>
    <h1 style="font-size:1.6rem;margin-bottom:4px">${esc(a.ref)}</h1><div id="rv"></div>`;
  $("#back").addEventListener("click", () => { openAssignment = null; go("reviews"); });
  reviewForm(a, $("#rv"));
  window.scrollTo(0, 0);
}

function reviewForm(a, el) {
  const r = a.review || {}, d = a.decision || {};
  const locked = ["awaiting_ce", "approved", "sent"].includes(d.state);
  const blind = !a.packet.authors;
  const base = (o) => (isAcc(o) ? "accepted" : o);
  const choices = ["accepted", "declined", ...(d.outcome && !["accepted", "declined"].includes(base(d.outcome)) ? [d.outcome] : [])];
  const rec = d.recommended_outcome || d.outcome;
  const cur = locked ? rec : d.outcome;
  const changed = rec && d.outcome && isAcc(rec) !== isAcc(d.outcome);
  el.innerHTML = `<div class="split">
    <div>${packetHtml(a.packet, { blindNote: blind })}
      <div class="toolbar" style="margin-top:12px"><button class="btn btn-ghost btn-sm" id="r-pdf">Download abstract PDF</button>
        ${a.packet.attachment_path ? `<button class="btn btn-ghost btn-sm" id="r-att">Open the author's paper (PDF)</button>` : ""}
        ${!locked ? `<button class="btn btn-ghost btn-sm" id="r-conflict">Declare a conflict</button>` : ""}</div>
      ${a.screening?.outcome === "flagged" ? `<div class="alert alert-warn" style="margin-top:12px"><strong>Screening flag:</strong> ${esc(a.screening.reason || "")}</div>` : ""}
      ${a.clarification ? `<div class="panel" style="margin-top:12px"><h3>Clarification</h3>${paras(a.clarification.message)}
        ${a.clarification.response ? `<p><strong>Author response:</strong></p>${paras(a.clarification.response)}` : `<p class="muted">Awaiting the author's response (due ${esc(fmtET(a.clarification.due_at))}).</p>`}</div>` : ""}
    </div>
    ${needsAnswer(a) ? `<div class="panel"><h3>Will you review this paper?</h3>
      <p class="muted" style="font-size:.88rem">Due ${esc(a.due_date || "—")}.</p>
      <div class="toolbar"><button type="button" class="btn btn-primary" id="r-yes">Accept</button><button type="button" class="btn btn-ghost" id="r-no">Decline</button></div></div>` : ""}
    <form id="rf" class="panel" novalidate${needsAnswer(a) ? " hidden" : ""}>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 style="margin:0">${d.kind && d.kind !== "initial" ? (d.kind === "promotion" ? "Waitlist promotion" : "Correction") : "Your review"}</h3>
        <span class="state-pill" data-s="${d.state || ""}">${esc(myStatus(a)[0])}</span></div>
      <p class="muted" style="font-size:.88rem">Due ${esc(a.due_date || "—")}.</p>
      ${d.state === "changes_requested" ? `<div class="alert alert-warn"><strong>Feedback from the Chief Editor on your review</strong>${paras(d.ce_comment)}
        ${d.ce_proposed_outcome ? `<p style="margin:.6em 0 0">Chief Editor's decision: <strong>${esc(CE_DECISION[d.ce_proposed_outcome] || d.ce_proposed_outcome)}</strong></p>
          <div class="toolbar" style="margin-top:10px"><button type="button" class="btn btn-primary" id="r-accept-ce">Accept the Chief Editor's decision</button></div>
          <p class="muted" style="font-size:.85rem;margin:6px 0 0">Or change your review below and submit it again.</p>` : ""}</div>` : ""}
      <fieldset style="border:none;padding:0;margin:0 0 14px" ${locked ? "disabled" : ""}>
        <legend class="sr-only">Review</legend>
        <div class="field"><span class="label" style="font-weight:600">Recommendation <span class="req">*</span></span>
          <div class="toolbar" role="radiogroup" aria-label="Recommendation" style="margin:6px 0 0">
            ${choices.map((k) => `<label class="check" style="margin-right:18px"><input type="radio" name="outcome" value="${k}" ${base(cur) === k ? "checked" : ""}> ${esc(OUTCOME[k])}</label>`).join("")}</div>
          <span class="hint">Your recommendation is subject to the Chief Editor's final decision.</span>
          <span class="error-text" id="outcome-err"></span></div>
        <div class="field" id="fmt-field" ${isAcc(cur) ? "" : "hidden"}><span class="label" style="font-weight:600">Presentation format <span class="req">*</span></span>
          <div class="toolbar" role="radiogroup" aria-label="Presentation format" style="margin:6px 0 0">
            <label class="check" style="margin-right:18px"><input type="radio" name="format" value="poster" ${cur === "accepted_poster" ? "checked" : ""}> Poster</label>
            <label class="check" style="margin-right:18px"><input type="radio" name="format" value="oral" ${cur === "accepted_oral" ? "checked" : ""}> Oral presentation</label></div>
          <span class="hint">How the abstract should be presented if accepted. The Chief Editor can change it.</span>
          <span class="error-text" id="format-err"></span></div>
        <div class="field"><label for="author_message">Review and feedback <span class="req">*</span></label>
          <span class="hint">Shared with the author. Keep it constructive.</span>
          <textarea id="author_message" name="author_message" style="min-height:200px">${esc(d.author_message || "")}</textarea><span class="error-text" id="author_message-err"></span></div>
        <div class="field"><label for="confidential_notes">Confidential comments to the Chief Editor (optional)</label>
          <span class="hint">Never shown to the author.</span>
          <textarea id="confidential_notes" name="confidential_notes" style="min-height:80px">${esc(r.confidential_notes || "")}</textarea></div>
      </fieldset>
      ${["approved", "sent"].includes(d.state) ? `<div class="alert ${isAcc(d.outcome) ? "alert-ok" : "alert-warn"}"><strong>Chief Editor's final decision: ${esc(OUTCOME[d.outcome] || d.outcome)}</strong>
          <p style="margin:.4em 0 0">${changed ? `The Chief Editor changed your recommendation of ${esc(OUTCOME[rec])}.` : "The Chief Editor accepted your recommendation."}
          ${d.state === "sent" ? `Sent to the author ${esc(fmtET(d.sent_at))}.` : "The organizers will send it to the author."}</p>
          ${d.decision_message ? `<p style="margin:.6em 0 .3em"><strong>Decision message for the author:</strong></p><div class="preview" style="padding:12px;font-size:.92rem">${esc(d.decision_message)}</div>` : ""}
          ${d.ce_comment ? `<p style="margin:.6em 0 0"><strong>Chief Editor's notes:</strong></p>${paras(d.ce_comment)}` : ""}
</div>`
        : d.state === "awaiting_ce" ? `<div class="alert alert-info">Submitted to the Chief Editor. You recommended <strong>${esc(OUTCOME[rec] || "—")}</strong>. You'll get an email when the final decision is made.</div>`
        : `<div class="toolbar"><button type="button" class="btn btn-ghost" id="r-save">Save draft</button><button type="button" class="btn btn-primary" id="r-submit">Submit to Chief Editor</button></div>`}
      ${historyHtml(d.history)}
    </form></div>`;
  $("#r-pdf").addEventListener("click", () => pdfOf(a.packet));
  $("#r-att")?.addEventListener("click", () => openAttachment(a.packet.attachment_path));
  $$('input[name="outcome"]', el).forEach((x) => x.addEventListener("change", () => { $("#fmt-field").hidden = x.value !== "accepted"; }));
  const chosen = () => {
    const o = $('input[name="outcome"]:checked', el)?.value || "", f = $('input[name="format"]:checked', el)?.value;
    return o === "accepted" && f ? `accepted_${f}` : o;
  };
  const payload = () => ({ outcome: chosen(), author_message: $("#author_message").value, confidential_notes: $("#confidential_notes").value });
  const reload = () => go("reviews");
  $("#r-save")?.addEventListener("click", guard(async () => {
    await rpc("save_review", { p_assignment: a.assignment_id, p: payload() }); toast("Draft saved"); reload();
  }));
  $("#r-submit")?.addEventListener("click", guard(async () => {
    $$(".error-text", el).forEach((x) => (x.textContent = ""));
    const p = payload();
    if (!p.outcome || p.outcome === "accepted" || !p.author_message.trim()) {
      if (!p.outcome) $("#outcome-err").textContent = "Choose Accept or Reject.";
      if (p.outcome === "accepted") $("#format-err").textContent = "Choose Poster or Oral presentation.";
      if (!p.author_message.trim()) $("#author_message-err").textContent = "Write your review.";
      return toast("Complete the highlighted items", true);
    }
    if (!confirm(`Submit your review with a recommendation to ${OUTCOME[p.outcome]}? You can't edit it unless the Chief Editor sends it back.`)) return;
    await rpc("save_review", { p_assignment: a.assignment_id, p });
    const res = await rpc("submit_recommendation", { p_assignment: a.assignment_id });
    if (!res.ok) { Object.entries(res.errors).forEach(([k, v]) => { const t = $(`#${k}-err`); if (t) t.textContent = v; }); return toast("Complete the highlighted items", true); }
    toast("Submitted to the Chief Editor"); openAssignment = null; reload();
  }));
  $("#r-accept-ce")?.addEventListener("click", guard(async () => {
    if (!confirm(`Accept the Chief Editor's decision (${CE_DECISION[d.ce_proposed_outcome]})? It becomes the final decision.`)) return;
    await rpc("reviewer_accept_feedback", { p_assignment: a.assignment_id, p_email: null });
    toast("Decision is final. The organizers will send it to the author.");
    openAssignment = null; reload();
  }));
  $("#r-yes")?.addEventListener("click", guard(async () => { if (await answerAssignment(a, true)) reload(); }));
  $("#r-no")?.addEventListener("click", guard(async () => { if (await answerAssignment(a, false)) { openAssignment = null; reload(); } }));
  $("#r-conflict")?.addEventListener("click", guard(async () => {
    const note = prompt("Briefly describe the conflict (for example: my advisee, same lab, coauthor). The abstract will be reassigned.");
    if (note === null) return;
    await rpc("declare_conflict", { p_assignment: a.assignment_id, p_note: note }); toast("Conflict recorded; abstract returned for reassignment"); openAssignment = null; reload();
  }));
}

// ───────────── Chief Editor ─────────────
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");
function noticeSteps(x) {
  if (!isAcc(x.outcome)) return "";
  if (x.response === "declined") return `<br><span class="badge-no">Presenter declined</span>`;
  return `<br><span class="muted">2. Presentation details (oral or poster, date, time, venue), sent by the organizer: ${x.schedule_sent_at ? `sent ${esc(fmtET(x.schedule_sent_at))}` : "not sent yet"}.</span>
    ${x.response === "confirmed" ? `<br><span class="badge-yes">Presenter confirmed</span>` : ""}`;
}
// Times in 15-minute steps, 7:00 AM to 8:00 PM, as a dropdown.
const TIMES = Array.from({ length: 53 }, (_, i) => { const m = 420 + i * 15; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; });
const ampm = (t) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const timeSelect = (key, id, cur) => {
  const v = hhmm(cur), opts = v && !TIMES.includes(v) ? [v, ...TIMES] : TIMES;
  return `<select id="slot-${key}-${id}"><option value="">—</option>${opts.map((t) => `<option value="${t}" ${t === v ? "selected" : ""}>${ampm(t)}</option>`).join("")}</select>`;
};

function slotForm(x) {
  const id = x.decision_id, days = [PUB.settings.day1, PUB.settings.day2];
  return `<div class="toolbar" style="margin-top:8px;align-items:end">
    <label>Day <select id="slot-day-${id}"><option value="">Choose…</option>${days.map((d) => `<option value="${d}" ${x.pres_day === d ? "selected" : ""}>${esc(fmtDay(d))}</option>`).join("")}</select></label>
    <label>Start ${timeSelect("start", id, x.pres_start)}</label>
    <label>End ${timeSelect("end", id, x.pres_end)}</label>
    <label>Venue / room <input type="text" list="sc-rooms" id="slot-room-${id}" value="${esc(x.pres_room || "")}" placeholder="Pick or type" style="max-width:200px"></label>
    ${x.outcome === "accepted_poster"
      ? `<label>Zone <input type="text" list="sc-zones" id="slot-zone-${id}" value="${esc(x.pres_zone || "")}" placeholder="e.g. B" style="max-width:90px"></label>
    <label>Poster number <input type="text" id="slot-pno-${id}" value="${esc(x.poster_number || "")}" placeholder="e.g. 14" style="max-width:90px"></label>`
      : `<label>Session <input type="text" list="sc-sessions" id="slot-session-${id}" value="${esc(x.pres_session || "")}" placeholder="Pick or type" style="max-width:240px"></label>`}
    <button class="btn btn-ghost btn-sm" data-slot="${id}">Save</button></div>`;
}

// ───────────── Assign papers (Chief Editors and organizers) ─────────────
// Which list the Assign papers tiles show: open, assigned, all or reviewers.
let assignView = "all";
async function assign(pane) {
  const { papers, reviewers } = await rpc("assign_queue");
  const open = papers.filter((p) => !p.reviewers.length);
  count("assign", open.length);
  const list = assignView === "all" ? papers : assignView === "assigned" ? papers.filter((p) => p.reviewers.length) : open;
  const opts = (p) => `<option value="">Choose a reviewer…</option>${reviewers.filter((u) => !p.reviewers.some((r) => r.reviewer_id === u.id))
    .map((u) => `<option value="${u.id}">${esc(u.name)} (${u.open} open)</option>`).join("")}`;
  const who = (p) => p.reviewers.length ? p.reviewers.map((r) => { const [l, c] = assignStage(r); return `<div class="rev-line">${esc(r.name)}
      ${p.decided ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-rm="${r.assignment_id}" aria-label="Remove ${esc(r.name)} from ${esc(p.ref)}" title="Remove">✕</button>`}
      <br><small class="${c || "muted"}">${esc(l)}</small>${r.due_date ? ` <small class="muted">· due ${esc(r.due_date)}</small>` : ""}</div>`; }).join("")
    : p.declined ? `<span class="badge-no">Declined, reassign</span><br><small class="muted">${esc(declinedNote(p.declined))}</small>` : `<span class="badge-no">Not assigned</span>`;
  pane.innerHTML = `<h1 style="font-size:1.9rem">Assign papers</h1>
    <p class="muted">Each paper can have two or more reviewers. Use <strong>Add reviewer</strong> on any paper, or ✕ to remove one.</p>
    <div class="kpis">${[["open", open.length, "Not assigned", "color:var(--danger)"], ["assigned", papers.length - open.length, "Assigned"],
      ["all", papers.length, "All papers"], ["reviewers", reviewers.length, "Reviewers"]]
      .map(([k, n, l, css]) => `<button type="button" class="kpi" data-v="${k}" aria-pressed="${assignView === k}"><b${css ? ` style="${css}"` : ""}>${n}</b><span>${l}</span></button>`).join("")}</div>
    ${reviewers.length ? "" : `<div class="alert alert-warn">No reviewers yet. An organizer adds them under Staff.</div>`}
    ${assignView === "reviewers" ? `<div class="table-wrap"><table class="data"><thead><tr><th>Reviewer</th><th>Open papers</th></tr></thead><tbody>
      ${[...reviewers].sort((a, b) => b.open - a.open).map((u) => `<tr><td>${esc(u.name)}</td><td>${u.open}</td></tr>`).join("")
        || `<tr><td colspan="2" class="empty">No reviewers yet.</td></tr>`}</tbody></table></div>` : `<div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>Track</th><th>Reviewers</th><th>Add a reviewer</th></tr></thead><tbody>
    ${list.map((p) => `<tr><td class="mono">${esc(p.ref || "—")}</td><td>${esc(p.title || "")}</td>
      <td>${p.track_id ? `<span class="chip ${trackClass(p.track_id)}"><span class="dot"></span>T${p.track_id}</span>` : "—"}</td>
      <td>${who(p)}</td>
      <td>${p.decided ? `<span class="badge-yes">Decided</span>` : `<div class="toolbar" style="margin:0;flex-wrap:nowrap"><select id="as-${p.id}" aria-label="Reviewer for ${esc(p.ref)}">${opts(p)}</select>
        <button class="btn btn-dark btn-sm" data-assign="${p.id}">Add reviewer</button></div>`}</td></tr>`).join("")
      || `<tr><td colspan="5" class="empty">${assignView === "open" ? "Every paper has a reviewer." : "No papers here."}</td></tr>`}</tbody></table></div>`}`;
  pane.onclick = guard(async (e) => {
    const v = e.target.closest("[data-v]"); if (v) { assignView = v.dataset.v; return go("assign"); }
    const rm = e.target.closest("[data-rm]");
    if (rm) {
      const p = papers.find((x) => x.reviewers.some((r) => r.assignment_id === rm.dataset.rm)), r = p.reviewers.find((x) => x.assignment_id === rm.dataset.rm);
      if (!confirm(`Remove ${r.name} from ${p.ref}? Their review in progress will be closed.`)) return;
      rm.disabled = true;
      await rpc("admin_remove_reviewer", { p_assignment: r.assignment_id });
      toast(`${r.name} removed from ${p.ref}`); return go("assign");
    }
    const b = e.target.closest("[data-assign]"); if (!b) return;
    const id = b.dataset.assign, rev = $(`#as-${id}`).value, p = papers.find((x) => x.id === id);
    if (!rev) return toast("Choose a reviewer", true);
    b.disabled = true;
    await rpc("admin_add_reviewer", { p_sub: id, p_reviewer: rev });
    toast(`${p.ref}: ${reviewers.find((u) => u.id === rev)?.name || "reviewer"} added`); go("assign");
  });
}

// ───────────── Preview emails to authors before sending (organizers) ─────────────
// kind: "decision" or "schedule". ids: decision ids. Shows each email; untick or edit, then send.
async function previewSend(kind, ids, done) {
  if (!ids.length) return toast("Nothing to send");
  const what = kind === "schedule" ? "presentation details" : "decision";
  const d = Object.assign(document.createElement("dialog"), { innerHTML: `<div class="dlg-body"><p class="loading">Loading the emails…</p></div>
    <div class="dlg-foot"><button type="button" class="btn btn-ghost" data-x>Cancel</button><button type="button" class="btn btn-dark" data-go disabled>Send</button></div>` });
  document.body.append(d); d.showModal();
  const close = () => { d.close(); d.remove(); };
  d.addEventListener("close", () => d.remove());
  d.querySelector("[data-x]").addEventListener("click", close);
  const body = d.querySelector(".dlg-body"), goBtn = d.querySelector("[data-go]");
  let list;
  try { list = await rpc("preview_author_emails", { p_kind: kind, p_ids: ids }); }
  catch (err) { body.innerHTML = `<div class="alert alert-warn">${esc(err.message || "Could not load the emails.")}</div>`; return; }
  const sendable = list.filter((x) => x.ok && x.emails.length);
  body.innerHTML = `<h2 style="font-size:1.3rem;margin:0 0 4px">Check the ${what} email${list.length > 1 ? "s" : ""}</h2>
    <p class="muted" style="margin:0 0 12px">Untick any you don't want to send. You can edit the text.</p>
    ${sendable.length > 1 ? `<label class="check" style="margin-bottom:10px"><input type="checkbox" data-all checked> All</label>` : ""}
    ${list.map((x, i) => {
      const can = x.ok && x.emails.length;
      return `<div class="panel" style="margin:0 0 12px" data-i="${i}">
        <label class="check"><input type="checkbox" data-pick="${i}" ${can ? "checked" : "disabled"}> <strong>${esc(x.ref || "")}</strong>&nbsp;${esc(x.title || "")}</label>
        ${can ? x.emails.map((m, j) => `<div style="margin-top:10px">
          <p class="muted" style="margin:0 0 6px;font-size:.88rem">To: ${esc(m.to)}</p>
          <div class="field" style="margin:0 0 8px"><label for="pv-s-${i}-${j}">Subject</label><input type="text" id="pv-s-${i}-${j}" value="${esc(m.subject)}"></div>
          <div class="field" style="margin:0"><label for="pv-b-${i}-${j}">Email</label><textarea id="pv-b-${i}-${j}" style="min-height:220px">${esc(m.body)}</textarea></div></div>`).join("")
        : `<p class="muted" style="margin:6px 0 0">${esc(x.error || "Nothing to send for this paper.")}</p>`}</div>`;
    }).join("")}`;
  const picks = () => $$("[data-pick]:checked", body).map((c) => +c.dataset.pick);
  const sync = () => {
    const n = picks().length;
    goBtn.disabled = !n; goBtn.textContent = n ? `Send ${n} email${n > 1 ? "s" : ""}` : "Send";
    $$("[data-i]", body).forEach((p) => { p.style.opacity = $(`[data-pick="${p.dataset.i}"]`, p).checked ? "" : ".55"; });
    const all = $("[data-all]", body); if (all) all.checked = n === sendable.length;
  };
  body.addEventListener("change", (e) => {
    if (e.target.matches("[data-all]")) $$("[data-pick]:not(:disabled)", body).forEach((c) => { c.checked = e.target.checked; });
    sync();
  });
  sync();
  goBtn.addEventListener("click", guard(async () => {
    const items = picks().map((i) => ({ id: list[i].id, emails: list[i].emails.map((m, j) => ({ kind: m.kind, subject: $(`#pv-s-${i}-${j}`, body).value, body: $(`#pv-b-${i}-${j}`, body).value })) }));
    if (items.some((x) => x.emails.some((m) => !m.subject.trim() || !m.body.trim()))) return toast("An email has an empty subject or text", true);
    goBtn.disabled = true; goBtn.textContent = "Sending…";
    try {
      const r = await rpc("send_author_emails", { p_kind: kind, p_items: items });
      close();
      toast(`${r.sent} ${what} email${r.sent === 1 ? "" : "s"} sent`);
      if (r.failed?.length) alertList("These were not sent:", r.failed.map((f) => `${list.find((x) => x.id === f.id)?.ref || f.id}: ${f.error}`));
      done();
    } finally { if (d.open) sync(); }
  }));
}

// ───────────── Presentation schedule (organizer only) ─────────────
// Other papers already in the same room at an overlapping time on that day.
// Two posters only clash when they also share the zone and poster number.
function slotClashes(list, me, slot) {
  const norm = (t) => String(t || "").trim().toLowerCase(), mins = (t) => { const [h, m] = hhmm(t).split(":").map(Number); return h * 60 + m; };
  if (!slot.day || !slot.start || !norm(slot.room)) return [];
  const s1 = mins(slot.start), e1 = slot.end ? mins(slot.end) : s1 + 1;
  return list.filter((o) => {
    if (o.decision_id === me.decision_id || o.pres_day !== slot.day || !o.pres_start || norm(o.pres_room) !== norm(slot.room)) return false;
    const s2 = mins(o.pres_start), e2 = o.pres_end ? mins(o.pres_end) : s2 + 1;
    if (!(s1 < e2 && s2 < e1)) return false;
    if (me.outcome === "accepted_poster" && o.outcome === "accepted_poster")
      return !!norm(slot.pno) && norm(o.poster_number) === norm(slot.pno) && norm(o.pres_zone) === norm(slot.zone);
    return true;
  }).map((o) => `${o.ref} (${OUTCOME[o.outcome] || o.outcome}), ${ampm(hhmm(o.pres_start))}${o.pres_end ? `–${ampm(hhmm(o.pres_end))}` : ""}${o.outcome === "accepted_poster" && o.poster_number ? `, zone ${o.pres_zone || "—"} poster ${o.poster_number}` : ""}: ${o.title || ""}`);
}

async function schedule(pane) {
  const list = (await rpc("schedule_queue")).filter((x) => x.response !== "declined");
  const ready = list.filter((x) => x.pres_day && !x.schedule_sent_at);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Presentation schedule</h1>
    <p class="muted">Accepted papers. Set the day, time and venue. Send from Feedback.</p>
    <div class="kpis">${[["", list.length, "Accepted"], ["none", list.filter((x) => !x.pres_day).length, "No slot yet"],
      ["ready", ready.length, "Set, not sent"], ["sent", list.filter((x) => x.schedule_sent_at).length, "Sent"]]
      .map(([k, n, l]) => `<button type="button" class="kpi" data-sf="${k}" data-n="${n}" aria-pressed="${!k}"><b>${n}</b><span>${l}</span></button>`).join("")}</div>
    ${[["sc-rooms", "pres_room"], ["sc-sessions", "pres_session"], ["sc-zones", "pres_zone"]].map(([dl, f]) =>
      `<datalist id="${dl}">${[...new Set(list.map((x) => x[f]).filter(Boolean))].sort().map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`).join("")}
    ${list.length ? list.map((x) => `<div class="panel" data-sfs="${x.schedule_sent_at ? "sent" : x.pres_day ? "ready" : "none"}">
      <span class="eyebrow">${esc(x.ref)} · ${esc(OUTCOME[x.outcome] || x.outcome)}</span><h3 style="margin:0">${esc(x.title || "")}</h3>
      <p class="muted" style="margin:6px 0 0">Presenting: ${esc(x.presenters || "—")}${x.response === "confirmed" ? ` · <span class="badge-yes">Presenter confirmed</span>` : ""}</p>
      <p class="muted" style="margin:6px 0 0">${x.schedule_sent_at ? `Presentation details sent ${esc(fmtET(x.schedule_sent_at))}.` : x.pres_day ? "Details set, not sent yet." : "No details yet."}</p>
      ${slotForm(x)}</div>`).join("")
      : `<div class="card empty">No accepted papers have been released yet.</div>`}`;
  pane.onclick = guard(async (e) => {
    const f = e.target.closest("[data-sf]");
    if (f) {
      if (!+f.dataset.n) return toast("Nothing here right now");
      $$("[data-sf]", pane).forEach((b) => b.setAttribute("aria-pressed", String(b === f)));
      $$("[data-sfs]", pane).forEach((p) => { p.hidden = !!f.dataset.sf && p.dataset.sfs !== f.dataset.sf; });
      return;
    }
    const t = e.target.closest("[data-slot]"); if (!t) return;
    e.preventDefault();
    const id = t.dataset.slot, v = (k) => $(`#slot-${k}-${id}`)?.value || null;
    if (!v("day")) return toast("Choose the presentation day", true);
    const me = list.find((x) => x.decision_id === id), taken = slotClashes(list, me, { day: v("day"), start: v("start"), end: v("end"), room: v("room"), zone: v("zone"), pno: v("pno") });
    if (taken.length) return alertList(`Already assigned. ${v("room").trim()} is taken at that time by:`, taken);
    try {
      await rpc("set_presentation_slot", { p_decision: id, p_day: v("day"), p_start: v("start"), p_end: v("end"), p_room: v("room"), p_zone: v("zone"), p_poster_no: v("pno"), p_session: v("session") });
    } catch (err) {
      if (/^Already assigned/.test(err.message || "")) return alertList("Already assigned", [err.message.replace(/^Already assigned:\s*/, "")]);
      throw err;
    }
    toast("Saved. Send it from Feedback."); go("schedule");
  });
}

// ───────────── Feedback to authors (organizer only) ─────────────
// Two cards: decision emails (with reviewer comments) and presentation details.
let feedbackView = "decision";
async function feedback(pane) {
  const [board, sched] = await Promise.all([rpc("status_board"), rpc("schedule_queue")]);
  const dec = board.filter((r) => r.status !== "withdrawn" && r.ce_done && r.decision_id);
  const sch = sched.filter((x) => x.response !== "declined");
  const kinds = {
    decision: { title: "Acceptance feedback", sub: "Decision and reviewer comments",
      rows: dec.map((r) => ({ id: r.decision_id, ref: r.ref, title: r.title, what: OUTCOME[r.final] || "", acc: isAcc(r.final), sent: r.sent_at, ready: !r.sent_at })) },
    schedule: { title: "Schedule feedback", sub: "Presentation day, time and room",
      rows: sch.map((x) => ({ id: x.decision_id, ref: x.ref, title: x.title, acc: true, sent: x.schedule_sent_at, ready: !!x.pres_day && !x.schedule_sent_at,
        what: x.pres_day ? `${fmtDay(x.pres_day)}${x.pres_start ? `, ${hhmm(x.pres_start)}` : ""}${x.pres_room ? ` · ${x.pres_room}` : ""}` : "No slot yet" })) },
  };
  const ready = (k) => kinds[k].rows.filter((r) => r.ready);
  count("feedback", ready("decision").length + ready("schedule").length);
  const k = kinds[feedbackView], todo = ready(feedbackView);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Feedback</h1>
    <p class="muted">Check each email, then send it to the authors.</p>
    <div class="fb-cards">${Object.entries(kinds).map(([key, x]) => `<button type="button" class="card fb-card" data-fb="${key}" aria-pressed="${key === feedbackView}">
      <h3>${x.title}</h3><span class="muted">${x.sub}</span>
      <b>${ready(key).length}</b><span>to send · ${x.rows.filter((r) => r.sent).length} sent</span></button>`).join("")}</div>
    <div class="toolbar"><h2 style="font-size:1.3rem;margin:0">${k.title}</h2><span style="flex:1"></span>
      ${todo.length ? `<button class="btn btn-dark btn-sm" id="fb-all">Check and send (${todo.length})</button>` : ""}</div>
    ${k.rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>${feedbackView === "schedule" ? "Presentation" : "Decision"}</th><th>Sent</th></tr></thead><tbody>
      ${[...todo, ...k.rows.filter((r) => !r.ready)].map((r) => `<tr><td class="mono">${esc(r.ref || "—")}</td><td>${esc(r.title || "")}</td>
        <td>${feedbackView === "decision" ? `<span class="${r.acc ? "badge-yes" : "badge-no"}">${esc(r.what)}</span>` : esc(r.what)}</td>
        <td>${r.sent ? `<small class="muted">${esc(fmtET(r.sent))}</small>` : r.ready ? `<button type="button" class="btn btn-ghost btn-sm" data-fbsend="${r.id}">Check and send</button>` : `<small class="muted">Set it in Presentation schedule</small>`}</td></tr>`).join("")}
      </tbody></table></div>`
      : `<div class="card empty">${feedbackView === "schedule" ? "No accepted papers yet." : "No decisions yet."}</div>`}`;
  pane.onclick = guard(async (e) => {
    const c = e.target.closest("[data-fb]"); if (c) { feedbackView = c.dataset.fb; return go("feedback"); }
    if (e.target.closest("#fb-all")) return previewSend(feedbackView, todo.map((r) => r.id), () => go("feedback"));
    const b = e.target.closest("[data-fbsend]"); if (b) return previewSend(feedbackView, [b.dataset.fbsend], () => go("feedback"));
  });
}

async function approvals(pane) {
  const list = await rpc("ce_queue");
  const waiting = list.filter((x) => x.state === "awaiting_ce");
  const decided = list.filter((x) => ["approved", "sent"].includes(x.state));
  const back = list.filter((x) => x.state === "changes_requested");
  const unreleased = decided.filter((x) => x.state === "approved");
  const staged = PUB.settings.staged_notices !== false;
  const canSend = roles.has("admin") && ME.admin_ok;
  count("approvals", waiting.length);

  const reviewBlock = (x) => `<div>
    <div class="panel"><h3>Reviewer's recommendation: <span class="${isAcc(x.recommended_outcome) ? "badge-yes" : "badge-no"}">${esc(OUTCOME[x.recommended_outcome] || "—")}</span></h3>
      <p class="muted" style="font-size:.88rem;margin:0 0 8px">Reviewer: ${esc(x.reviewer || "—")}</p>
      <p><strong>Review and feedback:</strong></p><div class="preview" style="padding:16px">${paras(x.author_message || "")}</div>
      ${x.review?.confidential_notes ? `<p style="margin-top:12px"><strong>Confidential comments to you:</strong></p>${paras(x.review.confidential_notes)}` : ""}
      ${x.decline_rationale ? `<p style="margin-top:12px"><strong>Decline rationale:</strong></p>${paras(x.decline_rationale)}` : ""}
      ${x.screening?.outcome === "flagged" ? `<div class="alert alert-warn" style="margin-top:10px">Screening flag: ${esc(x.screening.reason || "")}</div>` : ""}</div>
    ${otherReviews(x)}
    ${historyHtml(x.history, { forCe: true })}</div>`;
  const otherReviews = (x) => (x.other_reviews || []).map((o) => `<div class="panel"><h3>Other reviewer: ${esc(o.reviewer || "—")}${o.submitted
      ? ` <span class="${isAcc(o.outcome) ? "badge-yes" : "badge-no"}">${esc(OUTCOME[o.outcome] || "—")}</span>` : ""}</h3>
      ${o.submitted ? `<div class="preview" style="padding:16px">${paras(o.comments || "")}</div>
        ${o.notes ? `<p style="margin-top:12px"><strong>Confidential comments to you:</strong></p>${paras(o.notes)}` : ""}`
        : `<p class="muted" style="margin:0">${o.response === "accepted" ? "Still reviewing." : "Hasn't answered the assignment yet."}</p>`}</div>`).join("");
  const pending = (x) => (x.other_reviews || []).filter((o) => !o.submitted).length;
  const paper = (x) => `<div>${packetHtml(x.packet)}
    <div class="toolbar" style="margin-top:12px"><button type="button" class="btn btn-ghost btn-sm" data-pdf="${x.decision_id}">Download abstract PDF</button>
      ${x.packet.attachment_path ? `<button type="button" class="btn btn-ghost btn-sm" data-att="${x.decision_id}">Open the author's paper (PDF)</button>` : ""}</div></div>`;
  const head = (x) => `<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><div><span class="eyebrow">${esc(x.ref)} · reviewer ${esc(x.reviewer)}${x.kind !== "initial" ? ` · ${x.kind}` : ""}</span>
    <h3 style="margin:0">${esc(x.packet.title)}</h3></div><span class="state-pill" data-s="${x.state}">${STATE[x.state]}</span></div>`;
  const opposite = (o) => (isAcc(o) ? "declined" : "accepted");

  pane.innerHTML = `<h1 style="font-size:1.9rem">Chief Editor decisions</h1>
    <p class="muted">Decide, or send feedback to the reviewer. Organizers send decisions to authors.</p>
    <div class="kpis">${[["waiting", waiting.length, "Waiting for your decision"], ["back", back.length, "Feedback with reviewer"],
      ["approved", unreleased.length, "Decided, not sent yet"], ["sent", decided.filter((x) => x.state === "sent").length, "Sent to authors"]]
      .map(([k, n, l]) => `<button type="button" class="kpi" data-go="${k}" data-n="${n}" aria-pressed="false"><b>${n}</b><span>${l}</span></button>`).join("")}</div>
    <h2 id="ce-sec-waiting" style="font-size:1.3rem;margin-top:24px">Waiting for your decision</h2>
    ${waiting.length ? waiting.map((x) => `<div class="panel">${head(x)}
      <div class="split" style="margin-top:12px">${paper(x)}${reviewBlock(x)}</div>
      ${x.own_assignment ? `<div class="alert alert-warn">You are the assigned reviewer on this abstract, so another Chief Editor must decide it.</div>` : `
      ${pending(x) ? `<div class="alert alert-warn">${pending(x)} other reviewer${pending(x) > 1 ? "s haven't" : " hasn't"} submitted yet. If you decide now, their review is closed.</div>` : ""}
      <form class="ce-form" data-id="${x.decision_id}">
        <div class="field"><label for="ce-${x.decision_id}">Your feedback / notes</label>
          <span class="hint">Required if you send feedback or change the recommendation.</span>
          <textarea id="ce-${x.decision_id}" style="min-height:90px"></textarea></div>
        <label class="check"><input type="checkbox" id="ce-share-${x.decision_id}"> Also show my notes to the author with the decision</label>
        <div class="field" style="margin-top:12px"><label for="ce-fmt-${x.decision_id}">Presentation format (if accepted)</label>
          <span class="hint">${/^accepted_/.test(x.recommended_outcome) ? `The reviewer chose ${x.recommended_outcome === "accepted_oral" ? "Oral presentation" : "Poster"}. You can change it.` : "Choose the format if you accept this abstract."}</span>
          <select id="ce-fmt-${x.decision_id}" style="max-width:280px">${/^accepted_/.test(x.recommended_outcome) ? "" : `<option value="">Choose…</option>`}
            <option value="poster" ${x.recommended_outcome === "accepted_poster" ? "selected" : ""}>Poster</option>
            <option value="oral" ${x.recommended_outcome === "accepted_oral" ? "selected" : ""}>Oral presentation</option></select></div>
        <div class="toolbar" style="margin-top:12px">
          <button class="btn btn-primary" data-act="accept">Accept the reviewer's recommendation (${isAcc(x.recommended_outcome) ? "Accept" : "Reject"})</button>
          <button class="btn btn-ghost" data-act="override" data-to="${opposite(x.recommended_outcome)}">Change to ${esc(OUTCOME[opposite(x.recommended_outcome)])}</button>
        </div>
        <div class="panel" style="margin-top:14px;background:transparent"><h3 style="margin-top:0">Or send feedback to the reviewer</h3>
          <p class="muted" style="font-size:.88rem;margin:0 0 8px">The reviewer can accept your decision (making it final) or revise their review.</p>
          <div class="toolbar"><select id="ce-prop-${x.decision_id}" aria-label="Your decision" style="max-width:300px">
            ${Object.entries(CE_DECISION).map(([k, l]) => `<option value="${k}" ${k === x.recommended_outcome ? "selected" : ""}>${l}</option>`).join("")}</select>
          <button class="btn btn-ghost" data-act="feedback">Send feedback to the reviewer</button></div></div></form>`}</div>`).join("")
      : `<div class="card empty">Nothing is waiting for your decision.</div>`}
    ${back.length ? `<h2 id="ce-sec-back" style="font-size:1.3rem;margin-top:24px">Feedback with the reviewer</h2>${back.map((x) => `<div class="panel">${head(x)}
      <p style="margin:8px 0 0">${x.ce_proposed_outcome ? `Your decision: <strong>${esc(CE_DECISION[x.ce_proposed_outcome] || x.ce_proposed_outcome)}</strong>. Waiting for the reviewer to accept it or revise the review.` : "Waiting for the reviewer to revise the review."}</p>
      <p class="muted" style="margin:6px 0 0">Your feedback: ${esc(x.ce_comment || "")}</p>
      <details style="margin-top:10px"><summary>Paper, review and earlier feedback</summary><div class="split" style="margin-top:12px">${paper(x)}${reviewBlock(x)}</div></details></div>`).join("")}` : ""}
    <h2 id="ce-sec-decided" style="font-size:1.3rem;margin-top:24px">Decided <button type="button" class="btn btn-ghost btn-sm" id="ce-showall" hidden>Show all</button></h2>
    ${decided.length ? `<div class="table-wrap"><table class="data ce-decided"><thead><tr><th>Abstract</th><th>Reviewer</th><th>Status</th></tr></thead><tbody>
      ${decided.map((x) => { const changed = isAcc(x.recommended_outcome) !== isAcc(x.outcome); return `<tr class="clickable" data-open="${x.decision_id}" data-st="${x.state}" tabindex="0" aria-expanded="false">
        <td><span class="mono"><span class="ce-caret" aria-hidden="true"></span> ${esc(x.ref)}</span><small class="ce-title muted" title="${esc(x.packet.title)}">${esc(x.packet.title)}</small></td><td>${esc(x.reviewer || "—")}</td>
        <td><span class="${isAcc(x.outcome) ? "badge-yes" : "badge-no"}">${esc(OUTCOME[x.outcome] || x.outcome)}</span><br><small class="muted">${x.state === "sent" ? "Sent to author" : "Not sent yet"}</small></td></tr>
      <tr class="ce-detail" data-detail="${x.decision_id}" hidden><td colspan="3">${head(x)}
      <p style="margin:10px 0 0"><strong>Final: <span class="${isAcc(x.outcome) ? "badge-yes" : "badge-no"}">${esc(OUTCOME[x.outcome] || x.outcome)}</span></strong>
        <span class="muted"> · reviewer recommended ${esc(OUTCOME[x.recommended_outcome] || "—")}${changed ? " (changed)" : " (accepted)"}${x.ce_at ? ` · decided ${esc(fmtET(x.ce_at))}` : ""}</span></p>
      ${x.ce_comment ? `<p class="muted" style="margin:6px 0 0">Notes${x.ce_author_note ? " (shared with the author)" : ""}: ${esc(x.ce_comment)}</p>` : ""}
      ${x.decision_message ? `<div class="preview" style="padding:12px;font-size:.92rem;margin-top:8px">${esc(x.decision_message)}</div>` : ""}
      <p style="margin:8px 0 0">${x.state === "sent" ? `<span class="muted">1. Decision sent ${esc(fmtET(x.sent_at))}.</span>${noticeSteps(x)}`
        : `<span class="muted">${canSend ? "Send it from Feedback." : "Waiting for an organizer to send it."}</span>`}</p>
      <details style="margin-top:10px"><summary>Paper and review</summary><div class="split" style="margin-top:12px">${paper(x)}${reviewBlock(x)}</div></details></td></tr>`; }).join("")}
      </tbody></table></div>`
      : `<div class="card empty">No decisions yet.</div>`}`;

  const byId = Object.fromEntries(list.map((x) => [x.decision_id, x]));
  const toggleDecided = (r) => {
    const open = r.getAttribute("aria-expanded") !== "true";
    r.setAttribute("aria-expanded", String(open));
    $(`[data-detail="${r.dataset.open}"]`, pane).hidden = !open;
  };
  // Count tiles jump to their list; the two "decided" tiles also filter the table.
  const filterDecided = (st) => {
    $$("tr[data-open]", pane).forEach((r) => {
      const show = !st || r.dataset.st === st;
      r.hidden = !show;
      if (!show) { r.setAttribute("aria-expanded", "false"); $(`[data-detail="${r.dataset.open}"]`, pane).hidden = true; }
    });
    $$("[data-go]", pane).forEach((b) => b.setAttribute("aria-pressed", String(!!st && b.dataset.go === st)));
    const all = $("#ce-showall", pane); if (all) all.hidden = !st;
  };
  const goTo = (k, n) => {
    if (!n) return toast("Nothing here right now");
    const decidedTile = ["approved", "sent"].includes(k);
    filterDecided(decidedTile ? k : null);
    const rows = decidedTile ? $$(`tr[data-st="${k}"]`, pane) : [];
    if (rows.length === 1 && rows[0].getAttribute("aria-expanded") !== "true") toggleDecided(rows[0]);
    $(`#ce-sec-${decidedTile ? "decided" : k}`, pane)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  pane.onkeydown = (e) => {
    const r = e.target.closest?.("tr[data-open]");
    if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleDecided(r); }
  };
  pane.onclick = guard(async (e) => {
    const t = e.target.closest("[data-pdf],[data-att],[data-act]");
    if (!t) {
      const g = e.target.closest("[data-go]"); if (g) return goTo(g.dataset.go, +g.dataset.n);
      if (e.target.closest("#ce-showall")) return filterDecided(null);
      const r = e.target.closest("tr[data-open]"); if (r) toggleDecided(r); return;
    }
    if (t.dataset.pdf) return pdfOf(byId[t.dataset.pdf].packet);
    if (t.dataset.att) return openAttachment(byId[t.dataset.att].packet.attachment_path);
    e.preventDefault();
    const f = t.closest(".ce-form"), id = f.dataset.id, x = byId[id];
    const note = $(`#ce-${id}`).value, share = $(`#ce-share-${id}`).checked;
    if (t.dataset.act === "feedback") {
      if (!note.trim()) return toast("Write your feedback for the reviewer", true);
      const prop = $(`#ce-prop-${id}`).value;
      if (!confirm(`Send your feedback and decision (${CE_DECISION[prop]}) to the reviewer?`)) return;
      await rpc("ce_send_feedback", { p_decision: id, p_outcome: prop, p_note: note }); toast("Feedback sent to the reviewer"); return go("approvals");
    }
    const override = t.dataset.act === "override";
    if (override && !note.trim()) return toast("Add a note explaining why you are changing the recommendation", true);
    const toAccept = override ? isAcc(t.dataset.to) : isAcc(x.recommended_outcome), fmt = $(`#ce-fmt-${id}`).value;
    if (toAccept && !fmt) return toast("Choose Poster or Oral presentation", true);
    const outcome = toAccept ? `accepted_${fmt}` : override ? "declined" : null;
    const final = OUTCOME[outcome || x.recommended_outcome];
    if (!confirm(`Make the final decision ${final} for ${x.ref}?`)) return;
    const r = await rpc("ce_finalize", { p_decision: id, p_outcome: outcome, p_note: note, p_share_note: share });
    toast(`Final decision: ${final}. ${canSend ? "Send it to the author when ready." : "The organizers will send it to the author."}`);
    go("approvals");
  });
}

// ───────────── Content (communications editor) ─────────────
const ET_FIELDS = [["call_opens", "Call opens"], ["deadline", "Submissions close (exclusive: use 12:00 a.m. the day after the published deadline)"],
  ["late_opens", "Late window opens"], ["late_closes", "Late window closes (exclusive)"], ["decisions_release_at", "Decision date shown to authors"], ["confirm_deadline", "Presenter confirmation closes (exclusive)"]];

async function content(pane) {
  const [{ data: st }, { data: blocks }, { data: spk }, { data: ses }, { data: ms }, { data: tr }, { data: em }] = await Promise.all([
    C.from("event_settings").select("*").single(), C.from("content_blocks").select("*").order("key"),
    C.from("speakers").select("*").order("sort"), C.from("sessions").select("*").order("day").order("sort"),
    C.from("milestones").select("*").order("sort"), C.from("tracks").select("*").order("sort"),
    C.from("email_templates").select("*").order("sort")]);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Website content</h1>
    <p class="muted">Changes go live without a code deployment. Only records marked <strong>published</strong> appear on the public site.</p>
    <div class="toolbar">${["Event & dates", "Page text", "Speakers", "Program", "Important dates", "Tracks", "Files", "Emails"].map((l, i) => `<button class="btn btn-sm ${i ? "btn-ghost" : "btn-dark"}" data-sub="${i}">${l}</button>`).join("")}</div>
    <div id="sub"></div>`;
  const subs = [
    () => settingsForm(st), () => blocksForm((blocks || []).filter((b) => USED_BLOCKS.includes(b.key))),
    () => crud("speakers", spk, [["name", "Name", "text"], ["role_label", "Role (e.g. Research keynote)", "text"], ["title", "Title", "text"], ["affiliation", "Affiliation", "text"], ["talk_title", "Talk title", "text"], ["bio", "Biography", "textarea"], ["photo_url", "Photo URL", "url"], ["photo_alt", "Photo alt text", "text"], ["sort", "Order", "number"], ["published", "Published", "check"]], { name: "New speaker", sort: 0, published: false }),
    () => crud("sessions", ses, [["day", "Day", "date"], ["start_time", "Start", "time"], ["end_time", "End", "time"], ["title", "Title", "text"], ["session_type", "Type", ["general", "registration", "ceremony", "keynote", "oral", "poster", "break"]], ["room", "Room", "text"], ["presenter", "Presenter(s)", "text"], ["notes", "Notes", "text"], ["sort", "Order", "number"], ["published", "Published", "check"]], { day: PUB.settings.day2, title: "New session", session_type: "general", sort: 0, published: false }),
    () => crud("milestones", ms, [["label", "Milestone", "text"], ["date_text", "Date as displayed", "text"], ["sort", "Order", "number"], ["emphasis", "Highlight", "check"], ["on_home", "Show on home page", "check"], ["published", "Published", "check"]], { label: "New milestone", date_text: "TBA", sort: 99, published: false }),
    () => crud("tracks", tr, [["id", "Number", "number"], ["name", "Name", "text"], ["summary", "Summary", "textarea"], ["topics", "Topic examples (sentences)", "textarea"], ["sort", "Order", "number"], ["active", "Active", "check"]], null),
    () => filesForm(st), () => emailsForm(em || [], st),
  ];
  const show = (i) => { $$("[data-sub]", pane).forEach((b) => b.className = `btn btn-sm ${+b.dataset.sub === i ? "btn-dark" : "btn-ghost"}`); $("#sub").innerHTML = ""; subs[i](); };
  $$("[data-sub]", pane).forEach((b) => b.addEventListener("click", () => show(+b.dataset.sub)));
  show(0);
}

// Eastern-time <-> UTC for datetime-local inputs.
function etParts(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return p;
}
function isoToEt(iso) { if (!iso) return ""; const p = etParts(new Date(iso)); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; }
function etToISO(local) {
  if (!local) return null;
  const [dt, tm] = local.split("T"); const [y, mo, d] = dt.split("-").map(Number); const [h, mi] = tm.split(":").map(Number);
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) { const p = etParts(new Date(guess)); const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); guess += Date.UTC(y, mo - 1, d, h, mi) - asUTC; }
  return new Date(guess).toISOString();
}

function settingsForm(st) {
  const el = $("#sub");
  const txt = [["name", "Conference name"], ["short_name", "Short name"], ["venue", "Venue"], ["venue_detail", "Venue detail"], ["mailbox", "Conference mailbox"], ["accessibility_contact", "Accessibility contact"], ["registration_url", "Registration link"], ["materials_url", "Presenter materials link"]];
  el.innerHTML = `<form id="sf" class="panel">
    <h3>Event</h3><div class="row">${txt.map(([k, l]) => `<div class="field"><label for="st-${k}">${l}</label><input id="st-${k}" type="text" value="${esc(st[k] || "")}"></div>`).join("")}</div>
    <div class="row"><div class="field"><label for="st-day1">Day 1</label><input id="st-day1" type="date" value="${st.day1}"></div><div class="field"><label for="st-day2">Day 2</label><input id="st-day2" type="date" value="${st.day2}"></div></div>
    <h3>Submission windows (Eastern Time)</h3>
    <div class="row">${ET_FIELDS.map(([k, l]) => `<div class="field"><label for="st-${k}">${l}</label><input id="st-${k}" type="datetime-local" value="${isoToEt(st[k])}"></div>`).join("")}</div>
    <div class="row"><div class="field"><label for="st-review_due">Regular review due</label><input id="st-review_due" type="date" value="${st.review_due || ""}"></div>
      <div class="field"><label for="st-late_review_due">Late review due</label><input id="st-late_review_due" type="date" value="${st.late_review_due || ""}"></div></div>
    <label class="check"><input type="checkbox" id="st-late_enabled" ${st.late_enabled ? "checked" : ""}> Enable the late-breaking window (only when a reviewer and Chief Editor are available)</label>
    <h3 style="margin-top:20px">Rules</h3>
    <div class="row"><div class="field"><label for="st-word_limit">Abstract word limit</label><input id="st-word_limit" type="number" min="50" max="2000" value="${st.word_limit}"></div>
      <div class="field"><label for="st-max">Max submissions per author (blank = no limit)</label><input id="st-max" type="number" min="1" value="${st.max_submissions_per_author ?? ""}"></div></div>
    <div class="field"><label for="st-dom">Eligible email domains (comma-separated, blank = any verified address)</label><input id="st-dom" type="text" value="${esc((st.eligible_email_domains || []).join(", "))}" placeholder="umd.edu, udel.edu, .edu"></div>
    <label class="check"><input type="checkbox" id="st-blind" ${st.blind_review ? "checked" : ""}> Blind review (hide author names, affiliations and attachments from reviewers)</label>
    <label class="check"><input type="checkbox" id="st-staged" ${st.staged_notices !== false ? "checked" : ""}> Staged author notices: decision first, then poster/oral, then date, time and room (off = decision and format in one email)</label>
    <label class="check"><input type="checkbox" id="st-mfa" ${st.require_admin_mfa ? "checked" : ""}> Require two-step verification for administrators</label>
    <p style="margin-top:20px"><button class="btn btn-primary">Save settings</button></p></form>`;
  $("#sf").addEventListener("submit", guard(async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(txt.map(([k]) => [k, $("#st-" + k).value.trim() || null]));
    ET_FIELDS.forEach(([k]) => (v[k] = etToISO($("#st-" + k).value)));
    Object.assign(v, { day1: $("#st-day1").value, day2: $("#st-day2").value, review_due: $("#st-review_due").value || null, late_review_due: $("#st-late_review_due").value || null,
      late_enabled: $("#st-late_enabled").checked, word_limit: +$("#st-word_limit").value, max_submissions_per_author: $("#st-max").value ? +$("#st-max").value : null,
      eligible_email_domains: $("#st-dom").value.split(",").map((x) => x.trim()).filter(Boolean), blind_review: $("#st-blind").checked, staged_notices: $("#st-staged").checked, require_admin_mfa: $("#st-mfa").checked,
      updated_at: new Date().toISOString() });
    if (!v.eligible_email_domains.length) v.eligible_email_domains = null;
    const { error } = await C.from("event_settings").update(v).eq("id", 1);
    if (error) throw error; toast("Settings saved");
  }));
}

// Page text blocks the public site shows (others are no longer used).
const USED_BLOCKS = ["eligibility", "venue_info", "presenter_info"];
function blocksForm(blocks) {
  const el = $("#sub");
  el.innerHTML = blocks.map((b) => `<form class="panel" data-key="${esc(b.key)}">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3 style="margin:0">${esc(b.title || b.key)} <span class="mono muted" style="font-size:.8rem">${esc(b.key)}</span></h3>
      <span class="chip">${b.body_draft === b.body_published ? "Published" : b.body_published ? "Draft changes not published" : "Draft only"}</span></div>
    <div class="field" style="margin-top:10px"><label for="cb-${esc(b.key)}" class="sr-only">Text</label><textarea id="cb-${esc(b.key)}">${esc(b.body_draft || "")}</textarea>
      <span class="hint">Separate paragraphs with a blank line.</span></div>
    <div class="toolbar"><button class="btn btn-ghost btn-sm" data-act="draft">Save draft</button><button class="btn btn-primary btn-sm" data-act="publish">Publish</button>
      ${b.body_published ? `<button class="btn-link" data-act="unpublish">Unpublish</button>` : ""}</div></form>`).join("");
  $$("form[data-key]", el).forEach((f) => f.addEventListener("click", guard(async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return; e.preventDefault();
    const body = $("textarea", f).value, act = b.dataset.act;
    const patch = { body_draft: body, updated_at: new Date().toISOString() };
    if (act === "publish") Object.assign(patch, { body_published: body, published_at: new Date().toISOString() });
    if (act === "unpublish") patch.body_published = null;
    const { error } = await C.from("content_blocks").update(patch).eq("key", f.dataset.key);
    if (error) throw error; toast(act === "publish" ? "Published" : act === "unpublish" ? "Unpublished" : "Draft saved"); go("content");
  })));
}

function crud(table, rows, cols, blank) {
  const el = $("#sub");
  const input = (c, v, id) => {
    const [k, , t] = c;
    if (Array.isArray(t)) return `<select id="${id}" data-k="${k}">${t.map((o) => `<option ${v === o ? "selected" : ""}>${o}</option>`).join("")}</select>`;
    if (t === "check") return `<input type="checkbox" id="${id}" data-k="${k}" ${v ? "checked" : ""}>`;
    if (t === "textarea") return `<textarea id="${id}" data-k="${k}" style="min-height:80px">${esc(v ?? "")}</textarea>`;
    return `<input type="${t}" id="${id}" data-k="${k}" value="${esc(t === "time" && v ? v.slice(0, 5) : v ?? "")}">`;
  };
  el.innerHTML = `${blank ? `<p><button class="btn btn-dark btn-sm" id="add">+ Add</button></p>` : ""}
    ${rows.map((r, i) => `<form class="panel" data-id="${r.id}">
      <div class="row">${cols.map((c, j) => `<div class="field" ${c[2] === "textarea" ? 'style="grid-column:1/-1"' : ""}><label for="f${i}-${j}" ${c[2] === "check" ? 'class="check"' : ""}>${c[2] === "check" ? input(c, r[c[0]], `f${i}-${j}`) + " " + c[1] : c[1]}</label>${c[2] === "check" ? "" : input(c, r[c[0]], `f${i}-${j}`)}</div>`).join("")}</div>
      <div class="toolbar"><button class="btn btn-primary btn-sm" data-act="save">Save</button>${blank ? `<button class="btn-link" data-act="del">Delete</button>` : ""}</div></form>`).join("")
    || `<div class="card empty">Nothing here yet.</div>`}`;
  $("#add")?.addEventListener("click", guard(async () => { const { error } = await C.from(table).insert(blank); if (error) throw error; go("content"); setTimeout(() => clickSub(table), 300); }));
  $$("form[data-id]", el).forEach((f) => f.addEventListener("click", guard(async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return; e.preventDefault();
    if (b.dataset.act === "del") { if (!confirm("Delete this item?")) return; const { error } = await C.from(table).delete().eq("id", f.dataset.id); if (error) throw error; toast("Deleted"); return f.remove(); }
    const v = {};
    $$("[data-k]", f).forEach((x) => { const t = cols.find((c) => c[0] === x.dataset.k)[2]; v[x.dataset.k] = t === "check" ? x.checked : t === "number" ? (x.value === "" ? null : +x.value) : x.value.trim() || null; });
    const { error } = await C.from(table).update(v).eq("id", f.dataset.id); if (error) throw error; toast("Saved");
  })));
}
const clickSub = (table) => $(`[data-sub="${{ speakers: 2, sessions: 3, milestones: 4 }[table]}"]`)?.click();

function filesForm(st) {
  const el = $("#sub");
  el.innerHTML = `<div class="panel"><h3>UMD research areas and topics (PDF)</h3>
    <p class="muted">Upload the approved PDF. It's linked from the Call for Abstracts.</p>
    <p>Current: ${st.topics_pdf_url ? `<a href="${esc(st.topics_pdf_url)}" target="_blank" rel="noopener">${esc(st.topics_pdf_url.split("/").pop())}</a>` : "none"}</p>
    <input type="file" id="topics" accept="application/pdf"> ${st.topics_pdf_url ? `<button class="btn-link" id="rm-topics">Remove link</button>` : ""}</div>
    <div class="panel"><h3>Speaker photos</h3><p class="muted">Upload an image, then paste the link into the speaker's Photo URL field.</p>
      <input type="file" id="photo" accept="image/png,image/jpeg,image/webp"><p id="photo-url" class="mono" style="word-break:break-all"></p></div>`;
  const up = async (file, prefix) => {
    const path = `${prefix}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
    const { error } = await C.storage.from("public-files").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    return C.storage.from("public-files").getPublicUrl(path).data.publicUrl;
  };
  $("#topics").addEventListener("change", guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const link = await up(f, "topics");
    const { error } = await C.from("event_settings").update({ topics_pdf_url: link }).eq("id", 1); if (error) throw error;
    toast("Topics PDF published"); go("content"); setTimeout(() => $('[data-sub="6"]')?.click(), 300);
  }));
  $("#rm-topics")?.addEventListener("click", guard(async () => { await C.from("event_settings").update({ topics_pdf_url: null }).eq("id", 1); go("content"); }));
  $("#photo").addEventListener("change", guard(async (e) => { const f = e.target.files[0]; if (f) $("#photo-url").textContent = await up(f, "speakers"); }));
}

// Automatic emails. {placeholders} are filled in when each email is sent.
function emailsForm(rows, st) {
  const el = $("#sub");
  const day = (d, o = { month: "long", day: "numeric", year: "numeric" }) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { ...o, timeZone: "UTC" }) : "");
  const sample = { name: "Jane Doe", title: "Sample abstract title", ref: "MATC27-0012", track: "Traffic Operations, Safety and Mobility",
    conference: st.name, short_name: st.short_name, dates: `${day(st.day1).replace(/, \d{4}$/, "")}–${(st.day2 || "").slice(8).replace(/^0/, "")}, ${(st.day2 || "").slice(0, 4)}`,
    decision_date: st.decisions_release_at ? new Date(st.decisions_release_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "the decision date",
    review_due: day(st.review_due), due: "March 5, 2027 at 5:00 PM ET", version: "2", now: "March 1, 2027 at 3:15 PM ET", site: "https://matc2027.com",
    decision: "Poster Presentation", feedback: "Reviewer feedback:\nClear problem statement and method.", confirm_by: "March 25, 2027 at 11:59 PM ET",
    next_steps: "The date, time and room of your presentation will be sent in a separate notice.", registration: "", confirm_reminder: "",
    slides_due: (() => { if (!st.day1) return ""; const d = new Date(st.day1 + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 1); return day(d.toISOString().slice(0, 10)); })(),
    pres_date: "Saturday, April 17, 2027", pres_time: "10:00 AM to 10:15 AM ET", room: "Room 1202", venue: [st.venue, st.venue_detail].filter(Boolean).join(", "),
    session: "Traffic Safety I", zone: "B", poster_number: "14", recommendation: "ACCEPT (poster)", final_decision: "ACCEPT (poster)",
    recommendation_note: "(your recommendation was accepted)", ce_decision: "Accept for Poster Presentation", ce_note: "Please expand the comments on the method.",
    decision_message: "Congratulations! Your abstract MATC27-0012, \"Sample abstract title\", has been accepted for Poster Presentation.",
    author: "Jane Doe", author_email: "jane.doe@example.edu", link: "https://matc2027.com/portal/?chat=1", reason: "It has to come from jane.doe@example.edu.",
    reply_line: "Reply to this email, or answer here: https://matc2027.com/portal/?chat=1",
    question: "Which data set did you use?", answer: "The 2024 state crash records.",
    built_in: "[automatic text for this email]", built_in_subject: "[automatic subject]" };
  const fill = (t) => t.replace(/\{(\w+)\}/g, (m, k) => (k in sample ? sample[k] : m)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const edited = (r) => r.subject !== r.default_subject || r.body !== r.default_body;
  const fb = st.decision_feedback !== false;
  const setFb = (on) => (sample.feedback = on ? "Reviewer feedback:\nClear problem statement and method." : "");
  setFb(fb);
  el.innerHTML = `<label class="check panel" style="display:flex;gap:8px"><input type="checkbox" id="em-fb" ${fb ? "checked" : ""}> Include reviewer feedback in decision emails to authors</label>
    <p class="muted">Words in {braces} are filled in for each email. Empty ones are left out.</p>
    ${rows.map((r) => `<details class="panel" data-kind="${esc(r.kind)}"><summary><strong>${esc(r.label)}</strong> <span class="muted">· to ${esc(r.sent_to)}${edited(r) ? " · edited" : ""}</span></summary>
      ${r.vars ? `<p class="hint" style="margin:10px 0 0">Fill-ins: ${r.vars.split(" ").map((v) => `<code>{${esc(v)}}</code>`).join(" ")}</p>` : ""}
      <div class="field" style="margin-top:12px"><label for="em-s-${esc(r.kind)}">Subject</label><input id="em-s-${esc(r.kind)}" type="text" value="${esc(r.subject)}"></div>
      <div class="field"><label for="em-b-${esc(r.kind)}">Message</label><textarea id="em-b-${esc(r.kind)}" style="min-height:320px">${esc(r.body)}</textarea></div>
      <div class="field"><span class="hint">Preview</span><pre class="em-prev"></pre></div>
      <div class="toolbar"><button class="btn btn-primary btn-sm" data-act="save">Save</button><button class="btn-link" data-act="reset">Reset to original</button></div></details>`).join("")
    || `<div class="card empty">Nothing here yet.</div>`}`;
  $$("details[data-kind]", el).forEach((f) => {
    const subj = $("input", f), body = $("textarea", f), prev = $(".em-prev", f);
    const show = () => (prev.textContent = `Subject: ${fill(subj.value)}\n\n${fill(body.value)}`);
    subj.addEventListener("input", show); body.addEventListener("input", show); show(); f._show = show;
    f.addEventListener("click", guard(async (e) => {
      const b = e.target.closest("[data-act]"); if (!b) return; e.preventDefault();
      const r = rows.find((x) => x.kind === f.dataset.kind);
      if (b.dataset.act === "reset") { if (!confirm("Go back to the original text?")) return; subj.value = r.default_subject; body.value = r.default_body; show(); }
      if (!subj.value.trim() || !body.value.trim()) throw new Error("Subject and message can't be empty.");
      const { error } = await C.from("email_templates").update({ subject: subj.value, body: body.value, updated_at: new Date().toISOString() }).eq("kind", f.dataset.kind);
      if (error) throw error;
      Object.assign(r, { subject: subj.value, body: body.value });
      $("summary .muted", f).textContent = `· to ${r.sent_to}${edited(r) ? " · edited" : ""}`;
      toast("Saved");
    }));
  });
  $("#em-fb").addEventListener("change", guard(async (e) => {
    const on = e.target.checked;
    const { error } = await C.from("event_settings").update({ decision_feedback: on, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) { e.target.checked = !on; throw error; }
    st.decision_feedback = on; setFb(on); $$("details[data-kind]", el).forEach((f) => f._show?.());
    toast(on ? "Reviewer feedback will be included" : "Reviewer feedback will be left out");
  }));
}

// ───────────── Staff (admin) ─────────────
const ROLE_LABEL = { admin: "Administrator", chief_editor: "Chief Editor", reviewer: "Reviewer", comms_editor: "Communications editor" };
async function team(pane) {
  const d = await rpc("admin_staff");
  pane.innerHTML = `<div id="team"><h1 style="font-size:1.9rem">Staff</h1>
    <form class="panel" id="inv"><h3>Add staff</h3>
      <p class="muted" style="font-size:.9rem">Invite-only. They sign in with this email.</p>
      <div class="toolbar"><input type="email" id="inv-email" placeholder="name@umd.edu" required aria-label="Email" style="min-width:240px">
        <select id="inv-role" aria-label="Role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
        <button class="btn btn-primary btn-sm">Add</button></div></form>
    <div class="table-wrap"><table class="data"><thead><tr><th>Person</th><th>Roles</th><th>Reviewer pools (tracks)</th><th>Open</th></tr></thead><tbody>
    ${d.users.map((u) => `<tr data-id="${u.id}" data-email="${esc(u.email)}"><td><strong>${esc(u.name || "")}</strong><br><span class="muted">${esc(u.email)}</span></td>
      <td>${(u.roles || []).filter((r) => r.active && ROLE_LABEL[r.role]).map((r) => `<span class="chip">${ROLE_LABEL[r.role]} <button class="btn-link" data-rm="${r.role}" aria-label="Remove ${ROLE_LABEL[r.role]} role" style="font-size:.8rem">✕</button></span>`).join(" ")}</td>
      <td>${u.roles?.some((r) => r.role === "reviewer" && r.active) ? `<div class="pools" data-pools="${(u.pools || []).join(",")}">${(u.pools || []).map((id) => `<span class="chip ${trackClass(id)}" style="margin:0 6px 6px 0"><span class="dot"></span>${esc(trackName(PUB.tracks, id))} <button class="btn-link" data-unpool="${id}" aria-label="Remove from ${esc(trackName(PUB.tracks, id))}" style="font-size:.8rem">✕</button></span>`).join("")}
        ${PUB.tracks.some((t) => !u.pools?.includes(t.id)) ? `<select data-addpool aria-label="Add to a track pool" style="max-width:340px"><option value="">Add to a track…</option>${PUB.tracks.filter((t) => !u.pools?.includes(t.id)).map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>` : ""}</div>` : `<span class="muted">—</span>`}</td>
      <td class="mono">${u.open}</td></tr>`).join("")}</tbody></table></div>
    ${d.invites.length ? `<h3 style="margin-top:24px">Pending invitations</h3><ul>${d.invites.map((i) => `<li>${esc(i.email)} — ${ROLE_LABEL[i.role] || i.role}</li>`).join("")}</ul>` : ""}
    <p class="muted" style="font-size:.88rem;margin-top:16px">New abstracts go to the reviewer in the track pool with the fewest open papers. Nobody reviews their own work or a declared conflict.</p></div>`;
  const root = $("#team");
  $("#inv").addEventListener("submit", guard(async (e) => {
    e.preventDefault();
    const r = await rpc("admin_set_role", { p_email: $("#inv-email").value, p_role: $("#inv-role").value, p_track: null, p_active: true });
    toast(r.pending ? "Invitation recorded; role applies when they first sign in" : "Role granted"); go("team");
  }));
  const setPools = async (tr, ids) => { await rpc("admin_set_pool", { p_user: tr.dataset.id, p_tracks: ids }); toast("Pool updated"); go("team"); };
  const poolsOf = (tr) => ($("[data-pools]", tr).dataset.pools || "").split(",").filter(Boolean).map(Number);
  root.addEventListener("click", guard(async (e) => {
    const x = e.target.closest("[data-unpool]");
    if (x) { const tr = x.closest("tr"); return setPools(tr, poolsOf(tr).filter((id) => id !== +x.dataset.unpool)); }
    const b = e.target.closest("[data-rm]"); if (!b) return;
    const tr = b.closest("tr"); if (!confirm(`Remove the ${ROLE_LABEL[b.dataset.rm]} role from ${tr.dataset.email}?`)) return;
    await rpc("admin_set_role", { p_email: tr.dataset.email, p_role: b.dataset.rm, p_track: null, p_active: false }); toast("Role removed"); go("team");
  }));
  root.addEventListener("change", guard(async (e) => {
    if (!("addpool" in e.target.dataset) || !e.target.value) return;
    const tr = e.target.closest("tr");
    await setPools(tr, [...poolsOf(tr), +e.target.value]);
  }));
}
