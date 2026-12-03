// Supabase project for MASTC 2027 (Project Settings → API).
// The anon key is designed to be public: every table is protected by
// row-level security, and all writes go through checked database functions.
export const SUPABASE_URL = "https://xccmwrplobfosteneqzx.supabase.co";
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhjY213cnBsb2Jmb3N0ZW5lcXp4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4ODAzMzUsImV4cCI6MjExMTQ1NjMzNX0.HnwaiUSY-1A4R69_mP4x8Cwi2DM-BEuc7wEFFIQ4XzQ";

// Google sign-in (Google Cloud -> Google Auth Platform -> Clients). Public by design.
// When set, the Google button signs in on this site itself, so Google's screen
// names this site rather than the Supabase address. Leave empty to use the
// Supabase redirect instead.
export const GOOGLE_CLIENT_ID = "432005055537-j9ffsupblft1ean2sk1kdo9tc7d11882.apps.googleusercontent.com";
