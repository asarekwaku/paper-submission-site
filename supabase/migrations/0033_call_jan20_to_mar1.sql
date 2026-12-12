-- Call for abstracts opens Wednesday, January 20, 2027; deadline Monday, March 1, 2027, 11:59 p.m. ET.
update event_settings set
  call_opens = '2027-01-20 05:00:00+00',
  deadline = '2027-03-02 05:00:00+00',
  late_opens = '2027-03-02 05:00:00+00',
  late_closes = '2027-03-09 05:00:00+00'
where id = 1;
update milestones set date_text = 'Wednesday, January 20, 2027' where label = 'Call for abstracts opens';
update milestones set date_text = 'Monday, March 1, 2027, 11:59 p.m. ET' where label = 'Abstract deadline';
