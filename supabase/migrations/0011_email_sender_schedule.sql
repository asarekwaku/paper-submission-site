-- Deliver queued emails every 10 minutes by calling the send-notifications
-- Edge Function from the database (no GitHub Actions secrets needed).
-- The function does nothing until RESEND_API_KEY and MAIL_FROM are set.
-- Safe to run more than once.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'send-notifications';
select cron.schedule('send-notifications', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://xccmwrplobfosteneqzx.supabase.co/functions/v1/send-notifications',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 60000)
$$);
