// Renderers for the public pages.
import { header, footer, loadPublic, esc, paras, fmtET, fmtCutoff, fmtDay, fmtTime, windowState, countdown,
  url, splitTopics } from "./site.js";

const $ = (s) => document.querySelector(s);

export async function page(name) {
  header(name + ".html");
  const data = await loadPublic();
  const fn = { index: home, call, program, speakers, presenters, venue }[name];
  await fn(data);
  footer(data.settings);
  document.title = `${titleFor(name)} · ${data.settings.short_name || "MATC 2027"}`;
}
const titleFor = (n) => ({ index: "Home", call: "Call for Abstracts", program: "Program", speakers: "Speakers", presenters: "Presenter Information", venue: "Venue & Contact" }[n]);

function primaryCta(s) {
  const w = windowState(s);
  return w.open
    ? `<a class="btn btn-primary" href="${url("portal/edit.html")}">Submit an abstract</a>`
    : `<a class="btn btn-primary" href="${url("portal/index.html")}">Track your submission</a>`;
}

function keyDates(s) {
  const w = windowState(s);
  const rows = [
    ["Call opens", fmtET(s.call_opens, { time: false })],
    ["Abstracts due", fmtCutoff(s.deadline, { time: false }), "11:59 p.m. Eastern" + (w.kind === "regular" ? `, ${countdown(s.deadline).toLowerCase()}` : ""), true],
    ["Decisions released", fmtET(s.decisions_release_at, { time: false })],
    ["Conference", `${fmtDay(s.day1, false).replace(/, \d{4}$/, "")}–${new Date(s.day2 + "T00:00:00Z").getUTCDate()}, ${s.day2.slice(0, 4)}`],
  ];
  return `<aside class="dates" aria-labelledby="kd-h"><h2 id="kd-h">Key dates</h2><dl>
    ${rows.map(([a, b, c, key]) => `<div class="${key ? "key" : ""}"><dt>${a}</dt><dd>${esc(b)}${c ? `<small>${esc(c)}</small>` : ""}</dd></div>`).join("")}
  </dl></aside>`;
}

function tracksGrid(tracks, withTopics = false) {
  return `<ol class="tracks">${tracks.map((t, i) => `
    <li>
      <span class="tag">Track ${i + 1}</span>
      <h3>${esc(t.name)}</h3>
      <p>${esc(t.summary || "")}</p>
      ${withTopics ? `<ul>${splitTopics(t.topics).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    </li>`).join("")}</ol>`;
}

function route(milestones) {
  return `<ol class="route">${milestones.map((m) => `
    <li class="${m.emphasis ? "em" : ""}"><span class="when">${esc(m.date_text)}</span><span class="what">${esc(m.label)}</span></li>`).join("")}</ol>`;
}

// ── Home ──
function home({ settings: s, tracks, milestones, content, sessions }) {
  const w = windowState(s);
  const fri = sessions.filter((x) => x.day === s.day1), sat = sessions.filter((x) => x.day === s.day2);
  $("#main").innerHTML = `
  <section class="hero">
    <div class="wrap">
      <div>
        <p class="eyebrow">${w.open ? "Call for abstracts now open" : w.kind === "before" ? "Call for abstracts opens " + fmtET(s.call_opens, { time: false }) : "Call for abstracts"}</p>
        <h1>${esc(s.name)}</h1>
        <p class="lede">A student research conference on transportation, hosted at ${esc(s.venue)}, ${esc(s.venue_detail)}. Keynotes, student oral talks and poster sessions across four research tracks.</p>
        <div class="hero-actions">
          ${primaryCta(s)}
          <a class="btn btn-ghost" href="${url("call.html")}">Read the call</a>
        </div>
      </div>
      ${keyDates(s)}
    </div>
  </section>

  <section class="block">
    <div class="wrap">
      <div class="grid grid-2" style="gap:64px;align-items:start">
        <div class="reading">
          <h2>About the conference</h2>
          ${paras(content.home_intro)}
          <p><a href="${url("program.html")}">See the program overview</a></p>
        </div>
        <div><h2>Format</h2><dl class="facts">
          <dt>Friday</dt><dd>Registration, check-in and opening activities</dd>
          <dt>Saturday</dt><dd>Keynotes, student oral talks and poster sessions</dd>
          <dt>Talks</dt><dd>12 minutes to present, 3 for questions</dd>
          <dt>Abstracts</dt><dd>Up to ${s.word_limit || 300} words. No full paper needed</dd>
        </dl></div>
      </div>
    </div>
  </section>

  <section class="block alt">
    <div class="wrap">
      <div class="section-head"><h2>Research tracks</h2>
        <p>Choose the closest primary track. Topic examples are illustrative: related research is welcome.</p></div>
      ${tracksGrid(tracks)}
      <p style="margin-top:28px"><a href="${url("call.html#tracks")}">See the topics in each track</a></p>
    </div>
  </section>

  <section class="block">
    <div class="wrap">
      <div class="grid grid-2" style="gap:64px;align-items:start">
        <div>
          <h2>Program</h2>
          <dl class="facts">
            <dt>${fmtDay(s.day1)}</dt><dd>${fri.map((x) => esc(x.title)).join(", ") || "Registration and opening activities"}</dd>
            <dt>${fmtDay(s.day2)}</dt><dd>${sat.map((x) => esc(x.title)).join(", ") || "Keynotes, student oral talks and posters"}</dd>
          </dl>
        </div>
        <div>
          <h2>Important dates</h2>
          ${route(milestones)}
        </div>
      </div>
    </div>
  </section>

  <section class="cta-band">
    <div class="wrap">
      <div><h2>${w.open ? "Submit your abstract" : "Follow your submission"}</h2>
        <p>${w.open ? `Abstracts are due ${esc(fmtCutoff(w.closes))}.` : "Sign in to the student portal to follow your abstract through to a decision."}</p></div>
      <div class="hero-actions" style="margin:0">${primaryCta(s)}<a class="btn btn-ghost" href="${url("portal/index.html")}">My submissions</a></div>
    </div>
  </section>`;
}

// ── Call for abstracts ──
function call({ settings: s, tracks, milestones, content }) {
  const w = windowState(s);
  const lim = s.word_limit || 300;
  $("#main").innerHTML = `
  <div class="page-hero"><div class="wrap"><h1>Present your transportation research</h1>
    <p>Students are invited to submit abstracts of up to ${lim} words. This call requests abstracts only: no full paper is needed.</p></div></div>
  <section class="block"><div class="wrap layout-aside">
    <article class="prose">
      <h2 id="eligibility">Who can submit</h2>
      ${paras(content.eligibility)}

      <h2 id="tracks">Tracks and topics</h2>
      <p>Select one primary track and, optionally, a secondary topic. The examples below are illustrative: research related to a track can be submitted under the closest one.</p>
      ${tracksGrid(tracks, true)}
      ${s.topics_pdf_url ? `<p style="margin-top:20px"><a class="btn btn-ghost" href="${esc(s.topics_pdf_url)}" download>Download the UMD research areas and topics (PDF)</a></p>` : ""}

      <h2 id="dates">Important dates</h2>
      <p class="muted">All times are Eastern Time (America/New_York).</p>
      ${route(milestones)}
      ${s.late_enabled ? `<div class="callout">A late-breaking window is open from ${esc(fmtET(s.late_opens))} to ${esc(fmtCutoff(s.late_closes))}.</div>` : ""}

      <h2 id="how">How to submit</h2>
      <ol>
        <li><strong>Sign in</strong> to the student portal with your email address. We send a one-time code; no password is needed.</li>
        <li><strong>Create one entry per abstract.</strong> Enter the title, authors and affiliations in order, the presenting student, the faculty advisor, student status, primary track, optional secondary topic and the abstract text.</li>
        <li><strong>Save a draft</strong> at any time and return to it before the deadline.</li>
        <li><strong>Preview and submit.</strong> You will receive a reference number, a receipt and a confirmation email.</li>
        <li><strong>Edit if needed.</strong> You can revise and resubmit until the deadline; each submission is kept as a version.</li>
      </ol>

      <h2 id="abstract">Writing the abstract</h2>
      <p>The abstract body is limited to <strong>${lim} words</strong>, excluding the title, authors and affiliations. Words are counted as whitespace-separated tokens, exactly as the form counts them. A strong abstract states:</p>
      <ul>
        <li>the <strong>objective</strong> or research question;</li>
        <li>the <strong>methods</strong> used;</li>
        <li>the <strong>principal findings</strong>, or clearly labelled preliminary results;</li>
        <li>the <strong>significance</strong> for transportation.</li>
      </ul>
      <div class="callout info">Work in progress is welcome. If the research is ongoing, say so explicitly; the form includes a checkbox for this.</div>

      <h2 id="review">Review and presentation format</h2>
      ${paras(content.review_process)}
      <p>Oral talks are 12 minutes plus 3 minutes for questions. Posters are proposed at 36 × 48 inches, portrait, subject to board confirmation. See <a href="${url("presenters.html")}">Presenter Information</a>.</p>
    </article>

    <aside>
      <div class="deadline-card">
        <h3>${w.kind === "late" ? "Late-breaking deadline" : "Abstract deadline"}</h3>
        <div class="big">${esc(fmtCutoff(w.kind === "late" ? s.late_closes : s.deadline, { time: false }))}</div>
        <div class="countdown">${w.open ? "11:59 p.m. Eastern, " + esc(countdown(w.closes).toLowerCase()) : w.kind === "before" ? "Opens " + esc(fmtET(s.call_opens, { time: false })) : "Submissions are closed"}</div>
        ${w.open ? `<a class="btn btn-primary" href="${url("portal/edit.html")}">New submission</a>`
                 : `<a class="btn btn-primary" aria-disabled="true" role="link">New submission</a>`}
        <a class="btn btn-ghost" href="${url("portal/index.html")}">My submissions</a>
        <small>Abstract only, up to ${lim} words. The committee assigns oral or poster format after review.</small>
      </div>
    </aside>
  </div></section>`;
}

// ── Program ──
const TYPE_LABEL = { keynote: "Keynote", oral: "Oral", poster: "Poster" };
function program({ settings: s, sessions }) {
  const days = [s.day1, s.day2];
  const lead = { [s.day1]: "Registration and opening activities", [s.day2]: "Presentation program" };
  $("#main").innerHTML = `
  <div class="page-hero"><div class="wrap"><h1>Program</h1>
    <p>Friday opens the conference with registration and welcome activities. Saturday is dedicated to keynotes, student oral talks and posters. Session times, rooms and presenters are added once approved.</p></div></div>
  <section class="block"><div class="wrap narrow">
    ${days.map((d) => {
      const list = sessions.filter((x) => x.day === d);
      return `<div class="day"><div class="day-head"><h2>${fmtDay(d)}</h2><span>${lead[d] || ""}</span></div>
      ${list.length ? list.map((x) => `
        <div class="session" data-type="${esc(x.session_type)}">
          <div class="time">${x.start_time ? `${fmtTime(x.start_time)}${x.end_time ? "–" + fmtTime(x.end_time) : ""}` : "Time TBA"}</div>
          <div>${TYPE_LABEL[x.session_type] ? `<span class="kind">${TYPE_LABEL[x.session_type]}</span>` : ""}<h3>${esc(x.title)}</h3>
            <div class="meta">${[x.presenter && esc(x.presenter), x.room ? "Room: " + esc(x.room) : esc(s.venue), x.notes && esc(x.notes)].filter(Boolean).join(". ")}</div></div>
        </div>`).join("") : `<p class="muted" style="padding:16px 0">Details to be announced.</p>`}
      </div>`;
    }).join("")}
    <p class="muted">Accepted titles and presenter names are published only under the committee's approved disclosure policy.</p>
  </div></section>`;
}

// ── Speakers ──
function speakers({ speakers: list }) {
  $("#main").innerHTML = `
  <div class="page-hero"><div class="wrap"><h1>Keynote speakers</h1>
    <p>A research keynote and an industry practitioner keynote anchor the Saturday program.</p></div></div>
  <section class="block"><div class="wrap">
  ${list.length ? `<div class="grid grid-2" style="gap:40px">${list.map((p) => `
    <article class="speaker">
      ${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="${esc(p.photo_alt || "Portrait of " + p.name)}">` : `<div class="avatar" aria-hidden="true">${esc(p.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join(""))}</div>`}
      <div>${p.role_label ? `<span class="role">${esc(p.role_label)}</span>` : ""}
        <h3>${esc(p.name)}</h3>
        <p class="muted" style="margin:0 0 8px">${[p.title, p.affiliation].filter(Boolean).map(esc).join(", ")}</p>
        ${p.talk_title ? `<p><strong>${esc(p.talk_title)}</strong></p>` : ""}
        ${paras(p.bio || "")}</div>
    </article>`).join("")}</div>`
  : `<div class="tba"><h2>Speakers to be announced</h2><p class="muted" style="margin:0">Keynote speakers will be listed here once confirmed.</p></div>`}
  </div></section>`;
}

// ── Presenter information ──
function presenters({ settings: s, content }) {
  $("#main").innerHTML = `
  <div class="page-hero"><div class="wrap"><h1>Preparing your presentation</h1>
    <p>Every contributed presentation is delivered by a student. The committee assigns oral or poster format after review.</p></div></div>
  <section class="block"><div class="wrap">
    <div class="grid grid-2">
      <article class="card"><span class="eyebrow">Oral presentation</span><h3>12 minutes + 3 for questions</h3>
        <ul><li>Slides in PDF or PowerPoint, 16:9 widescreen.</li><li>Sessions are grouped by track.</li><li>Arrive at your session room before it starts to load and test slides.</li></ul></article>
      <article class="card"><span class="eyebrow">Poster presentation</span><h3>36 × 48 inches, portrait</h3>
        <ul><li>Proposed size, subject to board confirmation.</li><li>Include title, authors, affiliation and contact details.</li><li>A poster is a full presentation opportunity, not a lower tier.</li></ul></article>
    </div>
  </div></section>
  <section class="block alt"><div class="wrap narrow prose">
    <h2>After acceptance</h2>
    <ol>
      <li><strong>Confirm or decline</strong> in the student portal by ${esc(fmtCutoff(s.confirm_deadline))}. Unconfirmed slots may be offered to waitlisted presenters.</li>
      <li><strong>Register</strong> for the conference. ${s.registration_url ? `<a href="${esc(s.registration_url)}">Open the registration page</a>.` : "The registration link will be posted here when registration opens."}</li>
      <li><strong>Submit your materials</strong> (slides or poster PDF). ${s.materials_url ? `<a href="${esc(s.materials_url)}">Materials submission instructions</a>.` : "Instructions will be posted here once approved."}</li>
    </ol>
    ${paras(content.presenter_info)}
  </div></section>`;
}

// ── Venue & contact ──
function venue({ settings: s, content }) {
  $("#main").innerHTML = `
  <div class="page-hero"><div class="wrap"><h1>${esc(s.venue)}</h1>
    <p>${esc(s.venue_detail)}</p></div></div>
  <section class="block"><div class="wrap grid grid-2" style="gap:40px;align-items:start">
    <div class="prose">
      <h2>Getting here</h2>
      ${paras(content.venue_info)}
      <p><a class="btn btn-ghost" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("A. James Clark Hall, University of Maryland, College Park, MD")}" target="_blank" rel="noopener">Open in maps</a></p>
    </div>
    <div class="card">
      <h3>Contact</h3>
      <dl style="margin:0">
        <dt class="muted">Conference mailbox</dt><dd style="margin:0 0 12px">${s.mailbox ? `<a href="mailto:${esc(s.mailbox)}">${esc(s.mailbox)}</a>` : "To be announced"}</dd>
        <dt class="muted">Accessibility requests</dt><dd style="margin:0 0 12px">${s.accessibility_contact ? esc(s.accessibility_contact) : "To be announced"}</dd>
      </dl>
      <p class="muted" style="margin:0;font-size:.92rem">Questions about a specific abstract? Include your reference number (for example MATC27-0001).</p>
    </div>
  </div></section>`;
}
