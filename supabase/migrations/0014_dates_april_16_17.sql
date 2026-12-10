-- Conference moves to Friday–Saturday, April 16–17, 2027 (was April 2–3).
update event_settings set day1 = '2027-04-16', day2 = '2027-04-17'
 where day1 = '2027-04-02' and day2 = '2027-04-03';
alter table event_settings alter column day1 set default '2027-04-16';
alter table event_settings alter column day2 set default '2027-04-17';

update milestones set date_text = 'Friday–Saturday, April 16–17, 2027'
 where date_text = 'Friday–Saturday, April 2–3, 2027';

update sessions set day = '2027-04-16' where day = '2027-04-02';
update sessions set day = '2027-04-17' where day = '2027-04-03';
