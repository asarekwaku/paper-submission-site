// Renderers for the public pages.
import { header, footer, loadPublic, esc, paras, fmtET, fmtCutoff, fmtDay, fmtTime, windowState, countdown,
  url, splitTopics } from "./site.js";

const $ = (s) => document.querySelector(s);

export async function page(name) {
  header(name + ".html");
  const data = await loadPublic();
  const fn = { index: home, call, program, speakers, presenters, venue, privacy }[name];
  await fn(data);
  footer(data.settings);
  document.title = `${titleFor(name)} · ${data.settings.short_name || "MASTC 2027"}`;
}
const titleFor = (n) => ({ index: "Home", call: "Call for Abstracts", program: "Program", speakers: "Speakers", presenters: "Presenter Information", venue: "Venue & Contact", privacy: "Privacy" }[n]);

// Free photos from Unsplash (Unsplash License: free to use, no attribution required).
// Served from Unsplash's image CDN at the size each slot needs.
const IMG = {
  home: "1768323555231-5497afb0b6ec",       // aerial cloverleaf interchange
  call: "1565119491907-870142d58062",       // vaulted subway station
  program: "1540575467063-178a50c2df87",    // conference audience
  speakers: "1531058020387-3be344556be6",   // lecture hall with audience
  presenters: "1712903911017-7c10a3c4b3e5", // student presenting a poster
  venue: "assets/img/venue-clark-hall.jpg", // A. James Clark Hall, the venue (bb's photo)
  clark: "assets/img/clark-hall.jpg",       // A. James Clark Hall and the engineering complex (bb's photo)
  tracks: [
    "1570179011638-67891aa17942",           // light trails: data and ITS
    "1594306280489-ddaaf2439841",           // traffic signal: operations and safety
    "1772852331753-fc11e83a7288",           // road paving: materials and infrastructure
    "1474487548417-781cb71495f3",           // freight locomotive: rail and freight
  ],
};
const photo = (id, w, h) => id.startsWith("assets/") ? url(id) : `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}${h ? `&h=${h}` : ""}&q=70`;
const trackImg = (i) => IMG.tracks[i % IMG.tracks.length];

function banner(img, title, sub = "", ribbon = "") {
  return `<div class="banner" style="--img:url('${photo(img, 1920, 560)}')"><div class="wrap">
      <h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div></div>
    ${ribbon ? `<div class="ribbon"><div class="wrap"><p>${ribbon}</p></div></div>` : ""}`;
}

function primaryCta(s) {
  const w = windowState(s);
  return w.open
    ? `<a class="btn btn-gold" href="${url("portal/edit.html")}">Submit an abstract</a>`
    : `<a class="btn btn-gold" href="${url("portal/index.html")}">Track your submission</a>`;
}

function deadlineBox(s, { lim = 300, intro = true } = {}) {
  const w = windowState(s);
  const closes = w.kind === "late" ? s.late_closes : s.deadline;
  return `<div class="deadline-box">
    <p class="label">${w.kind === "late" ? "Late-breaking abstracts are due" : "Abstracts are due"}</p>
    <p class="big">${esc(fmtCutoff(closes, { time: false }))}</p>
    <p class="countdown">${w.open ? "by 11:59 p.m. Eastern, " + esc(countdown(w.closes).toLowerCase()) : w.kind === "before" ? "The call opens " + esc(fmtET(s.call_opens, { time: false })) : "Submissions are closed"}</p>
    ${intro ? `<p>Undergraduate, master's and doctoral students are invited to submit an abstract of up to ${lim} words. No full paper is needed, and the committee assigns oral or poster format after review.</p>` : ""}
    <div class="actions">
      ${w.open ? `<a class="btn btn-primary" href="${url("portal/edit.html")}">New submission</a>` : `<a class="btn btn-primary" aria-disabled="true" role="link">New submission</a>`}
      <a class="btn" href="${url("portal/index.html")}">My submissions</a>
    </div>
  </div>`;
}

function trackCards(tracks) {
  return `<div class="track-cards">${tracks.map((t, i) => `
    <article class="track-card t${(i % 4) + 1}">
      <img src="${photo(trackImg(i), 640, 400)}" alt="" loading="lazy">
      <div class="body"><span class="tag">Track ${i + 1}</span><h3>${esc(t.name)}</h3><p>${esc(t.summary || "")}</p></div>
    </article>`).join("")}</div>`;
}

function tracksGrid(tracks) {
  return `<ol class="tracks">${tracks.map((t, i) => `
    <li>
      <img src="${photo(trackImg(i), 200, 200)}" alt="" loading="lazy">
      <div><span class="tag">Track ${i + 1}</span><h3>${esc(t.name)}</h3><p>${esc(t.summary || "")}</p></div>
      <ul>${splitTopics(t.topics).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </li>`).join("")}</ol>`;
}

function route(milestones) {
  return `<ol class="route">${milestones.map((m) => `
    <li class="${m.emphasis ? "em" : ""}"><span class="when">${esc(m.date_text)}</span><span class="what">${esc(m.label)}</span></li>`).join("")}</ol>`;
}

// ── Home ──
function home({ settings: s, tracks, milestones, content, sessions }) {
  const w = windowState(s);
  const lim = s.word_limit || 300;
  const fri = sessions.filter((x) => x.day === s.day1), sat = sessions.filter((x) => x.day === s.day2);
  $("#main").innerHTML = `
  <section class="banner hero" style="--img:url('${photo(IMG.home, 2000, 900)}')">
    <div class="wrap">
      <p class="eyebrow">${w.open ? "Call for abstracts now open" : w.kind === "before" ? "Call for abstracts opens " + fmtET(s.call_opens, { time: false }) : "Call for abstracts"}</p>
      <h1>${esc(s.name)}</h1>
      <p class="host">Hosted by the Department of Civil and Environmental Engineering<br><strong>University of Maryland</strong></p>
      <p class="lede">${fmtDay(s.day1, false).replace(/, \d{4}$/, "")}–${new Date(s.day2 + "T00:00:00Z").getUTCDate()}, ${s.day2.slice(0, 4)}, at ${esc(s.venue)}, ${esc(s.venue_detail)}</p>
      <div class="hero-actions">
        ${primaryCta(s)}
        <a class="btn btn-outline-light" href="${url("call.html")}">Read the call</a>
      </div>
    </div>
  </section>
  <div class="ribbon"><div class="wrap"><p>Submit your abstract and present your transportation research to the region</p></div></div>

  <section class="block">
    <div class="wrap split-intro">
      <div>
        <h2>Why present at MASTC 2027</h2>
        <ul class="why">
          <li><strong>Reach practitioners.</strong> Share your work with agencies, consultants, industry and faculty from across the Mid-Atlantic.</li>
          <li><strong>Build your record.</strong> An accepted talk or poster is a conference presentation you can list on your CV.</li>
          <li><strong>Get feedback early.</strong> Work in progress is welcome; reviewers and audiences respond to research at any stage.</li>
          <li><strong>Meet the field.</strong> Two days with fellow students, researchers and future employers.</li>
        </ul>
        ${paras(content.home_intro)}
      </div>
      ${deadlineBox(s, { lim })}
    </div>
  </section>

  <section class="block alt">
    <div class="wrap">
      <div class="section-head"><h2>Research tracks</h2>
        <p>Choose the closest primary track. Topic examples are illustrative: related research is welcome.</p></div>
      ${trackCards(tracks)}
      <p style="margin:28px 0 0"><a class="btn btn-ghost" href="${url("call.html#tracks")}">See the topics in each track</a></p>
    </div>
  </section>

  <section class="band">
    <div class="wrap">
      <h2>Important dates and deadlines</h2>
      ${route(milestones)}
      <p class="note">All times are Eastern Time (America/New_York).</p>
    </div>
  </section>

  <section class="block">
    <div class="wrap split-intro">
      <div>
        <h2>Two days in College Park</h2>
        <dl class="facts">
          <dt>${fmtDay(s.day1)}</dt><dd>${fri.map((x) => esc(x.title)).join(", ") || "Registration and opening activities"}</dd>
          <dt>${fmtDay(s.day2)}</dt><dd>${sat.map((x) => esc(x.title)).join(", ") || "Keynotes, student oral talks and posters"}</dd>
          <dt>Talks</dt><dd>12 minutes to present, 3 for questions</dd>
          <dt>Abstracts</dt><dd>Up to ${lim} words. No full paper needed</dd>
        </dl>
        <p style="margin-top:20px"><a href="${url("program.html")}">See the program overview</a></p>
      </div>
      <img class="side-photo" src="${photo(IMG.program, 900, 675)}" alt="An audience seated in a lecture hall facing a speaker" loading="lazy">
    </div>
  </section>

  <section class="photo-band">
    <div class="photo-band-text">
      <p class="eyebrow">Your hosts</p>
      <h2>Hosted by UMD Civil and Environmental Engineering</h2>
      <p>The Department of Civil and Environmental Engineering at the University of Maryland, College Park, welcomes students from across the Mid-Atlantic.</p>
    </div>
    <img src="${url("assets/img/zupnik-hall.jpg")}" alt="The glass front of Stanley R. Zupnik Hall at the University of Maryland" loading="lazy" width="1600" height="1508">
  </section>

  <section class="cta-band">
    <div class="wrap">
      <div><h2>${w.open ? "Ready to submit?" : "Follow your submission"}</h2>
        <p>${w.open ? `Abstracts are due ${esc(fmtCutoff(w.closes))}.` : "Log in as an author to follow your abstract through to a decision."}</p></div>
      <div class="hero-actions" style="margin:0">${primaryCta(s)}<a class="btn btn-outline-light" href="${url("portal/index.html")}">My submissions</a></div>
    </div>
  </section>`;
}

// ── Call for abstracts ──
function call({ settings: s, tracks, milestones, content }) {
  const w = windowState(s);
  const lim = s.word_limit || 300;
  $("#main").innerHTML = `
  ${banner(IMG.call, "Call for Abstracts", `Students are invited to submit abstracts of up to ${lim} words. This call requests abstracts only: no full paper is needed.`, "Present your research at the Mid-Atlantic Student Transportation Conference")}
  <section class="block"><div class="wrap layout-aside">
    <article class="prose">
      <h2 id="eligibility">Who can submit</h2>
      ${paras(content.eligibility)}

      <h2 id="tracks">Tracks and topics</h2>
      <p>Select one primary track and, optionally, a secondary topic. The examples below are illustrative: research related to a track can be submitted under the closest one.</p>
      ${tracksGrid(tracks)}
      ${s.topics_pdf_url ? `<p style="margin-top:20px"><a class="btn btn-ghost" href="${esc(s.topics_pdf_url)}" download>Download the UMD research areas and topics (PDF)</a></p>` : ""}

      <h2 id="dates">Important dates</h2>
      <p class="muted">All times are Eastern Time (America/New_York).</p>
      ${route(milestones)}
      ${s.late_enabled ? `<div class="callout">A late-breaking window is open from ${esc(fmtET(s.late_opens))} to ${esc(fmtCutoff(s.late_closes))}.</div>` : ""}

      <h2 id="how">How to submit</h2>
      <ol>
        <li><strong>Log in</strong> as an author with your email address. We email you a one-time code; no password is needed.</li>
        <li><strong>Create one entry per abstract.</strong> Enter the title, up to three authors (first name and surname) in order, each author's role (Author &amp; presenter or Co-author; up to two presenters), the corresponding author who receives all notifications, primary track, optional secondary topic and the abstract text.</li>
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
      <div class="callout info">Work in progress is welcome.</div>

      <h2 id="review">Review and presentation format</h2>
      ${paras(content.review_process)}
      <p>Oral talks are 12 minutes plus 3 minutes for questions. Posters are proposed at 36 × 48 inches, portrait, subject to board confirmation. See <a href="${url("presenters.html")}">Presenter Information</a>.</p>
    </article>

    <aside>${deadlineBox(s, { lim, intro: false })}
      <p class="muted" style="font-size:.88rem;margin-top:14px">Abstract only, up to ${lim} words. The committee assigns oral or poster format after review.</p>
    </aside>
  </div></section>`;
}

// ── Program ──
const TYPE_LABEL = { keynote: "Keynote", oral: "Oral", poster: "Poster" };
function program({ settings: s, sessions }) {
  const days = [s.day1, s.day2];
  const lead = { [s.day1]: "Registration and opening activities", [s.day2]: "Presentation program" };
  $("#main").innerHTML = `
  ${banner(IMG.clark, "Program", "Friday opens the conference with registration and welcome activities. Saturday is dedicated to keynotes, student oral talks and posters. Session times, rooms and presenters are added once approved.")}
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
  ${banner(IMG.speakers, "Keynote speakers", "A research keynote and an industry practitioner keynote anchor the Saturday program.")}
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
  : `<div class="tba"><div><h2>Speakers to be announced</h2><p class="muted">Keynote speakers will be listed here once confirmed. Saturday opens with a research keynote and an industry practitioner keynote.</p>
      <a class="btn btn-ghost" href="${url("program.html")}">See the program</a></div>
      <img src="${photo(IMG.speakers, 900, 600)}" alt="An audience in a lecture hall facing a projection screen" loading="lazy"></div>`}
  </div></section>`;
}

// ── Presenter information ──
function presenters({ settings: s, content }) {
  $("#main").innerHTML = `
  ${banner(IMG.presenters, "Presenter information", "Every contributed presentation is delivered by a student. The committee assigns oral or poster format after review.", "Preparing your talk or poster")}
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
      <li><strong>Confirm or decline</strong> in the author portal by ${esc(fmtCutoff(s.confirm_deadline))}. Unconfirmed slots may be offered to waitlisted presenters.</li>
      <li><strong>Register</strong> for the conference. ${s.registration_url ? `<a href="${esc(s.registration_url)}">Open the registration page</a>.` : "The registration link will be posted here when registration opens."}</li>
      <li><strong>Submit your materials</strong> (slides or poster PDF). ${s.materials_url ? `<a href="${esc(s.materials_url)}">Materials submission instructions</a>.` : "Instructions will be posted here once approved."}</li>
    </ol>
    ${paras(content.presenter_info)}
  </div></section>`;
}

// ── Venue & contact ──
function venue({ settings: s, content }) {
  $("#main").innerHTML = `
  <section class="photo-band venue-hero">
    <div class="photo-band-text">
      <p class="eyebrow">Conference venue</p>
      <h1>${esc(s.venue)}</h1>
      <p>${esc(s.venue_detail)}</p>
    </div>
    <img src="${url(IMG.venue)}" alt="A. James Clark Hall at the University of Maryland, College Park" width="1034" height="514">
  </section>
  <section class="block"><div class="wrap grid grid-2" style="gap:40px;align-items:start">
    <div class="prose">
      <h2>Getting here</h2>
      ${paras(content.venue_info)}
      <p><a class="btn btn-ghost" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("A. James Clark Hall, University of Maryland, College Park, MD")}" target="_blank" rel="noopener">Open in maps</a></p>
    </div>
    <aside class="side-panel" aria-labelledby="contact-h">
      <h2 id="contact-h">Contact</h2>
      <dl>
        <dt>Conference mailbox</dt><dd>${s.mailbox ? `<a href="mailto:${esc(s.mailbox)}">${esc(s.mailbox)}</a>` : "To be announced"}</dd>
        <dt>Accessibility requests</dt><dd>${s.accessibility_contact ? esc(s.accessibility_contact) : "To be announced"}</dd>
      </dl>
      <p class="muted" style="margin:16px 0 0;font-size:.9rem;padding-top:12px;border-top:1px solid var(--line)">Questions about a specific abstract? Include your reference number (for example MATC27-0001).</p>
    </aside>
  </div></section>`;
}

// ── Privacy ──
function privacy({ settings: s }) {
  const contact = s.mailbox ? `<a href="mailto:${esc(s.mailbox)}">${esc(s.mailbox)}</a>` : "the organizing committee through the Venue &amp; Contact page";
  $("#main").innerHTML = `
  <section class="block"><div class="wrap narrow prose">
    <h1>Privacy</h1>
    <p>This page explains what the ${esc(s.name)} website collects, why, and who can see it.</p>
    <h2>What we collect</h2>
    <ul>
      <li><strong>Your email address</strong>, to sign you in and to send sign-in codes and conference notices.</li>
      <li><strong>Your name</strong>, if you sign in with Google or add it yourself. Google sign-in shares only your name, email address and profile picture; we do not receive your password or any other Google data.</li>
      <li><strong>What you submit</strong>: abstract text, authors, affiliations, track, any PDF you upload, and the history of changes.</li>
      <li><strong>Review records</strong>: reviewer scores, notes and decisions about your abstract.</li>
    </ul>
    <p>The site does not use advertising or tracking cookies. Your browser stores a sign-in session so you stay signed in.</p>
    <h2>Who can see it</h2>
    <p>Your submissions are visible only to you and the organizers who handle them: administrators, the reviewer assigned to your abstract, the Chief Editor and the chair of your track. Reviewer notes stay private to the review team. Titles and presenter names of accepted abstracts appear on the public program only after the committee publishes it.</p>
    <h2>Where it is stored</h2>
    <p>Data is stored by Supabase in the United States. The website is served by Vercel, and email is sent through Resend. We do not sell or share your information with anyone else.</p>
    <h2>How long we keep it</h2>
    <p>We keep submissions and review records for running the conference and for its records afterwards. You can ask us to delete your account and submissions at any time.</p>
    <h2>Contact</h2>
    <p>For questions or deletion requests, contact ${contact}.</p>
  </div></section>`;
}
