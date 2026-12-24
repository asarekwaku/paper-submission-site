// Posts emailed replies into the author questions chat.
// Resend receives mail for event_settings.chat_reply_domain and calls this
// webhook (event "email.received"). The database checks who may post.
//
// Secrets: RESEND_WEBHOOK_SECRET (whsec_...), and RESEND_INBOUND_KEY, a Resend key
// with full access (a sending-only key can't read incoming mail). If
// RESEND_INBOUND_KEY is not set, RESEND_API_KEY is used.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { addressOf, cleanReply, htmlToText, isAutomatic, verified } from "./reply.ts";

Deno.serve(async (req) => {
  const secret = Deno.env.get("RESEND_WEBHOOK_SECRET");
  const key = Deno.env.get("RESEND_INBOUND_KEY") || Deno.env.get("RESEND_API_KEY");
  if (!secret || !key) return Response.json({ configured: false }, { status: 503 });

  const raw = await req.text();
  if (!(await verified(secret, req.headers, raw))) return new Response("Bad signature", { status: 401 });
  const event = JSON.parse(raw);
  if (event.type !== "email.received") return Response.json({ result: "ignored" });

  // The part before the @ is the private token from the email we sent.
  const tokens = [...(event.data.to || []), ...(event.data.cc || []), ...(event.data.received_for || [])]
    .map((a: string) => addressOf(a).split("@")[0]).filter((t: string) => /^[0-9a-f]{32}$/.test(t));
  if (!tokens.length) return Response.json({ result: "unknown" });

  // The webhook has no message text, so fetch the email. Errors return 500 and Resend retries.
  const id = event.data.email_id;
  const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) { console.error("Resend", res.status, (await res.text()).slice(0, 300)); return new Response("Could not read the email", { status: 500 }); }
  const mail = await res.json();

  if (isAutomatic(mail.headers, mail.subject)) return Response.json({ result: "automatic" });
  if (mail.authentication?.dmarc === "fail") return Response.json({ result: "failed_authentication" });

  let body = cleanReply(mail.text?.trim() ? mail.text : htmlToText(mail.html || ""));
  const files = (mail.attachments || []).filter((a: { content_disposition?: string }) => a.content_disposition === "attachment").length;
  if (files) body += `\n\n[${files} attachment${files > 1 ? "s" : ""} not included]`;

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data, error } = await db.rpc("chat_receive_email", { p_token: tokens[0], p_from: addressOf(mail.from), p_body: body.slice(0, 4000), p_email_id: id });
  if (error) { console.error(error.message); return new Response("Could not save the reply", { status: 500 }); }
  return Response.json({ result: data });
});
