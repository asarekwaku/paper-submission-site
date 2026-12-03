-- Venue is Zupnik Hall in the James Clark Building (applied to the live project 2026-12-03).
update event_settings set venue = 'James Clark Building, Zupnik Hall' where venue = 'James Clark Auditorium';
alter table event_settings alter column venue set default 'James Clark Building, Zupnik Hall';
