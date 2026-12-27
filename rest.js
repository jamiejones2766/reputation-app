/* The rest timer: a small bar above the menu while a strength session is open.
   It only times rest. Nothing here is saved to the log or sent anywhere. */

(() => {
  const KEY = "rep-rest";                   // when the current rest ends, so it survives a reload
  const AWAKE_AFTER = 4 * 60 * 1000;        // keep the screen on this long after a rest, to cover the next set
  let end = +localStorage.getItem(KEY) || 0, finished = false, awakeUntil = 0, tick = null, lock = null, sound = null;

  /* ---------- What's on screen ---------- */

  // The phone's keyboard pushes the bar up over the box being typed in, so it hides until typing stops
  const typing = () => !!document.activeElement && document.activeElement.matches("textarea, input:not([type=checkbox], [type=file], [type=hidden])");
  const inSession = () => $("v-plan").style.display !== "none" && !!document.querySelector("#days details.strength[open]");
  function paint() {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)), running = end > 0, bar = $("rest");
    const wanted = !!me && me.role !== "coach" && (running || inSession());
    bar.hidden = !wanted || typing();
    document.body.classList.toggle("rest-bar", wanted);
    bar.classList.toggle("on", running);
    $("rest-clock").textContent = running ? Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0") : "";
    $("rest-say").textContent = running ? "Rest" : finished ? "Rest done" : "Rest timer";
    document.querySelectorAll("[data-rest]").forEach(b => { b.hidden = running; });
    $("rest-stop").hidden = !running;
  }

  /* ---------- Starting and stopping ---------- */

  function start(seconds) {
    end = Date.now() + seconds * 1000; finished = false; awakeUntil = end + AWAKE_AFTER;
    localStorage.setItem(KEY, end);
    getSoundReady(); keepAwake(); run(); paint();
  }
  function stop(done) {
    const late = Date.now() - end;
    end = 0; finished = done; localStorage.removeItem(KEY);
    if (done && late < 3000 && !document.hidden) beep(); else closeSound();
    paint();
  }
  function run() {
    clearInterval(tick);
    tick = setInterval(() => {
      if (end && Date.now() >= end) stop(true); else if (end) paint();
      if (!end && Date.now() > awakeUntil) { clearInterval(tick); letSleep(); }
    }, 250);
  }

  /* ---------- Keeping the screen on (iPhone needs iOS 18.4 or later) ---------- */

  async function keepAwake() {
    if (lock || !navigator.wakeLock || document.hidden) return;
    try { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
    catch (e) { lock = null; }              // low battery mode can refuse. The timer still works
  }
  function letSleep() { if (lock) lock.release().catch(() => {}); }

  /* ---------- Two short beeps. "ambient" plays over music and stays quiet on silent ---------- */

  const mixWithMusic = on => { try { if (navigator.audioSession) navigator.audioSession.type = on ? "ambient" : "auto"; } catch (e) {} };
  function getSoundReady() {                // phones only allow sound that starts from a tap
    closeSound();
    try { mixWithMusic(true); sound = new AudioContext(); sound.resume().catch(() => {}); } catch (e) { sound = null; }
  }
  function closeSound() { if (sound) { sound.close().catch(() => {}); sound = null; } mixWithMusic(false); }
  function beep() {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (!sound) return;
    try {
      [0, 0.3].forEach(at => {
        const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime + at;
        o.frequency.value = 880; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        o.connect(g).connect(sound.destination); o.start(t); o.stop(t + 0.22);
      });
    } catch (e) {}
    const mine = sound; setTimeout(() => { if (sound === mine) closeSound(); }, 1000);
  }

  /* ---------- Taps, and coming back to the app ---------- */

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-rest]");
    if (b) { start(+b.dataset.rest); return; }
    if (e.target.closest("#rest-stop")) { awakeUntil = Date.now() + AWAKE_AFTER; stop(false); return; }
    paint();                                // a tab, week or session may have changed
  });
  document.addEventListener("focusin", paint);
  document.addEventListener("focusout", () => setTimeout(paint, 0));
  document.addEventListener("toggle", paint, true);
  document.addEventListener("change", () => setTimeout(paint, 0));
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() < awakeUntil) keepAwake(); });

  if (end > Date.now() && end - Date.now() < 10 * 60 * 1000) { awakeUntil = end + AWAKE_AFTER; keepAwake(); run(); } else { end = 0; localStorage.removeItem(KEY); }
  paint();
})();
