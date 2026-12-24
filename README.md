# Mid-Atlantic Student Transportation Conference 2027: website and abstract portal

A public conference website plus a private abstract submission and review portal, built to run on **free hosting**:

| Piece | Service | Free tier |
| --- | --- | --- |
| Website (static HTML/CSS/JS) | Vercel (Hobby) or GitHub Pages | Free |
| Sign-in, database, file uploads | Supabase | 500 MB database, 1 GB file storage, 50,000 monthly users |
| Notification emails (optional) | Resend + GitHub Actions | 3,000 emails/month |

There is no build step. The site is plain HTML and JavaScript modules, so you can edit any page and push.

## What's included

**Public pages:** Home, Call for Abstracts (tracks, important dates, deadline card, topics PDF), Program, Speakers, Presenter Information, Venue & Contact. Content, dates, speakers, sessions and tracks are edited in the staff workspace, with no code changes.

**Author portal** (`/portal/`):
- passwordless sign-in by email code;
- one entry per abstract, saved automatically as a draft;
- a live word counter that uses the same rule as the server (whitespace-separated words, 300 maximum, abstract body only);
- an optional PDF upload, with the typed text kept as the official version;
- a preview before final submission;
- a receipt with a reference number (MATC27-0001), version history and a PDF download;
- editing until the deadline, withdrawal, clarification responses, and confirming or declining an acceptance.

**Staff workspace** (`/staff/`), with access by role:
- **Administrator:** sees all submissions with search and filters, downloads a filtered ZIP of PDFs, exports CSV, assigns and reassigns reviewers, records screening, requests clarifications, promotes waitlisted abstracts and manages staff and reviewer pools. Two-step verification is required.
- **Reviewer:** sees only assigned abstracts, scores five criteria from 1 to 5, proposes an outcome with an author message and confidential notes, declares conflicts, and sends the decision once it is approved.
- **Chief Editor:** approves the exact decision or returns it with required changes. The Chief Editor and the reviewer on an abstract must be different people.
- **Communications editor:** edits event settings and dates, page text (draft and publish), speakers, program sessions, milestones and tracks, and uploads the topics PDF and speaker photos.
- **Track chair:** sees progress for their own track and reassigns within it.

**Server-side rules** (`supabase/migrations/0001_schema.sql`). Every rule below is enforced in the database, not in the browser:
- submission windows in Eastern Time, with the deadline as an exclusive cutoff (March 1 at 11:59 p.m. is accepted; midnight is rejected);
- an optional late window;
- 300-word limit;
- one reference number per abstract, even when a submit request is repeated;
- version history; a new version cancels the earlier review and approval and is routed again;
- automatic routing to the eligible reviewer in the track pool with the fewest open assignments, breaking ties by whoever was assigned least recently;
- an alert to administrators when a track has no eligible reviewer;
- exclusive assignments;
- any change to an approved decision withdraws the approval;
- decisions can be sent only from the release date;
- one email per decision;
- an audit log of submissions, assignments, approvals, sends, confirmations and downloads.

Row-level security keeps each student to their own records, and keeps reviewer notes and Chief Editor comments private.

## Setup (about 30 minutes)

### 1. Create the Supabase project
1. Sign up at [supabase.com](https://supabase.com) and create a project (free plan). Choose the US East region.
2. Open **SQL Editor** and run the eleven files in `supabase/migrations/` in order (`0001` to `0011`).
3. **Authentication → Sign In / Providers → Email:** keep Email enabled. Templates can only be edited once custom SMTP is set up (step 6). Then put the code, and no link, in both **Confirm sign up** (first-time authors get this one) and **Magic link or OTP**. University mail systems (Microsoft Safe Links, Cisco) open every link in incoming mail to scan it; a sign-in link shares its one-time key with the code, so the scanner would use the code up before the student can type it.
   ```html
   <h2>Sign in to MASTC 2027</h2>
   <p>Your one-time code is:</p>
   <p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
   <p>Type this code on the sign-in page where you requested it. It expires in 1 hour and works once.</p>
   <p>If you did not ask to sign in, you can ignore this email.</p>
   ```
4. **Authentication → URL Configuration:** set the Site URL to the site's address (for example `https://matc-2027.vercel.app/`) and add the same URL followed by `**` to the redirect URLs. If the site is live on more than one address (Vercel and GitHub Pages), add a redirect URL for each.
5. **Authentication → Multi-Factor:** make sure TOTP is enabled (administrators need it).
6. Supabase's built-in email sender is limited to a few messages per hour. Before launch, set up custom SMTP under **Project Settings → Authentication → SMTP**. Resend's free tier works, but it only delivers to other people once you send from a domain you have verified in Resend (for example the conference mailbox domain once it is approved). Without SMTP the built-in sender is fine for testing.

### 2. Connect the website
Copy **Project URL** and the **anon public key** from **Project Settings → API** into `assets/js/config.js`. The anon key is meant to be public, because every table is protected on the server.

### 3. Publish the website
The repository is already set up for both hosts. Pick one (or keep both while you switch).

**Vercel (recommended)**
1. Sign in at [vercel.com](https://vercel.com) with GitHub and choose **Add New → Project**.
2. Import `asarekwaku/paper-submission-site`. `vercel.json` already sets Framework Preset to *Other*, no build command, and the repository root as the output, so accept the defaults and click **Deploy**.
3. Every push to `main` redeploys. To use a custom domain, add it under **Project → Settings → Domains**.
4. Add the Vercel address to Supabase's redirect URLs (step 1.4).

`vercel.json` also sets security headers and tells browsers to recheck HTML, JS and CSS on every visit, so changes (including `config.js`) show up immediately. `.vercelignore` keeps `supabase/`, `.github/` and this README off the public site.

**GitHub Pages**
In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**. The site deploys on every push to `https://asarekwaku.github.io/paper-submission-site/`. Browsers may keep old files for up to 10 minutes after a deploy. To retire Pages after moving to Vercel, set Source to *None* and delete `.github/workflows/pages.yml`.

### 4. Add the first administrator
In the Supabase SQL Editor, run:
```sql
insert into staff_invites (email, role, display_name) values ('your.name@umd.edu', 'admin', 'Your Full Name');
```
Then sign in at `/staff/` with that address and set up two-step verification. Add everyone else under **Staff**. Tick the track boxes next to each reviewer to put them in that track's pool.

### 5. Notification emails (optional but recommended)
Submissions, assignments, approvals and decisions add messages to the `notifications` table. To deliver them:
1. Create a free [Resend](https://resend.com) account and verify the sending domain.
2. Deploy the function with the Supabase CLI: `supabase functions deploy send-notifications --no-verify-jwt`.
3. Set its secrets: `supabase secrets set RESEND_API_KEY=... MAIL_FROM="MASTC 2027 <noreply@your-domain>" CRON_SECRET=<random string>`.
4. In GitHub, add repository secrets `NOTIFY_URL` (`https://<project>.supabase.co/functions/v1/send-notifications`) and `CRON_SECRET`, plus a repository variable `NOTIFICATIONS_ENABLED=true`. The workflow sends queued mail every 10 minutes and retries failures up to 5 times without duplicating messages.

### 6. Sign in with Google and Microsoft (optional)
The sign-in screens show **Continue with Google** and **Continue with Microsoft** only for providers switched on in Supabase, so nothing appears until a provider is set up. Every provider uses the same Supabase callback URL:
`https://xccmwrplobfosteneqzx.supabase.co/auth/v1/callback`

**Google** ([Google Cloud Console](https://console.cloud.google.com/))
1. Create a project (for example `MASTC 2027`). Under **APIs & Services → OAuth consent screen**, choose **External**, app name `MASTC 2027`, your support email, authorized domain `matc2027.com`. Scopes: only `openid`, `email` and `profile`. Click **Publish app** so it is not limited to test users.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**. Authorized JavaScript origin `https://matc2027.com`; authorized redirect URI the Supabase callback URL above.
3. In Supabase, **Authentication → Sign In / Providers → Google**: enable it and paste the client ID and client secret.
4. Put the client ID in `GOOGLE_CLIENT_ID` in `assets/js/config.js`. The site then uses Google's own sign-in button, which signs in on the site itself, so Google's screen says "continue to matc2027.com" rather than the Supabase address. To test locally, add `http://localhost` and `http://localhost:<port>` to the client's JavaScript origins. With `GOOGLE_CLIENT_ID` empty, the button falls back to the Supabase redirect.

**Microsoft** ([Microsoft Entra admin center](https://entra.microsoft.com/))
1. **App registrations → New registration**, name `MASTC 2027`. Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**. Redirect URI: platform **Web**, the Supabase callback URL above.
2. **Token configuration → Add optional claim → ID → `xms_edov`** (tells Supabase whether the email is verified). Accept the prompt to add the Microsoft Graph `email` permission.
3. **Certificates & secrets → New client secret**; copy the secret *value*. Copy the **Application (client) ID** from the Overview page.
4. In Supabase, **Authentication → Sign In / Providers → Azure (Microsoft)**: enable it, paste the client ID and secret, and leave the tenant URL empty (any organization).

Some universities block students from approving outside apps; they then see "Need admin approval" and can use a one-time code instead, or the university's IT can approve the app. Staff invites are applied only once a provider confirms the email address (`0006_invites_need_confirmed_email.sql`), so an account that merely claims an invited address never receives the role.

## Author questions (chat)
Signed-in authors ask questions from the **Ask a question** button. Organizers get each question by email and answer in the staff workspace under **Questions**; the author sees the answer in the chat and by email. The email wording is in **Website content → Emails**.

To let people answer by replying to the email (optional, uses Resend's receiving; no DNS change):
1. In Resend, **Emails → Receiving → ⋯ → Receiving address** shows the account's `<id>.resend.app` domain.
2. Deploy the function: `supabase functions deploy chat-inbound --no-verify-jwt`.
3. In Resend, **Webhooks → Add**: URL `https://<project>.supabase.co/functions/v1/chat-inbound`, event `email.received`. Copy its signing secret.
4. In Supabase, add Edge Function secrets `RESEND_WEBHOOK_SECRET` (the signing secret) and `RESEND_INBOUND_KEY` (a Resend API key with **Full access**; a sending-only key can't read incoming mail).
5. Turn it on: `update event_settings set chat_reply_domain = '<id>.resend.app' where id = 1;`. Until then, emails only link to the site.

Replies are accepted only from the address the email was sent to. Automatic replies are ignored.

## Before launch: committee decisions
Everything below can be changed in **Website content → Event & dates** without code:
- event name and dates, Friday opening agenda, Saturday session times, keynotes and rooms;
- eligible email domains (blank means any verified address), the per-author limit and the late window;
- word limit (300), blind review on or off, reviewer pools and the Chief Editor account;
- conference mailbox, registration link, materials link and the topics PDF;
- the disclosure policy for accepted titles and presenters. Sessions stay private until marked published.

Free-tier note: Supabase pauses free projects after 7 days with no activity. During the call, normal use keeps it active. In quiet periods, an administrator can restore it from the dashboard in a minute; no data is lost.

## Photos
Page photos come from [Unsplash](https://unsplash.com/license) (free to use, no attribution required) and load from Unsplash's image CDN. The photo IDs are listed at the top of `assets/js/pages.js` (`IMG`); swap an ID to change a photo. Committee-approved University of Maryland photos can replace them later.

## Project layout
```
index.html, call.html, program.html, speakers.html, presenters.html, venue.html   public pages
portal/            student portal (dashboard, form, submission detail)
staff/             organizer workspace
assets/css/site.css
assets/js/         site.js (layout, data), pages.js, portal.js, staff.js, auth.js, pdf.js, config.js, defaults.js
supabase/migrations/   database schema, seed content, storage buckets
supabase/functions/    email delivery function
.github/workflows/     GitHub Pages deploy, email scheduler
vercel.json, .vercelignore   Vercel hosting settings
```
