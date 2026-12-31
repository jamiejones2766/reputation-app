/* Everything that talks to Supabase lives in this file.
   The rest of the app only uses the functions on Data. */

const Data = (() => {
  const BUCKET = "form-videos";
  const MAX_MB = 50;                         // Supabase free plan limit per file
  const client = CONFIG.supabaseUrl && CONFIG.supabaseKey
    ? supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      })
    : null;

  // Give up on a request after 20 seconds, so "Saving…" never hangs on bad signal
  const limit = () => { const c = new AbortController(); setTimeout(() => c.abort(), 20000); return c.signal; };

  // Supabase returns {data, error}. Turn errors into exceptions with a simple kind:
  // offline, denied, loggedout or other
  function check({ data, error, status }) {
    if (!error) return data;
    const e = new Error(error.message || "Something went wrong");
    if (error.code === "42501" || status === 403) e.kind = "denied";
    else if (status === 401 || error.code === "PGRST301") e.kind = "loggedout";
    else if (!status || /fetch|network|abort|load failed/i.test(error.message)) e.kind = "offline";
    else e.kind = "other";
    throw e;
  }

  // The app's log shape <-> a row in the logs table
  const toRow = d => ({ sid: d.sid, week: d.week, title: d.title, weights: d.weights, effort: d.effort, niggle: d.niggle,
    notes: d.notes, score: d.score ?? null, saved_at: new Date(d.savedAt).toISOString() });
  const toLog = r => ({ sid: r.sid, week: r.week, title: r.title, weights: r.weights || {}, effort: r.effort, niggle: r.niggle,
    notes: r.notes || "", ...(r.score == null ? {} : { score: r.score }), clips: r.clips || [], savedAt: r.saved_at ? Date.parse(r.saved_at) : null });
  const LOG_COLS = "sid,week,title,weights,effort,niggle,notes,score,clips,saved_at";
  const KEY = "athlete_id,plan_id,sid";

  /* ---------- Login ---------- */

  // The logged-in user's id, null if logged out. Throws "offline" if it can't tell.
  async function userId() {
    const { data, error } = await client.auth.getSession();
    if (error && error.name === "AuthRetryableFetchError") throw Object.assign(new Error("No connection"), { kind: "offline" });
    return data.session ? data.session.user.id : null;
  }
  async function sendCode(email) {
    const { error } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) throw error;
  }
  async function verifyCode(email, token) {
    const { error } = await client.auth.verifyOtp({ email, token, type: "email" });
    if (error) throw error;
  }
  const logOut = () => client.auth.signOut({ scope: "local" });
  const onLoggedOut = fn => client.auth.onAuthStateChange(event => { if (event === "SIGNED_OUT") setTimeout(fn, 0); });

  /* ---------- People and plans ---------- */

  // check_ins is asked for separately, so the app still opens before supabase/check-ins.sql has been run. Until then it's off for everyone
  const PROFILE_COLS = "id,name,role,consent_at,garmin_consent_at,sees_readiness,coach_readiness";
  async function withCheckIns(ask) {
    try { return check(await ask(PROFILE_COLS + ",check_ins")); }
    catch (e) { if (!/check_ins/.test(e.message) || !/schema cache|does not exist/i.test(e.message)) throw e; }
    return check(await ask(PROFILE_COLS));
  }
  const profile = id => withCheckIns(cols => client.from("profiles").select(cols).eq("id", id).abortSignal(limit()).maybeSingle());
  const giveConsent = async () => check(await client.rpc("give_consent").abortSignal(limit()));
  // The date they agreed to Garmin data being used, or null if they said no
  const setGarmin = async agree => check(await client.rpc("set_garmin_consent", { agree }).abortSignal(limit()));
  const plans = async athleteId => check(await client.from("plans").select("id,block,start_date,data,settings").eq("athlete_id", athleteId).order("start_date").abortSignal(limit()));

  // Coach only: save a changed plan, and the version before the last change (for undo)
  const changePlan = async (id, was, now) => check(await client.rpc("change_plan", { target_plan: id, plan_was: was, plan_now: now }).abortSignal(limit()));
  const lastPlan = async id => check(await client.from("plan_history").select("data,replaced_at").eq("plan_id", id).order("id", { ascending: false }).limit(1).abortSignal(limit()).maybeSingle());

  // Coach only: every athlete, each with their most recent log
  async function athletes() {
    const people = await withCheckIns(cols => client.from("profiles").select(cols).eq("role", "athlete").order("name").abortSignal(limit()));
    return Promise.all(people.map(async p => ({ ...p,
      last: check(await client.from("logs").select("title,effort,niggle,saved_at").eq("athlete_id", p.id).not("saved_at", "is", null)
        .order("saved_at", { ascending: false }).limit(1).abortSignal(limit()))[0] || null })));
  }

  /* ---------- Logs ---------- */

  // All logs for one plan, as {sid: log}
  async function logs(athleteId, planId) {
    const rows = check(await client.from("logs").select(LOG_COLS).eq("athlete_id", athleteId).eq("plan_id", planId).abortSignal(limit()));
    return Object.fromEntries(rows.map(r => [r.sid, toLog(r)]));
  }
  // Saves everything except clips, which only change when a video is uploaded
  async function saveLog(athleteId, planId, doc) {
    const row = { athlete_id: athleteId, plan_id: planId, ...toRow(doc) };
    return toLog(check(await client.from("logs").upsert(row, { onConflict: KEY }).select(LOG_COLS).abortSignal(limit()).single()));
  }

  /* ---------- Workouts athletes add themselves ---------- */

  const OWN_COLS = "id,day,kind,title,minutes,effort,notes";
  const ownWorkouts = async athleteId => check(await client.from("own_workouts").select(OWN_COLS).eq("athlete_id", athleteId).order("day").abortSignal(limit()));
  const saveOwn = async (athleteId, x) => check(await client.from("own_workouts").upsert({ ...x, athlete_id: athleteId }, { onConflict: "id" }).select(OWN_COLS).abortSignal(limit()).single());
  const deleteOwn = async id => check(await client.from("own_workouts").delete().eq("id", id).abortSignal(limit()));

  /* ---------- Readiness numbers ---------- */

  // Up to 120 nights, oldest first. Saving a night again replaces it
  const NIGHT_COLS = "day,sleep_min,sleep_score,rhr,hrv";
  const readiness = async athleteId => check(await client.from("readiness").select(NIGHT_COLS).eq("athlete_id", athleteId).order("day", { ascending: false }).limit(120).abortSignal(limit())).reverse();
  const saveReadiness = async (athleteId, list) => check(await client.from("readiness").upsert(list.map(n => ({ ...n, athlete_id: athleteId })), { onConflict: "athlete_id,day" }).abortSignal(limit()));

  /* ---------- Coaching agreements ---------- */

  const agreements = async athleteId => check(await client.from("agreements").select("id,title,body,pays,starts_soon,sent_at,agreed_at,agreed_name,asked_early").eq("athlete_id", athleteId).order("sent_at", { ascending: false }).abortSignal(limit()));
  const agree = async (id, name, early) => check(await client.rpc("agree_to", { target: id, typed_name: name, early }).abortSignal(limit()));
  const sendAgreement = async (athleteId, title, body, pays, soon) => check(await client.rpc("send_agreement", { target: athleteId, new_title: title, new_body: body, new_pays: pays, new_starts_soon: soon }).abortSignal(limit()));
  const withdrawAgreement = async id => check(await client.rpc("withdraw_agreement", { target: id }).abortSignal(limit()));

  /* ---------- Health checks ---------- */

  const healthChecks = async athleteId => check(await client.from("health_checks").select("id,kind,asked_at,done_at,signed_name,answers,seen_at").eq("athlete_id", athleteId).order("asked_at", { ascending: false }).abortSignal(limit()));
  const sendHealthCheck = async (id, name, answers) => check(await client.rpc("send_health_check", { target: id, typed_name: name, new_answers: answers }).abortSignal(limit()));
  const askHealthCheck = async (athleteId, kind) => check(await client.rpc("ask_health_check", { target: athleteId, new_kind: kind }).abortSignal(limit()));
  const withdrawHealthCheck = async id => check(await client.rpc("withdraw_health_check", { target: id }).abortSignal(limit()));
  const seenHealthCheck = async id => check(await client.rpc("seen_health_check", { target: id }).abortSignal(limit()));

  /* ---------- Weekly check-ins ---------- */

  const checkIns = async athleteId => check(await client.from("check_ins").select("id,week,sent_at,answers,reply,video,video_removed,replied_at,reply_seen_at").eq("athlete_id", athleteId).order("week", { ascending: false }).limit(60).abortSignal(limit()));
  const sendCheckIn = async (week, answers) => check(await client.rpc("send_check_in", { for_week: week, new_answers: answers }).abortSignal(limit()));
  const setCheckIns = async (athleteId, wanted) => check(await client.rpc("set_check_ins", { target: athleteId, wanted }).abortSignal(limit()));
  const replyCheckIn = async (id, reply, video) => check(await client.rpc("reply_check_in", { target: id, new_reply: reply, new_video: video }).abortSignal(limit()));
  // A video reply goes in the athlete's own private folder. Returns where it is, for replyCheckIn
  async function uploadReply(athleteId, id, file, onProgress) {
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name) || [, "mp4"])[1].toLowerCase(), path = `${athleteId}/replies/${id}-${Date.now()}.${ext}`;
    await putFile(path, file, onProgress);return path;
  }
  const deleteReplyFile = async path => check(await client.storage.from(BUCKET).remove([path]));
  const removeReplyVideo = async (id, path) => { await deleteReplyFile(path); return check(await client.rpc("remove_check_in_video", { target: id }).abortSignal(limit())); };
  const seenReply = async (id, sent) => check(await client.rpc("seen_check_in_reply", { target: id, sent }).abortSignal(limit()));

  /* ---------- Past training ---------- */

  const HIST_COLS = "kind,day,name,done,in_kg,km,mins,hr,watts";
  const history = async athleteId => check(await client.from("history").select(HIST_COLS).eq("athlete_id", athleteId).order("day", { ascending: false }).limit(1000).abortSignal(limit())).reverse();
  const saveHistory = async (athleteId, list) => check(await client.from("history").upsert(list.map(x => ({ ...x, athlete_id: athleteId })), { onConflict: "athlete_id,kind,day,name" }).abortSignal(limit()));
  const deleteHistory = async athleteId => check(await client.from("history").delete().eq("athlete_id", athleteId).abortSignal(limit()));

  /* ---------- Form videos ---------- */

  // Uploads in 6 MB pieces and picks up where it left off if the signal drops
  async function putFile(path, file, onProgress) {
    await new Promise((resolve, reject) => {
      new tus.Upload(file, {
        endpoint: CONFIG.supabaseUrl.replace(".supabase.co", ".storage.supabase.co") + "/storage/v1/upload/resumable",
        // Ask for the login token each time, in case a long upload outlives it
        onBeforeRequest: async req => { const s = await client.auth.getSession(); req.setHeader("Authorization", "Bearer " + s.data.session.access_token); },
        metadata: { bucketName: BUCKET, objectName: path, contentType: file.type, cacheControl: "3600" },
        chunkSize: 6 * 1024 * 1024,          // Supabase needs exactly 6 MB
        uploadDataDuringCreation: true,
        storeFingerprintForResuming: false,
        retryDelays: [0, 3000, 5000, 10000, 20000],
        onProgress: (sent, total) => onProgress(Math.round(sent / total * 100)),
        onSuccess: resolve, onError: reject,
      }).start();
    });
  }
  async function upload(athleteId, planId, session, file, onProgress) {
    const { data } = await client.auth.getSession();
    if (!data.session) throw Object.assign(new Error("Logged out"), { kind: "loggedout" });
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name) || [, file.type.split("/")[1] || "mp4"])[1].toLowerCase();
    const path = `${athleteId}/${session.id}/${Date.now()}.${ext}`;
    await putFile(path, file, onProgress);
    // Read the current list first, so a clip added on another device isn't lost
    const row = check(await client.from("logs").select("clips").eq("athlete_id", athleteId).eq("plan_id", planId).eq("sid", session.id).abortSignal(limit()).maybeSingle());
    const clips = ((row && row.clips) || []).concat([{ id: path, type: file.type, name: file.name.slice(0, 80), at: Date.now() }]);
    return toLog(check(await client.from("logs").upsert({ athlete_id: athleteId, plan_id: planId, sid: session.id, week: session.w + 1, title: session.title, clips },
      { onConflict: KEY }).select(LOG_COLS).abortSignal(limit()).single()));
  }

  // A private link to one video that stops working after an hour
  async function clipUrl(path) {
    return check(await client.storage.from(BUCKET).createSignedUrl(path, 3600)).signedUrl;
  }

  // A link that downloads the video under a readable name, for the next minute
  async function saveLink(path, name) {
    return check(await client.storage.from(BUCKET).createSignedUrl(path, 60, { download: name })).signedUrl;
  }

  // Coach only: deletes one video, then marks it as removed in the log. Safe to repeat if the second step fails.
  async function removeClip(athleteId, planId, sid, path) {
    const gone = check(await client.storage.from(BUCKET).remove([path]));
    try {
      return check(await client.rpc("mark_clip_removed", { target_athlete: athleteId, target_plan: planId, target_sid: sid, target_clip: path }).abortSignal(limit()));
    } catch (e) {
      e.fileGone = gone.length > 0;
      throw e;
    }
  }

  /* ---------- Food ---------- */

  // Before supabase/food.sql has been run there's no table, which just means Food is off for everyone
  const noTable = e => /food_|check_ins/.test(e.message) && /schema cache|does not exist/i.test(e.message);
  const SET_COLS = "athlete_id,is_on,agreed_at,kcal,protein,carbs,fat";
  const toFoodSet = r => r && ({ athlete_id: r.athlete_id, on: r.is_on, agreed: r.agreed_at, kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat });
  const foodSettings = async athleteId => toFoodSet(check(await client.from("food_settings").select(SET_COLS).eq("athlete_id", athleteId).abortSignal(limit()).maybeSingle()));
  const allFoodSettings = async () => check(await client.from("food_settings").select(SET_COLS).abortSignal(limit())).map(toFoodSet);
  const setFood = async (target, on, t) => check(await client.rpc("set_food", { target, turn_on: on, new_kcal: t.kcal, new_protein: t.protein, new_carbs: t.carbs, new_fat: t.fat }).abortSignal(limit()));
  const foodConsent = async agree => check(await client.rpc("set_food_consent", { agree }).abortSignal(limit()));

  // Supabase sends at most 1,000 rows at a time, so keep asking until there are none left
  async function pages(ask) {
    const rows = [];
    for (let page; (page = check(await ask().range(rows.length, rows.length + 999).abortSignal(limit()))).length;) { rows.push(...page); if (page.length < 1000) break; }
    return rows;
  }
  const FOOD_COLS = "id,day,at,name,amount,unit,kcal,protein,carbs,fat,base,confidence,note,check_note,phrase,source,source_url";
  const foodRow = Object.fromEntries.bind(Object);
  const foodEntries = async (athleteId, from) => (await pages(() => client.from("food_entries").select(FOOD_COLS).eq("athlete_id", athleteId).gte("day", from).order("created_at").order("id"))).map(e => ({ ...e, amount: +e.amount }));
  const saveFood = async (athleteId, list) => check(await client.from("food_entries").upsert(list.map(e => ({ athlete_id: athleteId, ...foodRow(FOOD_COLS.split(",").map(k => [k, e[k]])) })), { onConflict: "id" }).abortSignal(limit()));
  const deleteFood = async ids => check(await client.from("food_entries").delete().in("id", ids).abortSignal(limit()));
  const foodDays = async (athleteId, from) => check(await client.from("food_days").select("day,kind,done").eq("athlete_id", athleteId).gte("day", from).abortSignal(limit()));
  const saveFoodDay = async (athleteId, days) => check(await client.from("food_days").upsert([].concat(days).map(d => ({ athlete_id: athleteId, day: d.day, kind: d.kind, done: d.done })), { onConflict: "athlete_id,day" }).abortSignal(limit()));
  const foodSaved = athleteId => pages(() => client.from("food_saved").select("phrase,items").eq("athlete_id", athleteId).order("id", { ascending: false }));
  const rememberFood = async (athleteId, rows) => check(await client.from("food_saved").upsert([].concat(rows).map(s => ({ athlete_id: athleteId, phrase: s.phrase, items: s.items })), { onConflict: "athlete_id,phrase" }).abortSignal(limit()));
  const forgetFood = async (athleteId, phrase) => check(await client.from("food_saved").delete().eq("athlete_id", athleteId).eq("phrase", phrase).abortSignal(limit()));

  // Asks the private function in supabase/functions/food-read. Looking something up on the web can take a minute or more
  async function readFood(ask) {
    const { data, error } = await client.functions.invoke("food-read", { body: ask, signal: AbortSignal.timeout(120000) });
    if (!error) return data.items;
    const r = error.context, sent = r && typeof r.json === "function";
    const code = sent ? (await r.json().catch(() => ({}))).error : null;
    throw Object.assign(new Error("Food"), { code: sent && r.status === 404 && !code ? "setup" : code, kind: sent ? "other" : "offline" });
  }

  /* ---------- Coach only: delete an athlete and everything they've stored ---------- */

  async function deleteAthlete(id) {
    const box = client.storage.from(BUCKET);
    const list = async folder => check(await box.list(folder, { limit: 1000 }));
    for (const folder of await list(id)) {
      for (let files; (files = await list(id + "/" + folder.name)).length;) {
        const gone = check(await box.remove(files.map(f => `${id}/${folder.name}/${f.name}`)));
        if (!gone.length) throw new Error("A video couldn't be deleted");
      }
    }
    // The database refuses this step while any video is left
    check(await client.rpc("delete_athlete", { target: id }));
  }

  /* ---------- Coach calendar (coach only) ---------- */

  // Asks the private function in supabase/functions/coach-calendar, which talks to Google
  async function calendar(ask) {
    const { data, error } = await client.functions.invoke("coach-calendar", { body: ask, signal: limit() });
    if (!error) return data;
    const r = error.context, sent = r && typeof r.json === "function";
    const code = sent ? (await r.json().catch(() => ({}))).error : null;
    throw Object.assign(new Error("Calendar"), { code: sent && r.status === 404 && !code ? "setup" : code, kind: sent ? "other" : "offline" });
  }

  /* ---------- Backup (coach only) ---------- */

  // Every row the coach can read, exactly as stored. Supabase sends at most 1,000 rows at a time,
  // so keep asking until there are none left. Videos and login emails aren't included.
  async function backup() {
    // A food or check-in table that isn't there yet has nothing to back up. Any other problem still stops the backup
    const food = table => all(table).catch(e => { if (noTable(e)) return []; throw e; });
    const all = async table => {
      const rows = [];
      for (let page; (page = check(await client.from(table).select("*").order("id").range(rows.length, rows.length + 999).abortSignal(limit()))).length;) rows.push(...page);
      return rows;
    };
    const [profiles, plans, logs, own_workouts, readiness, history, agreements, health_checks] = await Promise.all(["profiles", "plans", "logs", "own_workouts", "readiness", "history", "agreements", "health_checks"].map(all));
    const [food_settings, food_entries, food_days, food_saved, check_ins] = await Promise.all(["food_settings", "food_entries", "food_days", "food_saved", "check_ins"].map(food));
    return { app: "REPutation training", made_at: new Date().toISOString(), profiles, plans, logs, own_workouts, readiness, history, agreements, health_checks, food_settings, food_entries, food_days, food_saved, check_ins };
  }

  return { foodSettings, allFoodSettings, setFood, foodConsent, foodEntries, saveFood, deleteFood, foodDays, saveFoodDay, foodSaved, rememberFood, forgetFood, readFood,
    ready: !!client, MAX_MB, userId, sendCode, verifyCode, logOut, onLoggedOut, profile, giveConsent, setGarmin, plans, athletes, logs, saveLog, ownWorkouts, saveOwn, deleteOwn, readiness, saveReadiness, history, saveHistory, deleteHistory, agreements, agree, sendAgreement, withdrawAgreement, healthChecks, sendHealthCheck, askHealthCheck, withdrawHealthCheck, seenHealthCheck, checkIns, sendCheckIn, setCheckIns, replyCheckIn, seenReply, uploadReply, deleteReplyFile, removeReplyVideo, upload, clipUrl, saveLink, removeClip, deleteAthlete, calendar, backup, changePlan, lastPlan };
})();
