// Staff workspace: submissions, reviews, Chief Editor approvals, content and team.
// Navigation is derived from the signed-in user's roles; the server checks every
// call again, so hiding a tab is a convenience, not the security boundary.
import { header, db, loadPublic, esc, paras, fmtET, fmtCutoff, fmtDay, url, toast, trackName, trackClass, wordCount } from "./site.js";
import { requireSession, signOut } from "./auth.js";
import { abstractPdf, pdfName, downloadAbstract } from "./pdf.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const AUTHOR_OUTCOME = { accepted_oral: "Accepted — Oral presentation", accepted_poster: "Accepted — Poster presentation", waitlisted: "Waitlisted", declined: "Not accepted" };
const OUTCOME = { accepted_oral: "Accept — Oral", accepted_poster: "Accept — Poster", waitlisted: "Waitlist", declined: "Decline" };
const STATE = { queue: "Track queue", assigned: "Assigned", awaiting_ce: "Awaiting Chief Editor", changes_requested: "Changes requested", approved: "Approved to send", sent: "Sent", none: "—" };
const CRIT = [["relevance", "Relevance"], ["objective", "Problem & objective"], ["method", "Method"], ["findings", "Findings & readiness"], ["clarity", "Clarity"]];
const STATUS = { undergraduate: "Undergraduate", masters: "Master's", doctoral: "Doctoral" };

let C, PUB, ME, roles = new Set(), active;
const rpc = async (name, args) => { const { data, error } = await C.rpc(name, args); if (error) throw new Error(error.message); return data; };
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

export async function staff() {
  header("staff");
  const main = $("#main");
  const s = await requireSession(main, { staff: true, heading: "Organizer sign-in", intro: "Staff accounts are invite-only. Sign in with the email address an administrator added to the team." });
  if (!s) return;
  if (location.hash.includes("access_token")) history.replaceState(null, "", location.pathname);
  C = await db(); PUB = await loadPublic();
  ME = await rpc("my_roles");
  roles = new Set(ME.roles.map((r) => r.role));
  if (!roles.size) {
    main.innerHTML = `<div class="wrap" style="padding:56px 24px"><div class="alert alert-warn"><strong>No staff role on this account.</strong>
      <p style="margin:.4em 0 0">${esc(s.user.email)} is not on the organizing team. Ask an administrator to add you, then sign in again. Students should use the <a href="${url("portal/index.html")}">student portal</a>.</p></div>
      <button class="btn btn-ghost" id="so">Sign out</button></div>`;
    return $("#so").addEventListener("click", signOut);
  }
  if (roles.has("admin") && ME.mfa_required && !ME.admin_ok) { await mfa(main, s); ME = await rpc("my_roles"); }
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
const TABS = [
  ["submissions", "Submissions", () => (roles.has("admin") && ME.admin_ok) || roles.has("track_chair")],
  ["reviews", "My reviews", () => roles.has("reviewer")],
  ["approvals", "Approvals", () => roles.has("chief_editor")],
  ["content", "Website content", () => roles.has("comms_editor") || (roles.has("admin") && ME.admin_ok)],
  ["team", "Team & reviewer pools", () => roles.has("admin") && ME.admin_ok],
];

function shell(main, s) {
  const tabs = TABS.filter(([, , ok]) => ok());
  main.innerHTML = `<div class="staff-shell">
    <nav class="staff-nav" aria-label="Workspace">
      ${tabs.map(([k, l]) => `<button data-tab="${k}">${l}<span class="count" data-count="${k}" hidden></span></button>`).join("")}
      <div class="who">${esc(ME.name || s.user.email)}<br><span style="font-size:.8rem">${[...roles].map((r) => r.replace("_", " ")).join(", ")}</span><br>
        <button class="btn-link" id="so">Sign out</button></div>
    </nav>
    <div class="staff-main" id="pane"></div></div>`;
  $("#so").addEventListener("click", signOut);
  $$(".staff-nav button[data-tab]").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab)));
  if (roles.has("admin") && !ME.admin_ok) toast("Admin tools need two-step verification. Sign in again to enable them.");
  const wanted = new URLSearchParams(location.search).get("tab");
  go(tabs.some(([k]) => k === wanted) ? wanted : tabs[0]?.[0]);
}

function go(tab) {
  active = tab;
  $$(".staff-nav button[data-tab]").forEach((b) => b.setAttribute("aria-current", b.dataset.tab === tab));
  history.replaceState(null, "", `?tab=${tab}`);
  const pane = $("#pane");
  pane.innerHTML = `<p class="loading">Loading…</p>`;
  ({ submissions, reviews, approvals, content, team })[tab]?.(pane).catch((e) => (pane.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`));
}
const count = (k, n) => { const el = $(`[data-count="${k}"]`); if (el) { el.hidden = !n; el.textContent = n; } };

function packetHtml(p, { blindNote = false } = {}) {
  return `<div class="preview">
    <span class="eyebrow">${esc(p.ref)} · version ${p.version} · ${esc(p.track_name || "")}</span>
    <h2>${esc(p.title)}</h2>
    ${p.authors ? `<div class="authors">${p.authors.map((a) => `${esc(a.name)} <span class="muted">(${esc(a.affiliation)})</span>`).join(", ")}</div>
      <p class="muted" style="font-size:.9rem;margin:6px 0 0">Presenting: <strong>${esc(p.presenter_name)}</strong> (${STATUS[p.student_status] || "—"}) · Advisor: ${esc(p.advisor)}</p>`
      : blindNote ? `<p class="muted">Author details are hidden under blind review.</p>` : ""}
    ${p.secondary_topic ? `<p class="muted" style="font-size:.9rem;margin:4px 0 0">Secondary topic: ${esc(p.secondary_topic)}</p>` : ""}
    ${p.ongoing ? `<p><span class="chip">Ongoing research</span></p>` : ""}
    <div class="abstract-text">${esc(p.abstract)}</div>
    <p class="mono muted" style="margin-top:12px">${p.word_count} words · submitted ${esc(fmtET(p.submitted_at))}</p></div>`;
}
const pdfOf = (p) => downloadAbstract({ ...p, track_id: p.track_id }, { trackName: p.track_name, conference: PUB.settings.name });

// ───────────── Submissions (admin / track chair) ─────────────
async function submissions(pane) {
  const [rows, staffData] = await Promise.all([rpc("admin_submissions"), rpc("admin_staff").catch(() => ({ users: [] }))]);
  const reviewers = staffData.users.filter((u) => u.roles?.some((r) => r.role === "reviewer" && r.active));
  const isAdmin = roles.has("admin") && ME.admin_ok;
  const k = {
    total: rows.filter((r) => r.status !== "withdrawn").length,
    queue: rows.filter((r) => r.review_state === "queue").length,
    pending: rows.filter((r) => ["assigned", "changes_requested"].includes(r.review_state)).length,
    awaiting: rows.filter((r) => r.review_state === "awaiting_ce").length,
    sent: rows.filter((r) => r.review_state === "sent").length,
    confirmed: rows.filter((r) => r.decision?.response === "confirmed").length,
  };
  count("submissions", k.queue);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Submissions</h1>
    <div class="kpis">
      <div class="kpi"><b>${k.total}</b><span>Active submissions</span></div>
      <div class="kpi"><b style="color:var(--danger)">${k.queue}</b><span>Unassigned (track queue)</span></div>
      <div class="kpi"><b>${k.pending}</b><span>Reviews pending</span></div>
      <div class="kpi"><b>${k.awaiting}</b><span>Awaiting Chief Editor</span></div>
      <div class="kpi"><b>${k.sent}</b><span>Decisions sent</span></div>
      <div class="kpi"><b>${k.confirmed}</b><span>Presenters confirmed</span></div>
    </div>
    <div class="toolbar">
      <input type="search" id="q" placeholder="Search ID or title" aria-label="Search by submission ID or title">
      <select id="f-track" aria-label="Track"><option value="">All tracks</option>${PUB.tracks.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
      <select id="f-state" aria-label="Review status"><option value="">All review states</option>${Object.entries(STATE).filter(([k]) => k !== "none").map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}<option value="withdrawn">Withdrawn</option></select>
      <select id="f-rev" aria-label="Reviewer"><option value="">All reviewers</option>${reviewers.map((u) => `<option value="${u.id}">${esc(u.name || u.email)}</option>`).join("")}</select>
      <select id="f-dec" aria-label="Decision"><option value="">Any decision</option>${Object.entries(OUTCOME).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <select id="f-conf" aria-label="Confirmation"><option value="">Any confirmation</option><option value="confirmed">Confirmed</option><option value="declined">Declined</option><option value="pending">Awaiting response</option></select>
      ${isAdmin ? `<span style="flex:1"></span><button class="btn btn-ghost btn-sm" id="zip">Download PDFs (ZIP)</button><button class="btn btn-ghost btn-sm" id="csv">Export CSV</button>
        ${k.queue ? `<button class="btn btn-dark btn-sm" id="route">Route queued abstracts</button>` : ""}` : ""}
    </div>
    <div class="table-wrap"><table class="data"><thead><tr><th>ID</th><th>Title</th><th>Track</th><th>Reviewer</th><th>Review</th><th>Decision</th><th>Confirmation</th></tr></thead><tbody id="tb"></tbody></table></div>
    <p class="muted" id="n" style="font-size:.88rem"></p>
    <dialog id="det"><div class="dlg-body" id="det-body"></div><div class="dlg-foot"><button class="btn btn-ghost" id="det-close">Close</button></div></dialog>`;

  const filtered = () => {
    const q = $("#q").value.trim().toLowerCase(), t = $("#f-track").value, st = $("#f-state").value, rv = $("#f-rev").value, dc = $("#f-dec").value, cf = $("#f-conf").value;
    return rows.filter((r) => (!q || (r.ref || "").toLowerCase().includes(q) || (r.title || "").toLowerCase().includes(q))
      && (!t || String(r.track_id) === t) && (!st || (st === "withdrawn" ? r.status === "withdrawn" : r.review_state === st && r.status !== "withdrawn"))
      && (!rv || r.reviewer_id === rv) && (!dc || r.decision?.outcome === dc)
      && (!cf || (cf === "pending" ? r.decision?.state === "sent" && /accepted/.test(r.decision.outcome) && !r.decision.response : r.decision?.response === cf)));
  };
  const draw = () => {
    const list = filtered();
    $("#tb").innerHTML = list.map((r) => `<tr class="clickable" data-id="${r.id}" tabindex="0">
      <td class="mono">${esc(r.ref)}${r.window === "late" ? ` <span class="chip">late</span>` : ""}</td>
      <td>${esc(r.title)}${r.screening?.outcome === "flagged" ? ` <span class="chip" style="background:#ffe6d9">flagged</span>` : ""}${r.clarification && !r.clarification.responded_at ? ` <span class="chip">clarification</span>` : ""}</td>
      <td><span class="chip ${trackClass(r.track_id)}"><span class="dot"></span>T${r.track_id}</span></td>
      <td>${r.status === "withdrawn" ? `<span class="muted">Withdrawn</span>` : esc(r.reviewer || "—")}</td>
      <td><span class="state-pill" data-s="${r.review_state}">${STATE[r.review_state]}</span></td>
      <td>${r.decision?.outcome ? esc(OUTCOME[r.decision.outcome]) + (r.decision.state === "sent" ? "" : ` <small class="muted">(${STATE[r.decision.state] || r.decision.state})</small>`) : "—"}</td>
      <td>${r.decision?.response ? `<span class="${r.decision.response === "confirmed" ? "badge-yes" : "badge-no"}">${r.decision.response}</span>` : r.decision?.state === "sent" && /accepted/.test(r.decision.outcome) ? "Awaiting" : "—"}</td></tr>`).join("")
      || `<tr><td colspan="7" class="empty">No submissions match.</td></tr>`;
    $("#n").textContent = `${list.length} of ${rows.length} shown`;
  };
  $$(".toolbar input, .toolbar select", pane).forEach((x) => x.addEventListener("input", draw));
  draw();
  const open = (id) => detail(rows.find((r) => r.id === id), reviewers, isAdmin, () => go("submissions"));
  $("#tb").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) open(tr.dataset.id); });
  $("#tb").addEventListener("keydown", (e) => { const tr = e.target.closest("tr[data-id]"); if (tr && e.key === "Enter") open(tr.dataset.id); });
  $("#det-close").addEventListener("click", () => $("#det").close());
  $("#route")?.addEventListener("click", guard(async () => { const r = await rpc("admin_route_queue"); toast(`${r.assigned} abstract(s) assigned`); go("submissions"); }));

  $("#csv")?.addEventListener("click", guard(async () => {
    const list = filtered();
    const packets = await rpc("staff_packets", { p_ids: list.map((r) => r.id), p_purpose: "csv" });
    const byId = Object.fromEntries(packets.map((p) => [p.id, p]));
    const head = ["submission_id", "version", "title", "track", "secondary_topic", "authors", "presenting_student", "student_status", "advisor", "status", "review_state", "reviewer", "decision", "confirmation", "submitted_at"];
    const csv = [head, ...list.map((r) => { const p = byId[r.id] || {}; return [r.ref, r.version, r.title, trackName(PUB.tracks, r.track_id), p.secondary_topic, (p.authors || []).map((a) => `${a.name} (${a.affiliation})`).join("; "),
      p.presenter_name, STATUS[p.student_status] || "", p.advisor, r.status, STATE[r.review_state], r.reviewer, r.decision?.outcome ? OUTCOME[r.decision.outcome] : "", r.decision?.response || "", r.submitted_at]; })]
      .map((row) => row.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    save(new Blob(["﻿" + csv], { type: "text/csv" }), `matc2027_submissions_${new Date().toISOString().slice(0, 10)}.csv`);
  }));
  $("#zip")?.addEventListener("click", guard(async (e) => {
    const list = filtered().filter((r) => r.version > 0);
    if (!list.length) return toast("Nothing to download", true);
    e.target.disabled = true; e.target.textContent = "Preparing…";
    try {
      const [{ default: JSZip }, packets] = await Promise.all([import("https://esm.sh/jszip@3.10.1"), rpc("staff_packets", { p_ids: list.map((r) => r.id), p_purpose: "zip" })]);
      const zip = new JSZip();
      for (const p of packets) zip.file(pdfName(p), (await abstractPdf(p, { trackName: p.track_name, conference: PUB.settings.name })).output("arraybuffer"));
      save(await zip.generateAsync({ type: "blob" }), `matc2027_abstracts_${new Date().toISOString().slice(0, 10)}.zip`);
    } finally { e.target.disabled = false; e.target.textContent = "Download PDFs (ZIP)"; }
  }));
}

function save(blob, name) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function detail(r, reviewers, isAdmin, refresh) {
  const dlg = $("#det"), body = $("#det-body");
  body.innerHTML = `<p class="loading">Loading…</p>`; dlg.showModal();
  const p = isAdmin ? (await rpc("staff_packets", { p_ids: [r.id], p_purpose: "view" }))[0] : null;
  const scr = r.screening || {};
  const eligible = reviewers.filter((u) => u.id !== r.reviewer_id);
  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:12px;align-items:start;flex-wrap:wrap">
      <div><span class="eyebrow">${esc(r.ref)} · ${esc(r.owner_email || "")}</span><h2 style="font-size:1.4rem;margin:0">${esc(r.title)}</h2></div>
      <span class="state-pill" data-s="${r.review_state}">${STATE[r.review_state]}</span></div>
    <p class="muted" style="font-size:.9rem">Reviewer: <strong>${esc(r.reviewer || "unassigned")}</strong>${r.due_date ? ` · due ${esc(r.due_date)}` : ""} · Version ${r.version} · ${esc(trackName(PUB.tracks, r.track_id))}</p>
    ${p ? `${packetHtml(p)}<div class="toolbar" style="margin-top:12px"><button class="btn btn-ghost btn-sm" id="d-pdf">Download PDF</button>${p.attachment_path ? `<button class="btn btn-ghost btn-sm" id="d-att">Open author's attached PDF</button>` : ""}</div>` : `<p class="muted">Abstract text is available to administrators.</p>`}
    ${r.status === "submitted" ? `
    <div class="panel"><h3>Assign reviewer</h3>
      <div class="toolbar"><select id="d-rev" aria-label="Reviewer"><option value="">Choose a reviewer…</option>${eligible.map((u) => `<option value="${u.id}">${esc(u.name || u.email)} — ${u.open} open${u.pools?.includes(r.track_id) ? " · in track pool" : ""}</option>`).join("")}</select>
      <button class="btn btn-dark btn-sm" id="d-assign">${r.reviewer_id ? "Reassign" : "Assign"}</button></div>
      <p class="muted" style="font-size:.85rem;margin:0">Reassigning ends the current assignment and invalidates any unsent recommendation. Each change is recorded.</p></div>
    ${isAdmin || roles.has("chief_editor") ? `<div class="panel"><h3>Initial screening</h3>
      <form id="d-scr">
        <label class="check"><input type="checkbox" name="eligible" ${scr.eligible !== false ? "checked" : ""}> Presenter is an eligible student</label>
        <label class="check"><input type="checkbox" name="in_scope" ${scr.in_scope !== false ? "checked" : ""}> Within transportation scope</label>
        <label class="check"><input type="checkbox" name="duplicate" ${scr.duplicate ? "checked" : ""}> Possible substantial duplicate</label>
        <div class="field" style="margin-top:10px"><label for="d-reason">Outcome reason</label><textarea id="d-reason" name="reason" style="min-height:70px">${esc(scr.reason || "")}</textarea></div>
        <p class="muted" style="font-size:.85rem">Screening flags have no rejection authority. Flagged abstracts still go to the assigned reviewer.</p>
        <button class="btn btn-ghost btn-sm">Record screening</button></form></div>
    <div class="panel"><h3>Request clarification from the author</h3>
      <form id="d-clar"><div class="field"><label for="d-cmsg">Message to author</label><textarea id="d-cmsg" required style="min-height:80px"></textarea></div>
        <div class="row"><div class="field"><label for="d-cdue">Response due (ET)</label><input id="d-cdue" type="datetime-local" required></div>
        <div class="field"><label class="check" style="margin-top:30px"><input type="checkbox" id="d-crev"> Allow a revised abstract</label></div></div>
        <button class="btn btn-ghost btn-sm">Send request</button></form></div>` : ""}` : ""}
    ${isAdmin && r.decision?.state === "sent" ? `<div class="panel"><h3>Follow-up decision</h3>
      <p class="muted" style="font-size:.9rem">Promotions and corrections go back to the assigned reviewer and need Chief Editor approval before they are sent.</p>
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

// ───────────── Reviewer ─────────────
async function reviews(pane) {
  const list = await rpc("reviewer_queue");
  const open = list.filter((a) => a.decision?.state !== "sent").length;
  count("reviews", open);
  const pending = list.filter((a) => !a.decision || ["draft", "changes_requested"].includes(a.decision.state)).length;
  pane.innerHTML = `<h1 style="font-size:1.9rem">My reviews</h1>
    <div class="kpis"><div class="kpi"><b>${pending}</b><span>To review or revise</span></div>
      <div class="kpi"><b>${list.filter((a) => a.decision?.state === "awaiting_ce").length}</b><span>With Chief Editor</span></div>
      <div class="kpi"><b>${list.filter((a) => a.decision?.state === "approved").length}</b><span>Approved — ready to send</span></div>
      <div class="kpi"><b>${list.filter((a) => a.decision?.state === "sent").length}</b><span>Sent</span></div></div>
    ${list.length ? `<div class="toolbar"><select id="pick" aria-label="Assignment" style="min-width:320px">${list.map((a, i) => `<option value="${i}">${esc(a.ref)} — ${esc(a.packet.title).slice(0, 70)} [${STATE[a.decision?.state] || "To review"}]</option>`).join("")}</select></div>
      <div id="rv"></div>` : `<div class="card empty">No abstracts are assigned to you right now.</div>`}`;
  if (!list.length) return;
  const sel = $("#pick");
  const show = () => reviewForm(list[+sel.value], $("#rv"));
  sel.addEventListener("change", show);
  const first = list.findIndex((a) => !a.decision || ["draft", "changes_requested", "approved"].includes(a.decision.state));
  sel.value = String(Math.max(0, first)); show();
}

function reviewForm(a, el) {
  const r = a.review || {}, d = a.decision || {};
  const locked = ["awaiting_ce", "sent"].includes(d.state);
  const blind = !a.packet.authors;
  el.innerHTML = `<div class="split">
    <div>${packetHtml(a.packet, { blindNote: blind })}
      <div class="toolbar" style="margin-top:12px"><button class="btn btn-ghost btn-sm" id="r-pdf">Download PDF</button>
        ${!locked ? `<button class="btn btn-ghost btn-sm" id="r-conflict">Declare a conflict</button>` : ""}</div>
      ${a.screening?.outcome === "flagged" ? `<div class="alert alert-warn" style="margin-top:12px"><strong>Screening flag:</strong> ${esc(a.screening.reason || "")}</div>` : ""}
      ${a.clarification ? `<div class="panel" style="margin-top:12px"><h3>Clarification</h3>${paras(a.clarification.message)}
        ${a.clarification.response ? `<p><strong>Author response:</strong></p>${paras(a.clarification.response)}` : `<p class="muted">Awaiting the author's response (due ${esc(fmtET(a.clarification.due_at))}).</p>`}</div>` : ""}
    </div>
    <form id="rf" class="panel" novalidate>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3 style="margin:0">${d.kind && d.kind !== "initial" ? `${d.kind === "promotion" ? "Waitlist promotion" : "Correction"}` : "Review"}</h3>
        <span class="state-pill" data-s="${d.state || ""}">${STATE[d.state] || "Not started"}</span></div>
      <p class="muted" style="font-size:.88rem">Due ${esc(a.due_date || "—")}. Score each criterion from 1 (weak) to 5 (excellent).</p>
      ${d.state === "changes_requested" ? `<div class="alert alert-warn"><strong>Chief Editor requested changes:</strong>${paras(d.ce_comment)}</div>` : ""}
      ${d.state === "approved" && d.ce_comment ? `<div class="alert alert-ok"><strong>Chief Editor:</strong> ${esc(d.ce_comment)}</div>` : ""}
      <fieldset style="border:none;padding:0;margin:0 0 14px" ${locked ? "disabled" : ""}>
        <legend class="sr-only">Scores</legend>
        <div class="scores">${CRIT.map(([k, l]) => `<div class="field score-field"><label for="s-${k}">${l}</label>
          <select id="s-${k}" name="${k}"><option value="">–</option>${[1, 2, 3, 4, 5].map((n) => `<option ${r[k] === n ? "selected" : ""}>${n}</option>`).join("")}</select></div>`).join("")}</div>
        <span class="error-text" id="scores-err"></span>
        <div class="field"><label for="outcome">Proposed outcome</label>
          <select id="outcome" name="outcome"><option value="">Choose…</option>${Object.entries(OUTCOME).map(([k, v]) => `<option value="${k}" ${d.outcome === k ? "selected" : ""}>${v}</option>`).join("")}</select>
          <span class="error-text" id="outcome-err"></span></div>
        <div class="field" id="rat-wrap" ${d.outcome === "declined" ? "" : "hidden"}><label for="decline_rationale">Decline rationale <span class="req">*</span></label>
          <span class="hint">Required for a proposed decline. Seen by the Chief Editor, not the author.</span>
          <textarea id="decline_rationale" name="decline_rationale" style="min-height:80px">${esc(d.decline_rationale || "")}</textarea><span class="error-text" id="decline_rationale-err"></span></div>
        <div class="field"><label for="author_message">Message to the author</label>
          <span class="hint">Sent exactly as approved. Include constructive comments.</span>
          <textarea id="author_message" name="author_message">${esc(d.author_message || "")}</textarea><span class="error-text" id="author_message-err"></span></div>
        <div class="field"><label for="confidential_notes">Confidential notes</label>
          <span class="hint">For the committee only. Never shown to the author or included in emails.</span>
          <textarea id="confidential_notes" name="confidential_notes" style="min-height:80px">${esc(r.confidential_notes || "")}</textarea></div>
      </fieldset>
      ${d.state === "sent" ? `<div class="alert alert-ok">Sent ${esc(fmtET(d.sent_at))}.</div>`
        : d.state === "awaiting_ce" ? `<div class="alert alert-info">With the Chief Editor for approval.</div>`
        : d.state === "approved" ? `<div class="toolbar"><button type="button" class="btn btn-primary" id="r-send">Preview and send decision</button><button type="button" class="btn btn-ghost" id="r-save">Edit (requires re-approval)</button></div>`
        : `<div class="toolbar"><button type="button" class="btn btn-ghost" id="r-save">Save draft</button><button type="button" class="btn btn-primary" id="r-submit">Submit to Chief Editor</button></div>`}
    </form></div>
    <dialog id="send-dlg"><div class="dlg-body" id="send-body"></div><div class="dlg-foot"><button class="btn btn-ghost" id="send-cancel">Cancel</button><button class="btn btn-primary" id="send-go">Send to author</button></div></dialog>`;
  $("#outcome").addEventListener("change", (e) => ($("#rat-wrap").hidden = e.target.value !== "declined"));
  $("#r-pdf").addEventListener("click", () => pdfOf(a.packet));
  const payload = () => Object.fromEntries([...CRIT.map(([k]) => [k, $("#s-" + k).value || null]), ...["outcome", "author_message", "decline_rationale", "confidential_notes"].map((k) => [k, $("#" + k).value])]);
  const reload = () => go("reviews");
  $("#r-save")?.addEventListener("click", guard(async () => {
    if (d.state === "approved" && !confirm("Saving changes withdraws the Chief Editor's approval. Continue?")) return;
    await rpc("save_review", { p_assignment: a.assignment_id, p: payload() }); toast("Saved"); reload();
  }));
  $("#r-submit")?.addEventListener("click", guard(async () => {
    await rpc("save_review", { p_assignment: a.assignment_id, p: payload() });
    const res = await rpc("submit_recommendation", { p_assignment: a.assignment_id });
    $$(".error-text", el).forEach((x) => (x.textContent = ""));
    if (!res.ok) { Object.entries(res.errors).forEach(([k, v]) => { const t = $(`#${k}-err`); if (t) t.textContent = v; }); return toast("Complete the highlighted items", true); }
    toast("Submitted to the Chief Editor"); reload();
  }));
  $("#r-conflict")?.addEventListener("click", guard(async () => {
    const note = prompt("Briefly describe the conflict (for example: my advisee, same lab, coauthor). The abstract will be reassigned.");
    if (note === null) return;
    await rpc("declare_conflict", { p_assignment: a.assignment_id, p_note: note }); toast("Conflict recorded; abstract returned for reassignment"); reload();
  }));
  $("#r-send")?.addEventListener("click", () => {
    $("#send-body").innerHTML = `<p class="eyebrow">What the author of ${esc(a.ref)} will see</p>
      <h2 style="font-size:1.4rem">${esc(AUTHOR_OUTCOME[d.outcome])}</h2><div class="preview">${paras(d.author_message)}</div>
      <p class="muted" style="font-size:.9rem;margin-top:12px">This exact approved message will appear on the student's dashboard and one email will be queued. ${/accepted/.test(d.outcome) ? `The student must confirm by ${esc(fmtCutoff(d.confirm_deadline || PUB.settings.confirm_deadline))}.` : ""}</p>`;
    $("#send-dlg").showModal();
  });
  $("#send-cancel")?.addEventListener("click", () => $("#send-dlg").close());
  $("#send-go")?.addEventListener("click", guard(async (e) => {
    e.target.disabled = true;
    try { await rpc("send_decision", { p_decision: d.id }); toast("Decision sent"); $("#send-dlg").close(); reload(); }
    finally { e.target.disabled = false; }
  }));
}

// ───────────── Chief Editor ─────────────
async function approvals(pane) {
  const list = await rpc("ce_queue");
  const waiting = list.filter((x) => x.state === "awaiting_ce");
  count("approvals", waiting.length);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Chief Editor approvals</h1>
    <p class="muted">Read the abstract, scores and proposed decision. Approve the exact outcome and author message, or return it with the changes required. Your comments are private to the reviewer.</p>
    ${list.length ? list.map((x, i) => `<div class="panel">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><div><span class="eyebrow">${esc(x.ref)} · reviewer ${esc(x.reviewer)}${x.kind !== "initial" ? ` · ${x.kind}` : ""} · revision ${x.revision}</span>
        <h3 style="margin:0">${esc(x.packet.title)}</h3></div><span class="state-pill" data-s="${x.state}">${STATE[x.state]}</span></div>
      <details ${x.state === "awaiting_ce" ? "open" : ""} style="margin-top:12px"><summary>Abstract, review and proposed decision</summary>
        <div class="split" style="margin-top:12px">${packetHtml(x.packet)}
          <div><div class="panel"><h3>Scores</h3><table class="data">${CRIT.map(([k, l]) => `<tr><td>${l}</td><td class="mono">${x.review?.[k] ?? "—"}</td></tr>`).join("")}
            <tr><td><strong>Total</strong></td><td class="mono"><strong>${CRIT.reduce((t, [k]) => t + (x.review?.[k] || 0), 0)} / 25</strong></td></tr></table>
            ${x.review?.confidential_notes ? `<p style="margin-top:12px"><strong>Confidential notes:</strong></p>${paras(x.review.confidential_notes)}` : ""}</div>
            <div class="panel"><h3>Proposed: ${esc(OUTCOME[x.outcome] || "—")}</h3>
              ${x.decline_rationale ? `<p><strong>Decline rationale:</strong></p>${paras(x.decline_rationale)}` : ""}
              <p><strong>Message to author:</strong></p><div class="preview" style="padding:16px">${paras(x.author_message)}</div>
              ${x.screening?.outcome === "flagged" ? `<div class="alert alert-warn" style="margin-top:10px">Screening flag: ${esc(x.screening.reason || "")}</div>` : ""}</div>
          </div></div>
        ${x.state === "awaiting_ce" ? (x.own_assignment ? `<div class="alert alert-warn">You are the assigned reviewer on this abstract, so another Chief Editor must approve it.</div>` : `
        <form class="ce-form" data-i="${i}"><div class="field"><label for="ce-${i}">Editorial comment (private to the reviewer)</label><textarea id="ce-${i}" style="min-height:80px"></textarea></div>
          <div class="toolbar"><button class="btn btn-primary" data-ok="1">Approve exactly as written</button><button class="btn btn-ghost" data-ok="0">Return with required changes</button></div></form>`) : x.ce_comment ? `<p class="muted">Your comment: ${esc(x.ce_comment)}</p>` : ""}
      </details></div>`).join("") : `<div class="card empty">Nothing is waiting for approval.</div>`}`;
  $$(".ce-form", pane).forEach((f) => f.addEventListener("click", guard(async (e) => {
    const b = e.target.closest("button[data-ok]"); if (!b) return; e.preventDefault();
    const x = list[+f.dataset.i];
    await rpc("ce_decide", { p_decision: x.decision_id, p_approve: b.dataset.ok === "1", p_comment: $(`#ce-${f.dataset.i}`).value });
    toast(b.dataset.ok === "1" ? "Approved — the reviewer can now send it" : "Returned to the reviewer"); go("approvals");
  })));
}

// ───────────── Content (communications editor) ─────────────
const ET_FIELDS = [["call_opens", "Call opens"], ["deadline", "Submissions close (exclusive: use 12:00 a.m. the day after the published deadline)"],
  ["late_opens", "Late window opens"], ["late_closes", "Late window closes (exclusive)"], ["decisions_release_at", "Decisions can be sent from"], ["confirm_deadline", "Presenter confirmation closes (exclusive)"]];

async function content(pane) {
  const [{ data: st }, { data: blocks }, { data: spk }, { data: ses }, { data: ms }, { data: tr }] = await Promise.all([
    C.from("event_settings").select("*").single(), C.from("content_blocks").select("*").order("key"),
    C.from("speakers").select("*").order("sort"), C.from("sessions").select("*").order("day").order("sort"),
    C.from("milestones").select("*").order("sort"), C.from("tracks").select("*").order("sort")]);
  pane.innerHTML = `<h1 style="font-size:1.9rem">Website content</h1>
    <p class="muted">Changes go live without a code deployment. Only records marked <strong>published</strong> appear on the public site.</p>
    <div class="toolbar">${["Event & dates", "Page text", "Speakers", "Program", "Important dates", "Tracks", "Files"].map((l, i) => `<button class="btn btn-sm ${i ? "btn-ghost" : "btn-dark"}" data-sub="${i}">${l}</button>`).join("")}</div>
    <div id="sub"></div>`;
  const subs = [
    () => settingsForm(st), () => blocksForm(blocks),
    () => crud("speakers", spk, [["name", "Name", "text"], ["role_label", "Role (e.g. Research keynote)", "text"], ["title", "Title", "text"], ["affiliation", "Affiliation", "text"], ["talk_title", "Talk title", "text"], ["bio", "Biography", "textarea"], ["photo_url", "Photo URL", "url"], ["photo_alt", "Photo alt text", "text"], ["sort", "Order", "number"], ["published", "Published", "check"]], { name: "New speaker", sort: 0, published: false }),
    () => crud("sessions", ses, [["day", "Day", "date"], ["start_time", "Start", "time"], ["end_time", "End", "time"], ["title", "Title", "text"], ["session_type", "Type", ["general", "registration", "ceremony", "keynote", "oral", "poster", "break"]], ["room", "Room", "text"], ["presenter", "Presenter(s)", "text"], ["notes", "Notes", "text"], ["sort", "Order", "number"], ["published", "Published", "check"]], { day: PUB.settings.day2, title: "New session", session_type: "general", sort: 0, published: false }),
    () => crud("milestones", ms, [["label", "Milestone", "text"], ["date_text", "Date as displayed", "text"], ["sort", "Order", "number"], ["emphasis", "Highlight", "check"], ["published", "Published", "check"]], { label: "New milestone", date_text: "TBA", sort: 99, published: false }),
    () => crud("tracks", tr, [["id", "Number", "number"], ["name", "Name", "text"], ["summary", "Summary", "textarea"], ["topics", "Topic examples (sentences)", "textarea"], ["sort", "Order", "number"], ["active", "Active", "check"]], null),
    () => filesForm(st),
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
    <label class="check"><input type="checkbox" id="st-mfa" ${st.require_admin_mfa ? "checked" : ""}> Require two-step verification for administrators</label>
    <p style="margin-top:20px"><button class="btn btn-primary">Save settings</button></p></form>`;
  $("#sf").addEventListener("submit", guard(async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(txt.map(([k]) => [k, $("#st-" + k).value.trim() || null]));
    ET_FIELDS.forEach(([k]) => (v[k] = etToISO($("#st-" + k).value)));
    Object.assign(v, { day1: $("#st-day1").value, day2: $("#st-day2").value, review_due: $("#st-review_due").value || null, late_review_due: $("#st-late_review_due").value || null,
      late_enabled: $("#st-late_enabled").checked, word_limit: +$("#st-word_limit").value, max_submissions_per_author: $("#st-max").value ? +$("#st-max").value : null,
      eligible_email_domains: $("#st-dom").value.split(",").map((x) => x.trim()).filter(Boolean), blind_review: $("#st-blind").checked, require_admin_mfa: $("#st-mfa").checked,
      updated_at: new Date().toISOString() });
    if (!v.eligible_email_domains.length) v.eligible_email_domains = null;
    const { error } = await C.from("event_settings").update(v).eq("id", 1);
    if (error) throw error; toast("Settings saved");
  }));
}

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
    <p class="muted">Upload the approved original PDF. The site serves the uploaded file unchanged from public storage and links it from the Call for Abstracts.</p>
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

// ───────────── Team & pools (admin) ─────────────
const ROLE_LABEL = { admin: "Administrator", chief_editor: "Chief Editor", reviewer: "Reviewer", track_chair: "Track chair", comms_editor: "Communications editor" };
async function team(pane) {
  const d = await rpc("admin_staff");
  pane.innerHTML = `<div id="team"><h1 style="font-size:1.9rem">Team & reviewer pools</h1>
    <form class="panel" id="inv"><h3>Add a team member</h3>
      <p class="muted" style="font-size:.9rem">Staff access is invite-only. Add the person's email and role; they then sign in at the organizer sign-in page with that address.</p>
      <div class="toolbar"><input type="email" id="inv-email" placeholder="name@umd.edu" required aria-label="Email" style="min-width:240px">
        <select id="inv-role" aria-label="Role">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
        <select id="inv-track" aria-label="Track scope (track chairs)"><option value="">No track scope</option>${PUB.tracks.map((t) => `<option value="${t.id}">Track ${t.id}</option>`).join("")}</select>
        <button class="btn btn-primary btn-sm">Add</button></div></form>
    <div class="table-wrap"><table class="data"><thead><tr><th>Person</th><th>Roles</th><th>Reviewer pools (tracks)</th><th>Open</th></tr></thead><tbody>
    ${d.users.map((u) => `<tr data-id="${u.id}" data-email="${esc(u.email)}"><td><strong>${esc(u.name || "")}</strong><br><span class="muted">${esc(u.email)}</span></td>
      <td>${(u.roles || []).filter((r) => r.active).map((r) => `<span class="chip">${ROLE_LABEL[r.role]}${r.track_id ? " T" + r.track_id : ""} <button class="btn-link" data-rm="${r.role}" aria-label="Remove ${ROLE_LABEL[r.role]} role" style="font-size:.8rem">✕</button></span>`).join(" ")}</td>
      <td>${u.roles?.some((r) => r.role === "reviewer" && r.active) ? PUB.tracks.map((t) => `<label class="check" style="display:inline-flex;margin-right:10px"><input type="checkbox" data-pool="${t.id}" ${u.pools?.includes(t.id) ? "checked" : ""}> T${t.id}</label>`).join("") : `<span class="muted">—</span>`}</td>
      <td class="mono">${u.open}</td></tr>`).join("")}</tbody></table></div>
    ${d.invites.length ? `<h3 style="margin-top:24px">Pending invitations</h3><ul>${d.invites.map((i) => `<li>${esc(i.email)} — ${ROLE_LABEL[i.role]}${i.track_id ? " (Track " + i.track_id + ")" : ""}</li>`).join("")}</ul>` : ""}
    <p class="muted" style="font-size:.88rem;margin-top:16px">New abstracts route automatically to the active reviewer in the track pool with the fewest open assignments (ties: longest since last assignment). Reviewers never receive their own submissions or abstracts where they declared a conflict.</p></div>`;
  const root = $("#team");
  $("#inv").addEventListener("submit", guard(async (e) => {
    e.preventDefault();
    const r = await rpc("admin_set_role", { p_email: $("#inv-email").value, p_role: $("#inv-role").value, p_track: $("#inv-track").value ? +$("#inv-track").value : null, p_active: true });
    toast(r.pending ? "Invitation recorded; role applies when they first sign in" : "Role granted"); go("team");
  }));
  root.addEventListener("click", guard(async (e) => {
    const b = e.target.closest("[data-rm]"); if (!b) return;
    const tr = b.closest("tr"); if (!confirm(`Remove the ${ROLE_LABEL[b.dataset.rm]} role from ${tr.dataset.email}?`)) return;
    await rpc("admin_set_role", { p_email: tr.dataset.email, p_role: b.dataset.rm, p_track: null, p_active: false }); toast("Role removed"); go("team");
  }));
  root.addEventListener("change", guard(async (e) => {
    if (!e.target.dataset.pool) return;
    const tr = e.target.closest("tr");
    await rpc("admin_set_pool", { p_user: tr.dataset.id, p_tracks: $$("[data-pool]", tr).filter((x) => x.checked).map((x) => +x.dataset.pool) });
    toast("Pool updated");
  }));
}
