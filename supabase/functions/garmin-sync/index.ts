/* Fetches new nights from athletedata for the Readiness tab. Runs on Supabase, not in the page.
   The database rings it on a timer (see garmin-sync.sql) with a one-use ticket. Nobody else can start it.

   It only ever reads from athletedata: the two tools in READS. It has no powerful database key either. The ticket lets it
   see who to ask about and save their nights, for ten minutes, and the database checks everyone has agreed.

   One secret, set in Supabase > Edge Functions > Secrets. Never put it in this repo:
   ATHLETEDATA_KEY  the key from the athletedata coach dashboard */

const MCP = "https://teams-mcp.athletedata.health/mcp";
const READS = ["team_list_athletes", "team_athlete_metrics"];
const PAGES = 4;                          // a long gap comes back in parts

const fail = code => Object.assign(new Error(code), { code });
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/* ---------- The app's database ---------- */

async function database(name, args, apikey) {
  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/" + name, { method: "POST", signal: AbortSignal.timeout(20000),
    headers: { apikey, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) throw fail(r.status < 500 ? "ticket" : "database");
  return r.json();
}

/* ---------- athletedata ---------- */

function connect(key) {
  let session = "", version = "", id = 0;
  async function send(method, params, notice) {
    const mine = notice ? undefined : ++id;
    const headers = { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (session) headers["Mcp-Session-Id"] = session;
    if (version) headers["MCP-Protocol-Version"] = version;
    let r;
    try { r = await fetch(MCP, { method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(30000), body: JSON.stringify({ jsonrpc: "2.0", id: mine, method, params }) }); }
    catch { throw fail("athletedata-unreachable"); }
    if (r.status === 401 || r.status === 403) throw fail("athletedata-key");
    if (r.status === 429) throw fail("athletedata-busy");
    if (!r.ok) throw fail("athletedata-" + r.status);
    session = r.headers.get("mcp-session-id") || session;
    const text = await r.text();
    if (notice) return null;
    // The answer is either plain JSON or a stream of "data:" lines
    const found = (/event-stream/.test(r.headers.get("content-type") || "")
      ? text.split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trim()).join("\n")) : [text])
      .flatMap(t => { try { return [JSON.parse(t)]; } catch { return []; } }).flat().find(m => m && m.id === mine);
    if (!found || found.error) throw fail("athletedata-answer");
    return found.result;
  }
  return {
    async open() {
      const hello = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "coaching-app", version: "1" } });
      version = hello.protocolVersion || "";
      await send("notifications/initialized", {}, true);
    },
    async read(name, args) {
      if (!READS.includes(name)) throw fail("not-a-read");
      const got = await send("tools/call", { name, arguments: args });
      if (got.isError) throw fail("athletedata-refused");
      if (got.structuredContent) return got.structuredContent;
      try { return JSON.parse((got.content || []).find(c => c.type === "text").text); } catch { throw fail("athletedata-answer"); }
    }
  };
}

const lower = t => String(t || "").trim().toLowerCase();
// Garmin's own numbers only, and only if they make sense. Anything else is left empty
const pick = (row, k, source, lo, hi) => row[source] === "garmin" && typeof row[k] === "number" && row[k] >= lo && row[k] <= hi ? Math.round(row[k]) : null;

async function nightsFor(link, who, roster) {
  // athletedata matches names loosely, so make sure it's exactly this person, both before and after asking
  const them = roster.filter(a => lower(a.email) === lower(who.email));
  if (them.length !== 1) throw fail("not-on-team");
  const names = [lower(them[0].email), lower(them[0].name)].filter(Boolean), nights = new Map();
  let cursor;
  for (let i = 0; i < PAGES; i++) {
    const got = await link.read("team_athlete_metrics", { athlete: them[0].email, start: who.since, end: who.today, ...(cursor ? { cursor } : {}) });
    if (!names.includes(lower(got.athlete)) || !Array.isArray(got.rows)) throw fail("wrong-person");
    for (const row of got.rows) {
      if (!/^\d{4}-\d\d-\d\d$/.test(row.date) || row.date < who.since || row.date > who.today) continue;
      const n = { athlete_id: who.id, day: row.date, sleep_min: pick(row, "sleepDurationMin", "sleepSource", 0, 1440), sleep_score: pick(row, "sleepScore", "sleepScoreSource", 0, 100),
        rhr: pick(row, "restingHr", "restingHrSource", 20, 150), hrv: pick(row, "hrv", "hrvSource", 1, 400) };
      if (n.sleep_min != null || n.rhr != null || n.hrv != null) nights.set(n.day, n);
    }
    cursor = got.next_cursor;
    if (!cursor) break;
  }
  return [...nights.values()];
}

/* ---------- The job ---------- */

Deno.serve(async req => {
  const apikey = req.headers.get("apikey") || "";
  let ticket = "";
  try {
    if (req.method !== "POST") return reply(405, { error: "bad" });
    ticket = String(((await req.json().catch(() => null)) || {}).ticket || "");
    if (!/^[0-9a-f-]{36}$/.test(ticket) || !apikey) return reply(401, { error: "ticket" });
    const people = await database("garmin_targets", { ticket }, apikey);       // refuses a used, old or made-up ticket
    const nights = [], problems = [];
    if (people.length) try {
      const key = (Deno.env.get("ATHLETEDATA_KEY") || "").trim();
      if (!key) throw fail("no-key");
      const link = connect(key);
      await link.open();
      const roster = (await link.read("team_list_athletes", {})).athletes || [];
      for (const who of people) try { nights.push(...await nightsFor(link, who, roster)); } catch (e) { problems.push(e.code || "other"); }
    } catch (e) { problems.push(e.code || "other"); }
    // Only counts and problem codes are kept. Never names or numbers
    const saved = await database("garmin_save", { ticket, nights, asked: people.length, problems: [...new Set(problems)].join(", ") }, apikey);
    return reply(200, { asked: people.length, saved, problems });
  } catch (e) {
    console.error("garmin-sync:", e.code || "other");
    return reply(e.code === "ticket" ? 401 : 500, { error: e.code || "other" });
  }
});
