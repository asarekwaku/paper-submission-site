// Delivers queued notification emails through Resend (free tier: 3,000/month).
// Called every 10 minutes by a Supabase cron job (migration 0011), and can also be
// called by the GitHub Actions workflow .github/workflows/send-notifications.yml.
// Retries reuse the same notification row, so a student never receives duplicate emails.
//
// Secrets (Edge Functions -> Secrets): RESEND_API_KEY, MAIL_FROM, optional CRON_SECRET.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
// Calling it only delivers mail that is already queued, so when CRON_SECRET is not
// set the endpoint is open; when it is set, callers must send it as x-cron-secret.
import { createClient } from "jsr:@supabase/supabase-js@2";

const MAX_ATTEMPTS = 5;

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (secret && req.headers.get("x-cron-secret") !== secret) {
    return new Response("Forbidden", { status: 403 });
  }
  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("MAIL_FROM");
  // Not set up yet: leave the queue untouched so no retries are used up.
  if (!key || !from) return Response.json({ configured: false, sent: 0 }, { status: 503 });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: rows, error } = await db
    .from("notifications")
    .select("id, recipient, subject, body, attempts, reply_to")
    .or(`state.eq.queued,and(state.eq.failed,attempts.lt.${MAX_ATTEMPTS})`)
    .order("created_at")
    .limit(40);
  if (error) return new Response(error.message, { status: 500 });

  let sent = 0, failed = 0;
  for (const n of rows ?? []) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "Idempotency-Key": n.id, // safe retries
        },
        body: JSON.stringify({ from, to: [n.recipient], subject: n.subject, text: n.body, ...(n.reply_to ? { reply_to: n.reply_to } : {}) }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
      await db.from("notifications").update({ state: "sent", sent_at: new Date().toISOString(), attempts: n.attempts + 1, last_error: null }).eq("id", n.id);
      sent++;
    } catch (e) {
      await db.from("notifications").update({ state: "failed", attempts: n.attempts + 1, last_error: String(e).slice(0, 500) }).eq("id", n.id);
      failed++;
    }
  }
  return Response.json({ configured: true, sent, failed });
});
