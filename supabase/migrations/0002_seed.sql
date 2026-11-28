-- Seed content from the organizers' working plan. Everything here is editable
-- in the staff workspace (Content tab) without a code deployment.

insert into tracks (id, name, summary, topics, sort) values
(1, 'AI, Data and Intelligent Transportation',
 'Data-driven and connected approaches to how transportation systems sense, predict and decide.',
 'Machine learning, computer vision, and trustworthy AI. Traffic prediction, digital twins, and predictive maintenance. Connected and automated vehicles, intelligent transportation systems (ITS), and vehicle-to-everything (V2X) communications. Transportation cybersecurity, data governance, and emerging computing. Remote monitoring, sensor data quality, and decision support.', 1),
(2, 'Traffic Operations, Safety and Mobility',
 'How people and vehicles move safely, reliably and equitably through the network.',
 'Signal control, congestion, and crash analysis. Surrogate safety measures, Safe System approaches, and work-zone safety. Pedestrian and cyclist safety, transit reliability, and multimodal systems. Travel behavior, first- and last-mile access, rural mobility, and accessibility. Equity, transportation planning, policy, economics, and finance.', 2),
(3, 'Materials, Pavements and Infrastructure Resilience',
 'The physical assets of transportation: what they are made of, how they perform and how they recover.',
 'Recycled asphalt, low-carbon concrete, alternative binders, and durability. Pavement mechanics, maintenance, and life-cycle assessment. Emerging contaminants, sensors, remote sensing, and LiDAR. Nondestructive testing, condition monitoring, asset management, and bridges. Transportation geotechnics, drainage, and subgrade stability. Climate resilience, flooding, heat, wildfire, and slope hazards. Emergency response and infrastructure recovery.', 3),
(4, 'Rail, Freight, Electrification and Emerging Mobility',
 'Moving goods and people by rail, port, air and electric fleets, and the energy systems behind them.',
 'Track and ballast performance, track geometry, and autonomous rail inspection. Passenger rail, shared corridors, rail worker protection, and rail capacity. Freight logistics, ports, supply chains, and intermodal connections. EV charging location and reliability, electric buses and trucks, and grid interactions. Battery safety, resilient traction power, and shared mobility. Aviation and airport applications. Pipelines, energy, and utility corridors.', 4)
on conflict (id) do nothing;

insert into milestones (label, date_text, sort, emphasis) values
('Call for abstracts opens', 'Monday, December 7, 2026', 1, false),
('Abstract deadline', 'Friday, January 29, 2027, 11:59 p.m. ET', 2, true),
('Review period', 'February 1–12, 2027', 3, false),
('Decisions released and registration opens', 'Friday, February 19, 2027', 4, true),
('Presenter confirmation and registration due', 'Friday, March 12, 2027', 5, false),
('Final program published', 'Monday, March 22, 2027', 6, false),
('Slides and poster PDFs due', 'Wednesday, March 24, 2027', 7, false),
('Conference', 'Friday–Saturday, April 2–3, 2027', 8, true);

insert into content_blocks (key, title, body_draft, body_published, published_at) values
('home_intro', 'About the conference',
 'A two-day regional conference where students present transportation research to peers, faculty and practitioners. Friday opens with registration and welcome activities; Saturday is dedicated to keynotes, student oral talks and poster sessions.',
 'A two-day regional conference where students present transportation research to peers, faculty and practitioners. Friday opens with registration and welcome activities; Saturday is dedicated to keynotes, student oral talks and poster sessions.', now()),
('eligibility', 'Who can submit',
 'Undergraduate, master''s and doctoral students may submit. Every contributed presentation must be delivered by a student. Faculty advisors and practitioners may appear as coauthors but do not present. Final eligibility by degree level and university is subject to committee approval.',
 'Undergraduate, master''s and doctoral students may submit. Every contributed presentation must be delivered by a student. Faculty advisors and practitioners may appear as coauthors but do not present. Final eligibility by degree level and university is subject to committee approval.', now()),
('review_process', 'How abstracts are reviewed',
 'Each abstract is routed to a reviewer in its primary track and scored from 1 to 5 on relevance, problem and objective, method, findings and research readiness, and clarity. The Chief Editor approves every decision before it is released. Authors do not choose oral or poster format; the committee assigns the format after review, and a poster is a full presentation opportunity, not a lower tier.',
 'Each abstract is routed to a reviewer in its primary track and scored from 1 to 5 on relevance, problem and objective, method, findings and research readiness, and clarity. The Chief Editor approves every decision before it is released. Authors do not choose oral or poster format; the committee assigns the format after review, and a poster is a full presentation opportunity, not a lower tier.', now()),
('venue_info', 'Getting here',
 'Room assignments, parking, directions and accessibility information will be posted here once confirmed.',
 'Room assignments, parking, directions and accessibility information will be posted here once confirmed.', now()),
('presenter_info', 'Presenter materials',
 'Confirmation deadline, registration link and materials instructions will be posted here once approved.',
 'Confirmation deadline, registration link and materials instructions will be posted here once approved.', now())
on conflict (key) do nothing;

insert into sessions (day, title, session_type, notes, sort, published) values
('2027-04-02', 'Registration and check-in', 'registration', 'Badge pickup and conference materials.', 1, true),
('2027-04-02', 'Welcome and opening remarks', 'ceremony', 'Department and organizing committee.', 2, true),
('2027-04-02', 'Opening activities', 'general', 'Details to be announced after committee approval.', 3, true),
('2027-04-03', 'Keynote presentations', 'keynote', 'Research and industry keynotes.', 1, true),
('2027-04-03', 'Student oral presentations', 'oral', 'Track sessions: 12-minute talks plus 3 minutes for questions.', 2, true),
('2027-04-03', 'Poster session', 'poster', 'Student research posters.', 3, true),
('2027-04-03', 'Closing remarks', 'ceremony', null, 4, true);
