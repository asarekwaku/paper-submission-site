-- Author questions: a chat between each signed-in author and the organizers.
-- Authors write from the floating chat button. Organizers answer in the staff
-- workspace (Questions tab) or by replying to the email.
--
-- Emails are queued once a minute by chat_flush(), so several quick messages
-- arrive as one email. Organizers get at most one email per author every 10
-- minutes, and authors are only emailed answers they haven't already read.
--
-- Email replies: every email carries a private reply address,
-- <token>@event_settings.chat_reply_domain. The chat-inbound Edge Function
-- receives the reply and calls chat_receive_email(). While chat_reply_domain is
-- empty, emails go out without a reply address and only link to the site.

alter table notifications add column if not exists reply_to text;
alter table event_settings add column if not exists chat_reply_domain text;

create table if not exists chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  last_from_staff boolean not null default false,
  handled_at timestamptz,        -- organizer marked the last message "no reply needed"
  author_read_at timestamptz,
  staff_mailed_at timestamptz
);
create table if not exists chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references chat_threads(id) on delete cascade,
  from_staff boolean not null,
  sender uuid references auth.users(id) on delete set null,
  body text not null check (length(body) between 1 and 4000),
  via text not null default 'site' check (via in ('site', 'email')),
  email_id text unique,          -- a redelivered email is stored once
  mailed boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists chat_messages_thread on chat_messages(thread_id, created_at);
create table if not exists chat_reply_keys (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  thread_id uuid not null references chat_threads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  as_staff boolean not null,
  unique (thread_id, user_id, as_staff)
);
-- No policies: these tables are reached only through the functions below.
alter table chat_threads enable row level security;
alter table chat_messages enable row level security;
alter table chat_reply_keys enable row level security;
revoke all on chat_threads, chat_messages, chat_reply_keys from anon, authenticated;

-- Internal: add one message and update the conversation.
create or replace function chat_add(p_thread uuid, p_sender uuid, p_staff boolean, p_body text, p_via text, p_email_id text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_body text := btrim(coalesce(p_body, ''), E' \t\r\n');
begin
  if v_body = '' then raise exception 'Write a message first.' using errcode = 'P0001'; end if;
  if length(v_body) > 4000 then raise exception 'Please keep it under 4,000 characters.' using errcode = 'P0001'; end if;
  perform 1 from chat_threads where id = p_thread for update;
  if not p_staff and (select count(*) from chat_messages m where m.thread_id = p_thread and not m.from_staff
                      and m.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'That is a lot of messages. Please try again in an hour.' using errcode = 'P0001'; end if;
  insert into chat_messages(thread_id, from_staff, sender, body, via, email_id)
  values (p_thread, p_staff, p_sender, v_body, p_via, p_email_id);
  update chat_threads set last_at = clock_timestamp(), last_from_staff = p_staff, handled_at = null,
    author_read_at = case when p_staff then author_read_at else clock_timestamp() end
  where id = p_thread;
  -- Once answered, the question no longer needs an email to organizers.
  if p_staff then update chat_messages set mailed = true where thread_id = p_thread and not from_staff and not mailed; end if;
end $$;

-- ── Author side ──
create or replace function my_chat() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'staff', m.from_staff, 'body', m.body, 'at', m.created_at) order by m.created_at)
      from chat_messages m join chat_threads t on t.id = m.thread_id where t.user_id = auth.uid()), '[]'),
    'unread', (select count(*) from chat_messages m join chat_threads t on t.id = m.thread_id
      where t.user_id = auth.uid() and m.from_staff and m.created_at > coalesce(t.author_read_at, '-infinity')))
$$;

create or replace function chat_ask(p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Log in to ask a question.' using errcode = 'P0001'; end if;
  insert into chat_threads(user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select id into v_id from chat_threads where user_id = auth.uid();
  perform chat_add(v_id, auth.uid(), false, p_body, 'site');
  return my_chat();
end $$;

create or replace function chat_mark_read() returns void
language sql security definer set search_path = public as $$
  update chat_threads set author_read_at = clock_timestamp() where user_id = auth.uid()
$$;

-- ── Organizer side ──
create or replace function admin_chats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Organizers only.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', nullif(btrim(p.display_name), ''), 'email', p.email, 'last_at', t.last_at,
      'waiting', not t.last_from_staff and t.handled_at is null,
      'last', (select left(m.body, 140) from chat_messages m where m.thread_id = t.id order by m.created_at desc limit 1))
      order by (not t.last_from_staff and t.handled_at is null) desc, t.last_at desc)
    from chat_threads t join profiles p on p.id = t.user_id
    where exists (select 1 from chat_messages m where m.thread_id = t.id)), '[]');
end $$;

create or replace function admin_chat(p_thread uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Organizers only.' using errcode = '42501'; end if;
  return (select jsonb_build_object(
      'id', t.id, 'name', nullif(btrim(p.display_name), ''), 'email', p.email,
      'waiting', not t.last_from_staff and t.handled_at is null,
      'papers', coalesce((select jsonb_agg(jsonb_build_object('ref', s.ref, 'title', v.title) order by s.ref)
        from submissions s join submission_versions v on v.submission_id = s.id and v.version = s.current_version
        where s.owner = t.user_id and s.ref is not null), '[]'),
      'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'staff', m.from_staff, 'body', m.body, 'at', m.created_at, 'via', m.via,
          'by', case when m.from_staff then coalesce((select coalesce(nullif(btrim(display_name), ''), email) from profiles where id = m.sender), 'Organizer') end)
        order by m.created_at) from chat_messages m where m.thread_id = t.id))
    from chat_threads t join profiles p on p.id = t.user_id where t.id = p_thread);
end $$;

create or replace function admin_chat_reply(p_thread uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Organizers only.' using errcode = '42501'; end if;
  if not exists (select 1 from chat_threads where id = p_thread) then raise exception 'This conversation no longer exists.' using errcode = 'P0001'; end if;
  perform chat_add(p_thread, auth.uid(), true, p_body, 'site');
  return admin_chat(p_thread);
end $$;

-- "No reply needed", for messages such as "Thank you!".
create or replace function admin_chat_handled(p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Organizers only.' using errcode = '42501'; end if;
  update chat_threads set handled_at = now() where id = p_thread and not last_from_staff;
  update chat_messages set mailed = true where thread_id = p_thread and not from_staff and not mailed;
  return admin_chat(p_thread);
end $$;

-- ── Emails ──
insert into email_templates(kind, label, sent_to, sort, subject, body, default_subject, default_body, vars)
select k, l, s, o, subj, b, subj, b, v from (values
  ('question_asked', 'Author asked a question', 'Organizers', 34,
   '[{short_name}] Question from {author}',
   E'{author} ({author_email}) asked:\n\n{question}\n\n{reply_line}',
   'author author_email question reply_line link name conference short_name site'),
  ('question_answered', 'Answer to an author''s question', 'Author', 35,
   '[{short_name}] Answer to your question',
   E'Dear {name},\n\n{answer}\n\nYour question:\n{question}\n\n{reply_line}\n\nBest regards,\n{short_name} Organizing Committee',
   'name answer question reply_line link conference short_name site'),
  ('question_reply_failed', 'Emailed reply could not be posted', 'Sender', 36,
   '[{short_name}] Your reply was not posted',
   E'Your emailed reply was not posted. {reason}\n\nPlease reply here instead: {link}',
   'reason link name conference short_name site')
) as x(k, l, s, o, subj, b, v)
on conflict (kind) do nothing;

-- Internal: fill in one of the templates above and queue it.
create or replace function chat_queue_email(p_kind text, p_thread uuid, p_user uuid, p_staff boolean, p_reply boolean, p_vars jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare t email_templates; e event_settings; p profiles; v_token text; v_to text; v_link text; v_vars jsonb;
begin
  select * into t from email_templates where kind = p_kind;
  select * into e from event_settings where id = 1;
  select * into p from profiles where id = p_user;
  if t.kind is null or coalesce(p.email, '') = '' then return; end if;
  if p_reply and coalesce(e.chat_reply_domain, '') ~ '^[A-Za-z0-9.-]+\.[A-Za-z]+$' then
    insert into chat_reply_keys(thread_id, user_id, as_staff) values (p_thread, p_user, p_staff)
      on conflict (thread_id, user_id, as_staff) do nothing;
    select token into v_token from chat_reply_keys where thread_id = p_thread and user_id = p_user and as_staff = p_staff;
    v_to := v_token || '@' || e.chat_reply_domain;
  end if;
  v_link := 'https://matc2027.com' || case when p_staff then '/staff/?tab=questions&q=' || p_thread else '/portal/?chat=1' end;
  v_vars := jsonb_build_object('conference', e.name, 'short_name', e.short_name, 'site', 'https://matc2027.com', 'link', v_link,
    'name', coalesce(nullif(btrim(p.display_name), ''), case when p_staff then 'colleague' else 'author' end),
    'reply_line', case when v_to is not null then 'Reply to this email, or answer here: ' else 'Reply here: ' end || v_link) || p_vars;
  insert into notifications(kind, entity_id, recipient, subject, body, reply_to)
  values (p_kind, p_thread, p.email, regexp_replace(render_email(t.subject, v_vars), '\s+', ' ', 'g'),
    case when v_to is not null then E'-- Write your reply above this line --\n\n' else '' end || render_email(t.body, v_vars), v_to);
end $$;

-- Runs every minute (cron): queue emails for messages not emailed yet.
create or replace function chat_flush() returns void
language plpgsql security definer set search_path = public as $$
declare t chat_threads; v_q text; v_a text; v_name text; v_email text; u uuid;
begin
  for t in select * from chat_threads c
           where exists (select 1 from chat_messages m where m.thread_id = c.id and not m.mailed)
           for update skip locked loop
    -- Question → every active organizer.
    if not t.last_from_staff and t.handled_at is null
       and coalesce(t.staff_mailed_at, '-infinity') < now() - interval '10 minutes' then
      select string_agg(body, E'\n\n' order by created_at) into v_q
        from chat_messages where thread_id = t.id and not from_staff and not mailed;
      if v_q is not null then
        select coalesce(nullif(btrim(display_name), ''), email), email into v_name, v_email from profiles where id = t.user_id;
        for u in select distinct r.user_id from user_roles r where r.role = 'admin' and r.active loop
          perform chat_queue_email('question_asked', t.id, u, true, true,
            jsonb_build_object('author', v_name, 'author_email', v_email, 'question', v_q));
        end loop;
        update chat_messages set mailed = true where thread_id = t.id and not from_staff and not mailed;
        update chat_threads set staff_mailed_at = now() where id = t.id;
      end if;
    end if;
    -- Answer → the author, unless they have already read it on the site.
    update chat_messages set mailed = true
      where thread_id = t.id and from_staff and not mailed and created_at <= coalesce(t.author_read_at, '-infinity');
    select string_agg(body, E'\n\n' order by created_at) into v_a
      from chat_messages where thread_id = t.id and from_staff and not mailed;
    if v_a is not null and not exists (select 1 from chat_messages
        where thread_id = t.id and from_staff and not mailed and created_at > now() - interval '45 seconds') then
      select body into v_q from chat_messages where thread_id = t.id and not from_staff order by created_at desc limit 1;
      perform chat_queue_email('question_answered', t.id, t.user_id, false, true,
        jsonb_build_object('answer', v_a, 'question', coalesce(v_q, '')));
      update chat_messages set mailed = true where thread_id = t.id and from_staff and not mailed;
    end if;
  end loop;
end $$;

-- Called by the chat-inbound Edge Function with a verified incoming email.
-- The token says who the email was sent to; the sender must be that same person.
create or replace function chat_receive_email(p_token text, p_from text, p_body text, p_email_id text)
returns text language plpgsql security definer set search_path = public as $$
declare k chat_reply_keys; v_email text;
begin
  select * into k from chat_reply_keys where token = lower(p_token);
  if k.token is null then return 'unknown'; end if;
  if exists (select 1 from chat_messages where email_id = p_email_id) then return 'duplicate'; end if;
  if k.as_staff and not exists (select 1 from user_roles where user_id = k.user_id and role = 'admin' and active) then return 'not_organizer'; end if;
  select email into v_email from profiles where id = k.user_id;
  if lower(btrim(p_from)) is distinct from lower(v_email) then
    perform chat_queue_email('question_reply_failed', k.thread_id, k.user_id, k.as_staff, false,
      jsonb_build_object('reason', 'It has to come from ' || v_email || '.'));
    return 'wrong_sender';
  end if;
  begin
    perform chat_add(k.thread_id, k.user_id, k.as_staff, p_body, 'email', p_email_id);
  exception
    when unique_violation then return 'duplicate';
    when raise_exception then
      perform chat_queue_email('question_reply_failed', k.thread_id, k.user_id, k.as_staff, false, jsonb_build_object('reason', sqlerrm));
      return 'rejected';
  end;
  return 'posted';
end $$;

revoke all on function chat_add(uuid, uuid, boolean, text, text, text), my_chat(), chat_ask(text), chat_mark_read(),
  admin_chats(), admin_chat(uuid), admin_chat_reply(uuid, text), admin_chat_handled(uuid),
  chat_queue_email(text, uuid, uuid, boolean, boolean, jsonb), chat_flush(), chat_receive_email(text, text, text, text)
  from public, anon, authenticated;
grant execute on function my_chat(), chat_ask(text), chat_mark_read(),
  admin_chats(), admin_chat(uuid), admin_chat_reply(uuid, text), admin_chat_handled(uuid) to authenticated;
grant execute on function chat_receive_email(text, text, text, text) to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'chat-emails';
select cron.schedule('chat-emails', '* * * * *', 'select public.chat_flush()');
