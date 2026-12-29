/* The private link between the coach calendar and Google Calendar. Runs on Supabase, not in the page.
   Google keeps the only copy: nothing from the calendar is stored in the app's database.

   Only the coach can use it. It can read the whole calendar, but it only ever changes coaching entries:
   ones whose title starts with "PT", "Gym coaching" or "Event:". Anything else is refused here, whatever the page asks.

   Two secrets, set in Supabase > Edge Functions > Secrets. Never put either in this repo:
   GOOGLE_SERVICE_ACCOUNT  the whole key file from Google
   COACH_CALENDAR_ID       the calendar's ID, from its settings in Google Calendar */

const SITE = "https://app.reputationcoaching.co.uk";
const ZONE = "Europe/London";
const COACHING = /^\s*(PT\b|Gym coaching\b|Event:)/i;
const HEADERS = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Content-Type": "application/json", "Cache-Control": "no-store", "X-Link-Version": "2" };

const stop = (status, code) => Object.assign(new Error(code), { status, code });
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });

/* ---------- Who's asking ---------- */

// Supabase checks the login, then the database's own security rules say what role they have
async function mustBeCoach(req) {
  const url = Deno.env.get("SUPABASE_URL"), login = req.headers.get("authorization") || "", apikey = req.headers.get("apikey") || "";
  if (!/^Bearer ./.test(login) || !apikey) throw stop(401, "login");
  const headers = { Authorization: login, apikey };
  const who = await fetch(url + "/auth/v1/user", { headers });
  if (!who.ok) throw stop(401, "login");
  const { id } = await who.json();
  if (!/^[0-9a-f-]{36}$/.test(id || "")) throw stop(401, "login");
  const found = await fetch(`${url}/rest/v1/profiles?select=role&id=eq.${id}`, { headers });
  if (!found.ok) throw stop(503, "check");
  const rows = await found.json();
  if (!(rows.length === 1 && rows[0].role === "coach")) throw stop(403, "denied");
}

/* ---------- Google ---------- */

const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const words = o => b64(new TextEncoder().encode(JSON.stringify(o)));
let pass = { token: "", until: 0 };

// Swap the key for a pass that lasts an hour
async function googlePass() {
  if (pass.until > Date.now() + 60000) return pass.token;
  let key;
  try { key = JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT") || ""); } catch { throw stop(503, "setup"); }
  if (!key.private_key || !key.client_email || !Deno.env.get("COACH_CALENDAR_ID")) throw stop(503, "setup");
  const now = Math.floor(Date.now() / 1000), aud = "https://oauth2.googleapis.com/token";
  const text = words({ alg: "RS256", typ: "JWT" }) + "." + words({ iss: key.client_email, scope: "https://www.googleapis.com/auth/calendar.events", aud, iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(key.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
  const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const signer = await crypto.subtle.importKey("pkcs8", der, rsa, false, ["sign"]);
  const signed = text + "." + b64(await crypto.subtle.sign(rsa.name, signer, new TextEncoder().encode(text)));
  const r = await fetch(aud, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signed }) });
  if (!r.ok) throw stop(503, "setup");
  const got = await r.json();
  pass = { token: got.access_token, until: Date.now() + got.expires_in * 1000 };
  return pass.token;
}

async function google(method, path, body, etag) {
  const base = "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(Deno.env.get("COACH_CALENDAR_ID") || "") + "/events";
  const headers = { Authorization: "Bearer " + await googlePass() };
  if (body) headers["Content-Type"] = "application/json";
  if (etag) headers["If-Match"] = etag;                       // refuse if it has changed since the page read it
  const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (r.ok) return r.status === 204 ? null : await r.json();
  if (r.status === 412) throw stop(409, "changed");
  if (r.status === 404 || r.status === 410) throw stop(404, path.startsWith("?") ? "setup" : "gone");
  if (r.status === 409) throw stop(409, "exists");
  if (r.status === 403 && method !== "GET") throw stop(503, "readonly");
  throw stop(502, "google");
}

/* ---------- What the page can ask for ---------- */

const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/, ID = /^[a-z0-9_]{5,1024}$/i;
const realDay = s => typeof s === "string" && DAY.test(s) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const plus = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const safe = f => { try { return f(); } catch { return false; } };

// Only what the page needs. Descriptions, guests and so on stay in Google.
const small = e => ({ id: e.id, etag: e.etag, title: e.summary || "(No title)", place: e.location || "", allDay: !!e.start.date,
  start: (e.start.date || e.start.dateTime).slice(0, 16), end: (e.end.date || e.end.dateTime).slice(0, 16),
  weekly: !!e.recurringEventId, coaching: COACHING.test(e.summary || "") });

async function list({ from, to }) {
  if (!safe(() => realDay(from) && realDay(to)) || !(from <= to) || plus(from, 62) < to) throw stop(400, "bad");
  const items = [];
  let page = "";
  do {
    const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: "250", timeZone: ZONE, timeMin: plus(from, -1) + "T00:00:00Z", timeMax: plus(to, 2) + "T00:00:00Z",
      fields: "nextPageToken,items(id,etag,status,summary,location,start,end,recurringEventId)" });
    if (page) q.set("pageToken", page);
    const got = await google("GET", "?" + q);
    items.push(...(got.items || []));
    page = got.nextPageToken || "";
  } while (page);
  return { items: items.filter(e => e.status !== "cancelled" && e.start && e.end).map(small) };
}

const coachingEntry = async id => {
  if (typeof id !== "string" || !ID.test(id)) throw stop(400, "bad");
  const e = await google("GET", "/" + id);
  if (e.status === "cancelled") throw stop(404, "gone");
  if (!COACHING.test(e.summary || "")) throw stop(403, "home");
  return e;
};

async function save({ id, etag, isNew, title, place, day, start, end, weekly, until }) {
  const timed = !!(start || end), name = String(title || "").trim().replace(/\s+/g, " "), where = String(place || "").trim().replace(/\s+/g, " ");
  if (!COACHING.test(name) || name.length > 120 || where.length > 120 || !safe(() => realDay(day))) throw stop(400, "bad");
  if (timed && !(TIME.test(start) && TIME.test(end) && start < end)) throw stop(400, "bad");
  const at = time => timed ? { dateTime: day + "T" + time + ":00", timeZone: ZONE, date: null } : null;
  const body = { summary: name, location: where, start: at(start) || { date: day, dateTime: null, timeZone: null }, end: at(end) || { date: plus(day, 1), dateTime: null, timeZone: null } };
  if (isNew) {
    if (!/^[0-9a-f]{32}$/.test(id || "")) throw stop(400, "bad");
    if (weekly) {
      if (until && !safe(() => realDay(until) && until >= day)) throw stop(400, "bad");
      const last = until ? ";UNTIL=" + until.replace(/-/g, "") + (timed ? "T235959Z" : "") : "";   // the until day counts
      body.recurrence = ["RRULE:FREQ=WEEKLY" + last];
    }
    // The page picks the ID, so trying again after a dropped signal can't add it twice
    try { return { item: small(await google("POST", "?sendUpdates=none", { id, ...body })) }; }
    catch (e) { if (e.code === "exists") return { item: small(await coachingEntry(id)) }; throw e; }
  }
  await coachingEntry(id);
  if (!etag) throw stop(400, "bad");
  return { item: small(await google("PATCH", "/" + id + "?sendUpdates=none", body, String(etag))) };
}

async function remove({ id, etag, later }) {
  const e = await coachingEntry(id);
  if (!later || !e.recurringEventId) {
    if (!etag) throw stop(400, "bad");
    await google("DELETE", "/" + id + "?sendUpdates=none", null, String(etag));
    return { ok: true };
  }
  // "This and later": end the repeat just before this one
  const all = await coachingEntry(e.recurringEventId), was = e.originalStartTime, first = all.start;
  const at = Date.parse(was.dateTime || was.date + "T00:00:00Z");
  if (at <= Date.parse(first.dateTime || first.date + "T00:00:00Z")) { await google("DELETE", "/" + all.id + "?sendUpdates=none", null, all.etag); return { ok: true }; }
  const until = was.date ? plus(was.date, -1).replace(/-/g, "") : new Date(at - 1000).toISOString().replace(/[-:]|\.\d+/g, "");
  const recurrence = (all.recurrence || []).map(r => r.startsWith("RRULE:") ? r.replace(/;(UNTIL|COUNT)=[^;]*/g, "") + ";UNTIL=" + until : r);
  await google("PATCH", "/" + all.id + "?sendUpdates=none", { recurrence }, all.etag);
  return { ok: true };
}

const JOBS = { list, save, remove };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  try {
    if (req.method !== "POST") throw stop(405, "bad");
    await mustBeCoach(req);
    const ask = await req.json().catch(() => null);
    if (!ask || !Object.hasOwn(JOBS, ask.job)) throw stop(400, "bad");
    return reply(200, await JOBS[ask.job](ask));
  } catch (e) {
    if (!e.code || !e.status) console.error("coach-calendar:", e.message);
    return reply(e.status || 500, { error: e.status ? e.code : "other" });
  }
});
