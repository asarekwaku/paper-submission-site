-- Later dates follow the March 1 deadline.
update event_settings set
  review_due = '2027-03-12', late_review_due = '2027-03-16',
  decisions_release_at = '2027-03-19 14:00:00+00',
  confirm_deadline = '2027-03-27 04:00:00+00'
where id = 1;
update milestones set date_text = 'March 2–12, 2027' where label = 'Review period';
update milestones set date_text = 'Friday, March 19, 2027' where label = 'Decisions released and registration opens';
update milestones set date_text = 'Friday, March 26, 2027' where label = 'Presenter confirmation and registration due';
update milestones set date_text = 'Monday, April 5, 2027' where label = 'Final program published';
update milestones set date_text = 'Wednesday, April 7, 2027' where label = 'Slides and poster PDFs due';
