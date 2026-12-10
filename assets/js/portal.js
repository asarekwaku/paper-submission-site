// Author portal: dashboard, submission form and submission detail.
import { header, footer, db, loadPublic, esc, paras, fmtET, fmtCutoff, wordCount, normalizeSpaces, windowState,
  url, toast, trackName, authorsHtml, presentersOf } from "./site.js";
import { requireSession, signOut } from "./auth.js";
import { downloadAbstract } from "./pdf.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = () => $("#main");
const qs = new URLSearchParams(location.search);
const STATUS = { undergraduate: "Undergraduate", masters: "Master's", doctoral: "Doctoral" };
const OUTCOME = {
  accepted: "Accepted", accepted_oral: "Accepted — Oral presentation", accepted_poster: "Accepted — Poster presentation",
  waitlisted: "Waitlisted", declined: "Not accepted",
};

async function rpc(name, args) {
  const c = await db();
  const { data, error } = await c.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function portal(view) {
  header("portal");
  const pub = await loadPublic();
  footer(pub.settings);
  const s = await requireSession(main(), { submit: view === "edit" && !qs.get("id") });
  if (!s) return;
  if (location.hash.includes("access_token")) history.replaceState(null, "", location.pathname + location.search);
  // One login for everyone: staff who logged in from the header go to their workspace.
  if (view === "dashboard" && sessionStorage.getItem("mastc-as") !== "student" && (qs.get("login") === "1" || sessionStorage.getItem("mastc-login") === "1")) {
    sessionStorage.removeItem("mastc-login");
    let data = null;
    try { ({ data } = await (await db()).rpc("my_roles")); } catch { /* not staff */ }
    if (data?.roles?.length) return location.replace(url("staff/index.html"));
    history.replaceState(null, "", location.pathname);
  }
  const fn = { dashboard, edit, detail }[view];
  try { await fn(pub, s); } catch (e) {
    main().innerHTML = `<div class="wrap" style="padding:48px 24px"><div class="alert alert-error">${esc(e.message)}</div>
      <a class="btn btn-ghost" href="${url("portal/index.html")}">Back to My submissions</a></div>`;
  }
}

const bar = (s, title, sub = "") => `
  <div class="page-hero"><div class="wrap" style="display:flex;justify-content:space-between;align-items:end;gap:20px;flex-wrap:wrap">
    <div><span class="eyebrow">Author Portal</span><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div>
    <div class="who-box">Signed in as <strong>${esc(s.user.email)}</strong><br>
      <button class="btn-link" id="signout">Sign out</button></div>
  </div></div>`;
const wireSignout = () => $("#signout")?.addEventListener("click", signOut);

// ───────────────────── Dashboard ─────────────────────
async function dashboard({ settings }, s) {
  const list = await rpc("my_submissions");
  const w = windowState(settings);
  main().innerHTML = bar(s, "My submissions", "Track each abstract from draft to decision.") + `
  <section class="block tight"><div class="wrap">
    <div class="toolbar" style="justify-content:space-between">
      <p class="muted" style="margin:0">${w.open ? `Submissions are open until <strong>${esc(fmtCutoff(w.closes))}</strong>.` : w.kind === "before" ? `Submissions open ${esc(fmtET(settings.call_opens))}.` : "The submission window is closed."}</p>
      ${w.open ? `<a class="btn btn-primary" href="${url("portal/edit.html")}">New submission</a>` : ""}
    </div>
    ${list.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>Reference</th><th>Title</th><th>Version</th><th>Last update</th><th>Status</th><th>Next step</th></tr></thead>
      <tbody>${list.map((r) => `<tr>
        <td class="mono">${r.ref ? esc(r.ref) : `<span class="muted">—</span>`}</td>
        <td><a href="${url(`portal/view.html?id=${r.id}`)}">${esc(r.title)}</a>${r.unsubmitted_changes ? `<br><small class="muted">Unsubmitted edits saved</small>` : ""}</td>
        <td>${r.version || "—"}</td>
        <td>${esc(fmtET(r.updated_at))}</td>
        <td><span class="status" data-s="${esc(r.status)}">${esc(r.status)}</span></td>
        <td>${nextStep(r, settings)}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="card empty"><h2 style="font-size:1.4rem">No submissions yet</h2>
        <p>${w.open ? "Start your first abstract. You can save a draft and come back any time before the deadline." : "When the call is open you can start an abstract here."}</p>
        ${w.open ? `<a class="btn btn-primary" href="${url("portal/edit.html")}">New submission</a>` : ""}</div>`}
  </div></section>`;
  wireSignout();
}

function nextStep(r, settings) {
  const v = `portal/view.html?id=${r.id}`;
  switch (r.status) {
    case "Draft": return r.editable ? `<a href="${url(`portal/edit.html?id=${r.id}`)}">Finish and submit</a> by ${esc(fmtCutoff(r.deadline, { time: false }))}` : "Window closed";
    case "Submitted": return r.unsubmitted_changes ? `<a href="${url(`portal/edit.html?id=${r.id}`)}">Resubmit your edits</a>` : `Edits allowed until ${esc(fmtCutoff(r.deadline, { time: false }))}`;
    case "Under Review": return `Decision expected ${esc(fmtET(settings.decisions_release_at, { time: false }))}`;
    case "Clarification Requested": return `<a href="${url(v)}"><strong>Respond to the committee</strong></a>`;
    case "Decision Available": return `<a href="${url(v)}"><strong>View decision</strong></a>`;
    default: return "—";
  }
}

// ───────────────────── Edit / new ─────────────────────
const FIELDS = ["title", "student_status", "track_id", "secondary_topic", "abstract"];
// "First Surname" for an author or presenter (older entries only have `name`).

async function edit({ settings, tracks }, s) {
  let id = qs.get("id");
  let rec = id ? await rpc("my_submission", { p_id: id }) : null;
  const w = windowState(settings);
  if (rec && !rec.editable) { location.replace(url(`portal/view.html?id=${id}`)); return; }
  if (!rec && !w.open) {
    main().innerHTML = bar(s, "New submission") + `<div class="wrap" style="padding:40px 24px"><div class="alert alert-info">The submission window is not open. ${w.kind === "before" ? `It opens ${esc(fmtET(settings.call_opens))}.` : ""}</div><a class="btn btn-ghost" href="${url("portal/index.html")}">My submissions</a></div>`;
    return wireSignout();
  }
  const d = rec?.draft || { authors: [{ email: s.user.email, presenter: true }], corresponding: 0 };
  const lim = settings.word_limit || 300;
  const clientToken = sessionStorage.getItem("matc-token") || crypto.randomUUID();
  sessionStorage.setItem("matc-token", clientToken);

  main().innerHTML = bar(s, rec?.ref ? `Edit ${esc(rec.ref)}` : "New submission",
    rec?.version ? `Version ${rec.version} is on file. Changes you submit become version ${rec.version + 1}.` : `One entry per abstract. Your draft saves automatically.`) + `
  <form id="form" novalidate>
  <div class="wrap narrow" style="padding-top:32px">
    <div id="summary" tabindex="-1"></div>

    <section class="form-section"><h2><span class="step">1</span>Submission details</h2>
      <div class="field"><label for="title">Title <span class="req">*</span></label>
        <input id="title" name="title" type="text" maxlength="400" required aria-describedby="title-err"><span class="error-text" id="title-err"></span></div>
    </section>

    <section class="form-section"><h2><span class="step">2</span>Authors and presenters</h2>
      <div class="field"><span class="hint" id="authors-hint">Up to three authors, in publication order. Up to two people can present. Choose one corresponding author: every notification about this abstract goes to that email.</span>
        <div id="authors" aria-describedby="authors-hint authors-err"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="add-author">+ Add author</button>
        <span class="error-text" id="authors-err"></span><span class="error-text" id="corresponding-err"></span><span class="error-text" id="presenters-err"></span></div>
      <div class="field"><label class="check"><input type="checkbox" id="has-cop"> Add a co-presenter who is not an author</label></div>
      <div class="author-row" id="cop" hidden>
        <div class="row-3">
          <div class="field" style="margin:0"><label for="cop-first">Co-presenter first name <span class="req">*</span></label><input id="cop-first" type="text" data-c="first_name"></div>
          <div class="field" style="margin:0"><label for="cop-surname">Surname <span class="req">*</span></label><input id="cop-surname" type="text" data-c="surname"></div>
          <div class="field" style="margin:0"><label for="cop-email">Email <span class="req">*</span></label><input id="cop-email" type="email" data-c="email"></div>
        </div><span class="error-text" id="copresenter-err"></span></div>
      <div class="field"><label for="student_status">Presenter student status <span class="req">*</span></label>
        <select id="student_status" required aria-describedby="student_status-err" style="max-width:320px"><option value="">Select…</option>
          ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
        <span class="error-text" id="student_status-err"></span></div>
    </section>

    <section class="form-section"><h2><span class="step">3</span>Track and topic</h2>
      <div class="field"><label for="track_id">Primary track <span class="req">*</span></label>
        <span class="hint">Your abstract is routed to reviewers in this track. Choose the closest fit.</span>
        <select id="track_id" required aria-describedby="track_id-err"><option value="">Select a track…</option>
          ${tracks.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
        <span class="error-text" id="track_id-err"></span></div>
      <div class="field"><label for="secondary_topic">Secondary topic <span class="muted" style="font-weight:400">(optional)</span></label>
        <input id="secondary_topic" type="text" maxlength="200" placeholder="e.g. Digital twins, work-zone safety, EV charging"></div>
    </section>

    <section class="form-section"><h2><span class="step">4</span>Abstract</h2>
      <div class="field"><label for="abstract">Abstract text <span class="req">*</span></label>
        <span class="hint" id="abs-hint">Up to ${lim} words, excluding title and authors. State the objective, methods, principal or clearly labelled preliminary findings, and the transportation significance.</span>
        <textarea id="abstract" class="abstract" required aria-describedby="abs-hint wc abstract-err"></textarea>
        <div class="wordcount" id="wc" aria-live="polite"><span></span><span></span></div><div class="wordbar"><span></span></div>
        <span class="error-text" id="abstract-err"></span></div>
      <div class="field"><label class="check"><input type="checkbox" id="ongoing"> This research is ongoing; results are preliminary.</label></div>
      <div class="field"><label for="attachment">Supporting PDF <span class="muted" style="font-weight:400">(optional, max 10 MB)</span></label>
        <span class="hint">You may attach a PDF copy, for example with a figure. The text entered above is the official version that reviewers score.</span>
        <input id="attachment" type="file" accept="application/pdf">
        <div id="attachment-info" class="muted" style="font-size:.9rem;margin-top:6px"></div></div>
    </section>

    <section class="form-section"><h2><span class="step">5</span>Confirm</h2>
      <div class="field"><label class="check"><input type="checkbox" id="confirm_student" aria-describedby="confirm_student-err"> I confirm that the presenters are students and will deliver the presentation.</label>
        <span class="error-text" id="confirm_student-err"></span></div>
      <div class="field"><label class="check"><input type="checkbox" id="confirm_coauthors" aria-describedby="confirm_coauthors-err"> I confirm that all coauthors have approved this submission.</label>
        <span class="error-text" id="confirm_coauthors-err"></span></div>
    </section>
  </div>
  <div class="sticky-actions"><div class="wrap narrow"><div class="sticky-inner">
    <span class="save-state" id="save-state" aria-live="polite">${rec?.draft_updated_at ? "Draft saved " + esc(fmtET(rec.draft_updated_at)) : "Not saved yet"}</span>
    <span style="display:flex;gap:10px;flex-wrap:wrap">
      <button type="button" class="btn btn-ghost" id="save">Save draft</button>
      <button type="submit" class="btn btn-primary">Preview final submission</button>
    </span>
  </div></div></div>
  </form>
  <dialog id="preview" aria-labelledby="pv-title"><div class="dlg-body" id="pv-body"></div>
    <div class="dlg-foot"><button class="btn btn-ghost" id="pv-back">Keep editing</button><button class="btn btn-primary" id="pv-submit">Submit final abstract</button></div></dialog>`;
  wireSignout();

  const form = $("#form");
  // Populate
  FIELDS.forEach((f) => { const el = $("#" + f); if (el && d[f] != null) el.value = d[f]; });
  $("#ongoing").checked = !!d.ongoing;
  $("#confirm_student").checked = !!d.confirm_student;
  $("#confirm_coauthors").checked = !!d.confirm_coauthors;
  let attachment = d.attachment_path ? { path: d.attachment_path, name: d.attachment_name } : null;
  const showAttachment = () => ($("#attachment-info").innerHTML = attachment ? `Attached: <strong>${esc(attachment.name)}</strong> <button type="button" class="btn-link" id="rm-att">Remove</button>` : "");
  showAttachment();
  $("#attachment-info").addEventListener("click", (e) => { if (e.target.id === "rm-att") { attachment = null; showAttachment(); dirty(); } });

  const authorsEl = $("#authors");
  const MAX_AUTHORS = 3, MAX_PRESENTERS = 2;
  let corresponding = Number.isInteger(d.corresponding) ? d.corresponding : 0;
  const authorRow = (a = {}, i) => `<div class="author-row" data-i="${i}">
    <div class="row-3">
      <div class="field" style="margin:0"><label>Author ${i + 1} first name <span class="req">*</span></label><input type="text" data-k="first_name" value="${esc(a.first_name || (!a.surname && a.name) || "")}"></div>
      <div class="field" style="margin:0"><label>Surname <span class="req">*</span></label><input type="text" data-k="surname" value="${esc(a.surname || "")}"></div>
      <div class="field" style="margin:0"><label>Email${i === corresponding ? ` <span class="req">*</span>` : ""}</label><input type="email" data-k="email" value="${esc(a.email || "")}"></div>
      <div class="row-actions">
        <button type="button" class="btn btn-ghost btn-icon" data-act="up" aria-label="Move author ${i + 1} up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn btn-ghost btn-icon" data-act="rm" aria-label="Remove author ${i + 1}">✕</button></div>
    </div>
    <div class="toolbar" style="margin:10px 0 0;gap:18px">
      <label>Role <select data-k="role" aria-label="Author ${i + 1} role">
        <option value="author" ${a.presenter ? "" : "selected"}>Author</option>
        <option value="presenter" ${a.presenter ? "selected" : ""}>Author &amp; presenter</option></select></label>
      <label class="check"><input type="radio" name="corresponding" value="${i}" ${i === corresponding ? "checked" : ""}> Corresponding author</label></div></div>`;
  let authors = (d.authors?.length ? d.authors : [{}]).slice(0, MAX_AUTHORS);
  const readAuthors = () => [...authorsEl.querySelectorAll(".author-row")].map((r) => ({
    first_name: r.querySelector('[data-k="first_name"]').value.trim(), surname: r.querySelector('[data-k="surname"]').value.trim(),
    email: r.querySelector('[data-k="email"]').value.trim(), presenter: r.querySelector('[data-k="role"]').value === "presenter" }));
  const drawAuthors = () => {
    authorsEl.innerHTML = authors.map(authorRow).join("");
    $("#add-author").style.display = authors.length >= MAX_AUTHORS ? "none" : "";
  };
  drawAuthors();
  $("#add-author").addEventListener("click", () => { authors = readAuthors(); if (authors.length >= MAX_AUTHORS) return; authors.push({}); drawAuthors(); authorsEl.lastElementChild.querySelector("input").focus(); dirty(); });
  authorsEl.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    authors = readAuthors(); const i = +b.closest(".author-row").dataset.i;
    if (b.dataset.act === "rm") {
      authors.splice(i, 1); if (!authors.length) authors = [{}];
      if (corresponding === i) corresponding = 0; else if (corresponding > i) corresponding--;
    }
    if (b.dataset.act === "up" && i > 0) {
      [authors[i - 1], authors[i]] = [authors[i], authors[i - 1]];
      if (corresponding === i) corresponding = i - 1; else if (corresponding === i - 1) corresponding = i;
    }
    drawAuthors(); dirty();
  });
  authorsEl.addEventListener("change", (e) => {
    if (e.target.name === "corresponding") { authors = readAuthors(); corresponding = +e.target.value; drawAuthors(); dirty(); }
  });
  // Optional co-presenter who is not an author.
  const cop = d.copresenter || null;
  $("#has-cop").checked = !!cop; $("#cop").hidden = !cop;
  if (cop) { $("#cop-first").value = cop.first_name || ""; $("#cop-surname").value = cop.surname || ""; $("#cop-email").value = cop.email || ""; }
  $("#has-cop").addEventListener("change", (e) => { $("#cop").hidden = !e.target.checked; if (e.target.checked) $("#cop-first").focus(); });
  const readCop = () => $("#has-cop").checked ? Object.fromEntries([...$$("#cop [data-c]")].map((x) => [x.dataset.c, x.value.trim()])) : null;

  // Word count
  const abs = $("#abstract");
  const updateWc = () => {
    const n = wordCount(abs.value);
    const wc = $("#wc");
    wc.classList.toggle("over", n > lim);
    wc.children[0].textContent = `${n} / ${lim} words`;
    wc.children[1].textContent = n > lim ? `${n - lim} over the limit` : `${lim - n} remaining`;
    $(".wordbar span").style.width = Math.min(100, (n / lim) * 100) + "%";
  };
  abs.addEventListener("input", updateWc); updateWc();

  const collect = () => ({
    ...Object.fromEntries(FIELDS.map((f) => [f, f === "abstract" ? normalizeSpaces($("#" + f).value) : $("#" + f).value.trim()])),
    authors: readAuthors().filter((a) => a.first_name || a.surname || a.email),
    corresponding, copresenter: readCop(),
    ongoing: $("#ongoing").checked, confirm_student: $("#confirm_student").checked, confirm_coauthors: $("#confirm_coauthors").checked,
    attachment_path: attachment?.path || null, attachment_name: attachment?.name || null,
  });

  let timer, saving = Promise.resolve();
  const state = $("#save-state");
  async function save(quiet = true) {
    clearTimeout(timer);
    saving = saving.then(async () => {
      state.textContent = "Saving…";
      try {
        const r = await rpc("save_draft", { p_id: id, p_data: collect(), p_client_token: id ? null : clientToken });
        if (!id) { id = r.id; history.replaceState(null, "", `?id=${id}`); sessionStorage.removeItem("matc-token"); }
        state.textContent = "Draft saved " + fmtET(r.saved_at);
        if (!quiet) toast("Draft saved");
      } catch (e) { state.textContent = "Not saved: " + e.message; if (!quiet) toast(e.message, true); throw e; }
    });
    return saving;
  }
  const dirty = () => { state.textContent = "Unsaved changes"; clearTimeout(timer); timer = setTimeout(() => save().catch(() => {}), 2000); };
  form.addEventListener("input", (e) => { if (e.target.id !== "attachment") dirty(); });
  form.addEventListener("change", (e) => { if (e.target.type === "checkbox" || e.target.tagName === "SELECT") dirty(); });
  $("#save").addEventListener("click", () => save(false).catch(() => {}));

  // Attachment upload (private storage, under the author's own folder)
  $("#attachment").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.type !== "application/pdf" || file.size > 10 * 1024 * 1024) { toast("Choose a PDF up to 10 MB.", true); e.target.value = ""; return; }
    const c = await db();
    const path = `${s.user.id}/${crypto.randomUUID()}.pdf`;
    $("#attachment-info").textContent = "Uploading…";
    const { error } = await c.storage.from("abstract-files").upload(path, file, { contentType: "application/pdf", upsert: false });
    e.target.value = "";
    if (error) { toast("Upload failed: " + error.message, true); showAttachment(); return; }
    attachment = { path, name: file.name.slice(0, 200) }; showAttachment(); save(false).catch(() => {});
  });

  // Client-side checks mirror the server; the server has the final word.
  function clientErrors(v) {
    const e = {};
    if (!v.title) e.title = "Enter a title.";
    const okEmail = (x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x || "");
    if (!v.authors.length) e.authors = "Add at least one author.";
    v.authors.forEach((a, i) => {
      if (!a.first_name || !a.surname) e.authors = `Author ${i + 1} needs a first name and a surname.`;
      else if (a.email && !okEmail(a.email)) e.authors = `Author ${i + 1} has an invalid email.`;
    });
    if (v.copresenter && (!v.copresenter.first_name || !v.copresenter.surname || !okEmail(v.copresenter.email))) e.copresenter = "The co-presenter needs a first name, a surname and a valid email.";
    const nPres = v.authors.filter((a) => a.presenter).length + (v.copresenter ? 1 : 0);
    if (!nPres) e.presenters = "Set at least one author's role to Author & presenter.";
    else if (nPres > 2) e.presenters = "There can be at most two presenters.";
    if (!(v.corresponding < v.authors.length)) e.corresponding = "Choose the corresponding author.";
    else if (!okEmail(v.authors[v.corresponding]?.email)) e.corresponding = "The corresponding author needs a valid email. All notifications go to it.";
    if (!v.student_status) e.student_status = "Select the presenter's student status.";
    if (!v.track_id) e.track_id = "Choose a primary track.";
    const n = wordCount(v.abstract);
    if (!n) e.abstract = "Enter the abstract text."; else if (n > lim) e.abstract = `The abstract has ${n} words; the limit is ${lim}.`;
    if (!v.confirm_student) e.confirm_student = "Confirm that the presenters are students.";
    if (!v.confirm_coauthors) e.confirm_coauthors = "Confirm that all coauthors approved this submission.";
    return e;
  }
  const LABELS = { title: "Title", authors: "Authors", corresponding: "Corresponding author", presenters: "Presenters", copresenter: "Co-presenter", student_status: "Presenter student status", track_id: "Primary track", abstract: "Abstract", confirm_student: "Presenter confirmation", confirm_coauthors: "Coauthor confirmation", form: "Submission" };
  function showErrors(errs) {
    document.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
    document.querySelectorAll(".error-text").forEach((x) => (x.textContent = ""));
    const keys = Object.keys(errs);
    const sum = $("#summary");
    if (!keys.length) { sum.innerHTML = ""; return; }
    keys.forEach((k) => {
      const el = $("#" + k), et = $(`#${k}-err`);
      if (el) el.setAttribute("aria-invalid", "true");
      if (et) et.textContent = errs[k];
    });
    sum.innerHTML = `<div class="alert alert-error" role="alert"><strong>Please fix ${keys.length} ${keys.length === 1 ? "item" : "items"} before submitting:</strong>
      <ul>${keys.map((k) => `<li>${$("#" + k) ? `<a href="#${k}">${LABELS[k] || k}</a>` : LABELS[k] || k}: ${esc(errs[k])}</li>`).join("")}</ul></div>`;
    sum.focus();
  }

  const dlg = $("#preview");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = collect();
    const errs = clientErrors(v);
    showErrors(errs);
    if (Object.keys(errs).length) return;
    try { await save(); } catch { return; }
    $("#pv-body").innerHTML = `<p class="eyebrow">Check your abstract before submitting</p>
      <div class="preview"><h2 id="pv-title">${esc(v.title)}</h2>
        <div class="authors">${authorsHtml(v)}</div>
        <p class="muted" style="margin:8px 0 0;font-size:.92rem">Presenting: <strong>${esc(presentersOf(v))}</strong> (${STATUS[v.student_status]})<br>
        Track: <strong>${esc(trackName(tracks, v.track_id))}</strong>${v.secondary_topic ? ` · Secondary topic: ${esc(v.secondary_topic)}` : ""}${v.ongoing ? " · Ongoing research" : ""}</p>
        <div class="abstract-text">${esc(v.abstract)}</div>
        <p class="mono muted" style="margin-top:14px">${wordCount(v.abstract)} words${attachment ? ` · Attachment: ${esc(attachment.name)}` : ""}</p></div>
      <p class="muted" style="margin:16px 0 0;font-size:.9rem">After submitting you can still edit until ${esc(fmtCutoff(rec?.deadline || w.closes || settings.deadline))}. Each resubmission creates a new version.</p>`;
    dlg.showModal();
  });
  $("#pv-back").addEventListener("click", () => dlg.close());
  $("#pv-submit").addEventListener("click", async (e) => {
    e.target.disabled = true;
    try {
      const r = await rpc("submit_submission", { p_id: id });
      if (!r.ok) { dlg.close(); showErrors(r.errors); return; }
      location.href = url(`portal/view.html?id=${id}&submitted=1`);
    } catch (err) { toast(err.message, true); } finally { e.target.disabled = false; }
  });
  window.addEventListener("beforeunload", (e) => { if (state.textContent === "Unsaved changes") { e.preventDefault(); e.returnValue = ""; } });
}

// ───────────────────── Detail / receipt ─────────────────────
const fmtDayLong = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const hm = (t) => { const [h, m] = String(t).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
async function detail({ settings, tracks }, s) {
  const id = qs.get("id");
  const r = await rpc("my_submission", { p_id: id });
  const v = r.versions[0];
  const content = v?.content || r.draft;
  const clar = r.clarifications.find((c) => !c.responded_at);
  const dec = r.decision;
  const justSubmitted = qs.get("submitted") === "1";
  const accepted = dec && ["accepted", "accepted_oral", "accepted_poster"].includes(dec.outcome);
  const canRespond = accepted && !dec.response && (!dec.confirm_deadline || Date.now() < new Date(dec.confirm_deadline));

  main().innerHTML = bar(s, esc(content.title || "Untitled draft"), r.ref ? `Reference <span class="mono">${esc(r.ref)}</span>` : "Draft — not yet submitted") + `
  <section class="block tight"><div class="wrap">
    <p><a href="${url("portal/index.html")}">← My submissions</a></p>
    ${justSubmitted ? `<div class="alert alert-ok" role="status"><strong>Your abstract has been submitted.</strong> A confirmation email is on its way. Keep your reference number for your records.</div>` : ""}
    <div class="split">
      <div>
        ${dec ? `<div class="panel" style="border:2px solid var(--ink)">
          <p class="eyebrow">Decision sent ${esc(fmtET(dec.sent_at))}</p>
          <h2 style="font-size:1.6rem">${esc(OUTCOME[dec.outcome] || dec.outcome)}</h2>
          ${dec.headline ? `<p><strong>${esc(dec.headline)}</strong></p>` : ""}
          ${dec.message ? `<p style="margin-bottom:.3em"><strong>Reviewer feedback</strong></p>${paras(dec.message)}` : ""}
          ${dec.schedule ? `<div class="callout"><strong>Your presentation.</strong><br>${esc(fmtDayLong(dec.schedule.day))}${dec.schedule.start ? `, ${esc(hm(dec.schedule.start))}${dec.schedule.end ? `–${esc(hm(dec.schedule.end))}` : ""} ET` : ""}
            <br>Room: ${esc(dec.schedule.room || "to be announced")} · ${esc(settings.venue)}, ${esc(settings.venue_detail)}</div>` : ""}
          ${accepted ? `<div class="callout"><strong>Next steps.</strong> ${dec.response ? `You ${dec.response === "confirmed" ? "confirmed" : "declined"} this presentation on ${esc(fmtET(dec.responded_at))}.`
              : `Please confirm or decline by <strong>${esc(fmtCutoff(dec.confirm_deadline))}</strong>.`}
            ${dec.schedule ? "" : dec.format_sent_at ? `<br>The date, time and room of your ${dec.outcome === "accepted_oral" ? "oral presentation" : "poster"} will be sent to you in a separate notice.`
              : `<br>We will tell you separately whether you will present a poster or give an oral presentation, followed by the date, time and room.`}
            ${settings.registration_url ? `<br>Register for the conference: <a href="${esc(settings.registration_url)}" target="_blank" rel="noopener">registration page</a>.` : "<br>The registration link will be shared when registration opens."}
            <br>Presenter materials: see <a href="${url("presenters.html")}">Presenter Information</a>.</div>` : ""}
          ${canRespond ? `<div class="toolbar"><button class="btn btn-primary" id="confirm">Confirm I will present</button><button class="btn btn-ghost" id="decline">Decline</button></div>` : ""}
        </div>` : ""}

        ${clar ? `<div class="panel" style="border:2px solid #f0a070">
          <p class="eyebrow">The committee asked a question. Respond by ${esc(fmtET(clar.due_at))}</p>
          ${paras(clar.message)}
          ${clar.allow_revision && r.editable ? `<p><a class="btn btn-ghost btn-sm" href="${url(`portal/edit.html?id=${r.id}`)}">Revise the abstract</a> <span class="muted">Submitting a revision answers this request.</span></p>` : ""}
          <form id="clar-form"><div class="field"><label for="clar-resp">Your response</label><textarea id="clar-resp" required></textarea></div>
          <button class="btn btn-primary">Send response</button></form>
        </div>` : ""}

        <div class="preview">
          <h2>${esc(content.title || "Untitled")}</h2>
          <div class="authors">${authorsHtml(content)}</div>
          <p class="muted" style="margin:8px 0 0;font-size:.92rem">Presenting: <strong>${esc(presentersOf(content) || "—")}</strong>${content.student_status ? ` (${STATUS[content.student_status]})` : ""}<br>
          Track: <strong>${esc(trackName(tracks, content.track_id))}</strong>${content.secondary_topic ? ` · ${esc(content.secondary_topic)}` : ""}${content.ongoing ? " · Ongoing research" : ""}</p>
          <div class="abstract-text">${esc(content.abstract || "")}</div>
          <p class="mono muted" style="margin-top:14px">${wordCount(content.abstract)} words${v ? ` · version ${v.version}` : " · draft"}</p>
        </div>
      </div>

      <aside>
        ${r.ref ? `<div class="receipt" style="margin-bottom:16px"><dl>
          <dt>Reference</dt><dd class="mono">${esc(r.ref)}</dd>
          <dt>Status</dt><dd><span class="status" data-s="${esc(r.status)}">${esc(r.status)}</span></dd>
          <dt>Version</dt><dd>${r.version}</dd>
          <dt>First submitted</dt><dd>${esc(fmtET(r.submitted_at))}</dd>
          <dt>Last version</dt><dd>${esc(fmtET(v.created_at))}</dd>
          <dt>Next</dt><dd style="font-weight:400">${nextText(r, settings)}</dd>
        </dl></div>` : `<div class="alert alert-info"><strong>Draft.</strong> This abstract has not been submitted. ${r.editable ? "Finish it and submit before the deadline." : "The submission window is closed."}</div>`}
        <div class="panel">
          <h3>Actions</h3>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${r.editable ? `<a class="btn btn-dark" href="${url(`portal/edit.html?id=${r.id}`)}">${r.status === "Draft" ? "Continue editing" : "Edit and resubmit"}</a>` : ""}
            ${v ? `<button class="btn btn-ghost" id="pdf">Download PDF (v${v.version})</button>` : ""}
            ${content.attachment_path ? `<button class="btn btn-ghost" id="att">Open attached PDF</button>` : ""}
            ${r.withdrawable && r.status !== "Draft" ? `<button class="btn-link" id="withdraw" style="margin-top:6px">Withdraw this submission</button>` : ""}
          </div>
        </div>
        ${r.versions.length > 1 ? `<div class="panel"><h3>Version history</h3><ol style="padding-left:20px;margin:0">${r.versions.map((x) => `<li value="${x.version}">${esc(fmtET(x.created_at))} · ${x.word_count} words</li>`).join("")}</ol></div>` : ""}
      </aside>
    </div>
  </div></section>`;
  wireSignout();

  $("#pdf")?.addEventListener("click", () => downloadAbstract({ ...v.content, ref: r.ref, version: v.version, word_count: v.word_count }, { trackName: trackName(tracks, v.content.track_id), conference: settings.name }));
  $("#att")?.addEventListener("click", async () => {
    const c = await db();
    const { data, error } = await c.storage.from("abstract-files").createSignedUrl(content.attachment_path, 120);
    if (error) return toast(error.message, true);
    window.open(data.signedUrl, "_blank", "noopener");
  });
  $("#withdraw")?.addEventListener("click", async () => {
    if (!confirm("Withdraw this abstract? It will no longer be reviewed. This cannot be undone.")) return;
    try { await rpc("withdraw_submission", { p_id: r.id }); location.reload(); } catch (e) { toast(e.message, true); }
  });
  const respond = async (accept) => {
    if (!confirm(accept ? "Confirm that you will present?" : "Decline this presentation slot? This cannot be undone.")) return;
    try { await rpc("respond_to_decision", { p_decision: dec.id, p_accept: accept }); location.reload(); } catch (e) { toast(e.message, true); }
  };
  $("#confirm")?.addEventListener("click", () => respond(true));
  $("#decline")?.addEventListener("click", () => respond(false));
  $("#clar-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await rpc("respond_clarification", { p_id: clar.id, p_response: $("#clar-resp").value }); toast("Response sent"); setTimeout(() => location.reload(), 600); }
    catch (err) { toast(err.message, true); }
  });
}

function nextText(r, settings) {
  switch (r.status) {
    case "Submitted": return `You can edit until ${esc(fmtCutoff(r.deadline))}.`;
    case "Under Review": return `Decisions are expected ${esc(fmtET(settings.decisions_release_at, { time: false }))}.`;
    case "Clarification Requested": return "Respond to the committee's question.";
    case "Decision Available": return r.decision?.response ? "No action needed." : "Read the decision and respond if accepted.";
    case "Withdrawn": return "No further action.";
    default: return "—";
  }
}
