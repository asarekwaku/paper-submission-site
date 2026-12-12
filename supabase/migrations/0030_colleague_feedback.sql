-- Website feedback: drop the "final eligibility" caveat.
update content_blocks set
  body_draft = 'Undergraduate, master''s and doctoral students may submit. Every contributed presentation must be delivered by a student. Faculty advisors and practitioners may appear as coauthors but do not present.',
  body_published = 'Undergraduate, master''s and doctoral students may submit. Every contributed presentation must be delivered by a student. Faculty advisors and practitioners may appear as coauthors but do not present.',
  published_at = now()
where key = 'eligibility';

