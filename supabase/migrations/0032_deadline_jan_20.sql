-- Abstract deadline moves to Wednesday, January 20, 2027, 11:59 p.m. ET (exclusive cutoff at midnight ET).
update event_settings set deadline = '2027-01-21 05:00:00+00',
  late_opens = case when late_opens = '2027-01-30 05:00:00+00' then '2027-01-21 05:00:00+00' else late_opens end
where id = 1;
update milestones set date_text = 'Wednesday, January 20, 2027, 11:59 p.m. ET' where label = 'Abstract deadline';
