// Fallback content, shown when the database is not yet connected.
// Mirrors supabase/migrations/0002_seed.sql. Once connected, everything is
// loaded from the database and edited in the staff workspace.

export const SETTINGS = {
  name: "Mid-Atlantic Student Transportation Conference 2027",
  short_name: "MASTC 2027",
  venue: "James Clark Building, Zupnik Hall",
  venue_detail: "University of Maryland, College Park",
  day1: "2027-04-16",
  day2: "2027-04-17",
  call_opens: "2026-12-07T05:00:00Z",
  deadline: "2027-01-30T05:00:00Z",
  late_enabled: false,
  late_opens: "2027-01-30T05:00:00Z",
  late_closes: "2027-02-13T05:00:00Z",
  decisions_release_at: "2027-02-19T14:00:00Z",
  confirm_deadline: "2027-03-13T05:00:00Z",
  word_limit: 300,
  registration_url: null,
  materials_url: null,
  mailbox: null,
  accessibility_contact: null,
  topics_pdf_url: null,
};

export const TRACKS = [
  { id: 1, name: "AI, Data and Intelligent Transportation",
    summary: "Data-driven and connected approaches to how transportation systems sense, predict and decide.",
    topics: "Machine learning, computer vision, and trustworthy AI. Traffic prediction, digital twins, and predictive maintenance. Connected and automated vehicles, intelligent transportation systems (ITS), and vehicle-to-everything (V2X) communications. Transportation cybersecurity, data governance, and emerging computing. Remote monitoring, sensor data quality, and decision support." },
  { id: 2, name: "Traffic Operations, Safety and Mobility",
    summary: "How people and vehicles move safely, reliably and equitably through the network.",
    topics: "Signal control, congestion, and crash analysis. Surrogate safety measures, Safe System approaches, and work-zone safety. Pedestrian and cyclist safety, transit reliability, and multimodal systems. Travel behavior, first- and last-mile access, rural mobility, and accessibility. Equity, transportation planning, policy, economics, and finance." },
  { id: 3, name: "Materials, Pavements and Infrastructure Resilience",
    summary: "The physical assets of transportation: what they are made of, how they perform and how they recover.",
    topics: "Recycled asphalt, low-carbon concrete, alternative binders, and durability. Pavement mechanics, maintenance, and life-cycle assessment. Emerging contaminants, sensors, remote sensing, and LiDAR. Nondestructive testing, condition monitoring, asset management, and bridges. Transportation geotechnics, drainage, and subgrade stability. Climate resilience, flooding, heat, wildfire, and slope hazards. Emergency response and infrastructure recovery." },
  { id: 4, name: "Rail, Freight, Electrification and Emerging Mobility",
    summary: "Moving goods and people by rail, port, air and electric fleets, and the energy systems behind them.",
    topics: "Track and ballast performance, track geometry, and autonomous rail inspection. Passenger rail, shared corridors, rail worker protection, and rail capacity. Freight logistics, ports, supply chains, and intermodal connections. EV charging location and reliability, electric buses and trucks, and grid interactions. Battery safety, resilient traction power, and shared mobility. Aviation and airport applications. Pipelines, energy, and utility corridors." },
];

export const MILESTONES = [
  { label: "Call for abstracts opens", date_text: "Monday, December 7, 2026" },
  { label: "Abstract deadline", date_text: "Friday, January 29, 2027, 11:59 p.m. ET", emphasis: true },
  { label: "Review period", date_text: "February 1–12, 2027" },
  { label: "Decisions released and registration opens", date_text: "Friday, February 19, 2027", emphasis: true },
  { label: "Presenter confirmation and registration due", date_text: "Friday, March 12, 2027" },
  { label: "Final program published", date_text: "Monday, March 22, 2027" },
  { label: "Slides and poster PDFs due", date_text: "Wednesday, March 24, 2027" },
  { label: "Conference", date_text: "Friday–Saturday, April 16–17, 2027", emphasis: true },
];

export const CONTENT = {
  home_intro: "A two-day regional conference where students present transportation research to peers, faculty and practitioners. Friday opens with registration and welcome activities; Saturday is dedicated to keynotes, student oral talks and poster sessions.",
  eligibility: "Undergraduate, master's and doctoral students may submit. Every contributed presentation must be delivered by a student. Faculty advisors and practitioners may appear as coauthors but do not present. Final eligibility by degree level and university is subject to committee approval.",
  review_process: "Each abstract is routed to a reviewer in its primary track and scored from 1 to 5 on relevance, problem and objective, method, findings and research readiness, and clarity. The Chief Editor approves every decision before it is released. Authors do not choose oral or poster format; the committee assigns the format after review, and a poster is a full presentation opportunity, not a lower tier.",
  venue_info: "Room assignments, parking, directions and accessibility information will be posted here once confirmed.",
  presenter_info: "Confirmation deadline, registration link and materials instructions will be posted here once approved.",
};

export const SESSIONS = [
  { day: "2027-04-16", title: "Registration and check-in", session_type: "registration", notes: "Badge pickup and conference materials." },
  { day: "2027-04-16", title: "Welcome and opening remarks", session_type: "ceremony", notes: "Department and organizing committee." },
  { day: "2027-04-16", title: "Opening activities", session_type: "general", notes: "Details to be announced after committee approval." },
  { day: "2027-04-17", title: "Keynote presentations", session_type: "keynote", notes: "Research and industry keynotes." },
  { day: "2027-04-17", title: "Student oral presentations", session_type: "oral", notes: "Track sessions: 12-minute talks plus 3 minutes for questions." },
  { day: "2027-04-17", title: "Poster session", session_type: "poster", notes: "Student research posters." },
  { day: "2027-04-17", title: "Closing remarks", session_type: "ceremony" },
];

export const SPEAKERS = [];
