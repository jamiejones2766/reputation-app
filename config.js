// The settings the app needs. All of them are safe to publish.
// Supabase > Settings > API Keys: use the PUBLISHABLE key (starts sb_publishable_).
// Never put a key that starts sb_secret_ here, or anywhere in this repo.
const CONFIG = {
  supabaseUrl: "https://cubngafwzinexsuuehfu.supabase.co",   // like https://abcdefghijkl.supabase.co
  supabaseKey: "sb_publishable_i5ymaxJDN5mWzhQ5m77HwA_E52fsU8C",   // like sb_publishable_...
  // Readiness files made by Claude chat, one public file a day, for the coach's own training only. Never link anyone else's:
  // the files are public. The code is the start of the athlete's ID. A new address must also go in connect-src in index.html.
  readinessFeeds: { "dac988ef": "https://raw.githubusercontent.com/jamiejones2766/session/main/data/readiness/" },
};
