// Delivers queued notification emails through Resend (free tier: 3,000/month).
// Called every few minutes by the GitHub Actions workflow
// .github/workflows/send-notifications.yml. Retries reuse the same
// notification row, so a student never receives duplicate decision emails.
//
// Secrets (supabase secrets set ...): RESEND_API_KEY, MAIL_FROM, CRON_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from "jsr:@supabase/supabase-js@2";

const MAX_ATTEMPTS = 5;

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET")) {
    return new Response("Forbidden", { status: 403 });
  }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: rows, error } = await db
    .from("notifications")
    .select("id, recipient, subject, body, attempts")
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
          Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Content-Type": "application/json",
          "Idempotency-Key": n.id, // safe retries
        },
        body: JSON.stringify({ from: Deno.env.get("MAIL_FROM"), to: [n.recipient], subject: n.subject, text: n.body }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
      await db.from("notifications").update({ state: "sent", sent_at: new Date().toISOString(), attempts: n.attempts + 1, last_error: null }).eq("id", n.id);
      sent++;
    } catch (e) {
      await db.from("notifications").update({ state: "failed", attempts: n.attempts + 1, last_error: String(e).slice(0, 500) }).eq("id", n.id);
      failed++;
    }
  }
  return Response.json({ sent, failed });
});
