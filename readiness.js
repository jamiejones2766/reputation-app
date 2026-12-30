/* The Readiness tab, for athletes who are switched on (sees_readiness in the profiles table).
   Numbers are pasted in from Claude chat, either here or from the athlete's page in the dashboard.
   Everyone else keeps the plain Readiness tab with no numbers. */

let nights=[],nightAt=null,rdAsk=0;               // oldest first, and the date picked on screen
const LEARN=14;                           // nights needed before the app says what's normal
const nightDay=n=>+parseDay(n.day);
const hm=m=>{m=Math.round(m);return Math.floor(m/60)+"h "+String(m%60).padStart(2,"0")+"m"};
// back is how many days "your normal" is worked out from
const MEASURES=[
  {k:"sleep_min",ic:"rest",name:"Sleep",back:28,fmt:hm,up:true,say:["Shorter than normal","About normal","Longer than normal"]},
  {k:"rhr",ic:"heart",name:"Resting heart rate",back:60,fmt:v=>Math.round(v)+" bpm",up:false,say:["Lower than normal","About normal","Higher than normal"]},
  {k:"hrv",ic:"prog",name:"Recovery (HRV)",back:60,fmt:v=>Math.round(v)+" ms",up:true,say:["Lower than normal","About normal","Higher than normal"]}];

// Normal for one measure on one day, from the nights before it: {lo, hi}, or null if there aren't enough yet
function normal(m,n,list=nights){
  const end=nightDay(n),v=list.filter(x=>x[m.k]!=null&&nightDay(x)<end&&end-nightDay(x)<=m.back*864e5+36e5).map(x=>x[m.k]);
  if(v.length<LEARN)return null;
  const mean=v.reduce((a,b)=>a+b,0)/v.length,sd=Math.max(1,Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/v.length));
  return {lo:mean-sd,hi:mean+sd};
}
const MARK={train:"check",easy:"chev",restd:"rest",none:"go"};   // the icon for each verdict
const MIN_SCORE=60;                       // a Garmin sleep score under this counts as a bad night
// The rule: one warning sign means go easy, two or more mean rest
function readNight(n,list=nights){
  if(n.call)return n.call;
  const r=normal(MEASURES[1],n,list),h=normal(MEASURES[2],n,list),signs=[],short=[];
  if(n.rhr==null||n.hrv==null||!r||!h)return {c:"none",title:"Not sure yet",why:n.rhr==null||n.hrv==null?"Some of this night's numbers are missing, so go by how you feel.":"The app needs at least "+LEARN+" earlier nights to know your normal."};
  if(n.sleep_score!=null&&n.sleep_score<MIN_SCORE){signs.push("you slept badly");short.push("slept badly")}
  if(n.rhr>=r.hi){signs.push("your resting heart rate is up");short.push("resting heart rate up")}
  if(n.hrv<=h.lo){signs.push("your recovery is down");short.push("HRV down")}
  if(!signs.length)return {c:"train",title:"Train as planned",why:"Nothing is out of line with your normal."};
  const said=signs.length>1?signs.slice(0,-1).join(", ")+" and "+signs[signs.length-1]:signs[0],why=said[0].toUpperCase()+said.slice(1)+". ";
  return signs.length>1?{c:"restd",title:"Rest",short,why:why+"Take the day off or just walk."}:{c:"easy",title:"Go easy",short,why:why+"Do the session, but keep the effort down."};
}

/* ---------- Daily files from Claude chat ---------- */

// An athlete with a link in config.js gets their nights from one public file a day, so there's nothing to import.
// Each file also has Claude's verdict. The file is only ever shown as text, and its numbers are checked like an import.
const FEED_DAYS=14,feedKept={};            // files already read, by address. Only finished past days are kept
const feedOf=p=>p.garmin_consent_at&&(CONFIG.readinessFeeds||{})[p.id.slice(0,8)]||"";
const CALLS={hold:["easy","Hold"],shorten:["easy","Shorten"],rest:["restd","Rest"],stop:["restd","Stop"],go:["train","Train as planned"],train:["train","Train as planned"],proceed:["train","Train as planned"],ok:["train","Train as planned"],green:["train","Train as planned"]};
const plainText=(v,max)=>typeof v==="string"?v.trim().replace(/\s+/g," ").slice(0,max):"";
function readFeed(f,day){
  if(!f||f.date!==day)return null;                                                        // the wrong day's file is ignored
  const num=(v,lo,hi)=>typeof v==="number"&&v>=lo&&v<=hi?Math.round(v):null;
  const n={day,sleep_min:num(f.sleep_min,0,1440),sleep_score:num(f.sleep_score,0,100),rhr:num(f.rhr_bpm,20,150),hrv:num(f.hrv_ms,1,400)};
  const word=plainText(f.verdict,30).toLowerCase(),known=Object.hasOwn(CALLS,word)?CALLS[word]:null;let head=plainText(f.headline,200);
  if(!known)return {n,call:null};                                                          // such as info_only or pending_sync: the app's own rule is used
  if(head.toLowerCase().startsWith(known[1].toLowerCase()+":"))head=head.slice(known[1].length+1).trim();
  const at=new Date(f.generated_at),why=(Array.isArray(f.reasons)?f.reasons:[]).slice(0,6).map(t=>plainText(t,300)).filter(Boolean);
  return {n,call:{c:known[0],title:known[1],why:head&&head[0].toUpperCase()+head.slice(1),reasons:why,from:"From Claude chat"+(isNaN(at)?"":", "+at.toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"}))}};
}
async function feedDay(url,day){
  const at=url+day+".json";if(feedKept[at])return feedKept[at];
  const r=await fetch(at,{signal:AbortSignal.timeout(6000),credentials:"omit",referrerPolicy:"no-referrer"});
  if(r.status===404)return null;if(!r.ok)throw new Error("feed "+r.status);
  let got=null;try{got=readFeed(await r.json(),day)}catch(e){}                             // a broken file counts as no file
  if(got&&got.call&&day<isoDay(today))feedKept[at]=got;
  return got;
}
// Adds the files to the nights already stored. Stored numbers always win, so a file only fills gaps
async function addFeed(who,stored){
  const url=feedOf(who),days=Array.from({length:FEED_DAYS},(_,i)=>{const d=new Date(today);d.setDate(d.getDate()-i);return isoDay(d)});
  let failed=0;const got=(await Promise.all(days.map(d=>feedDay(url,d).catch(()=>{failed++;return null})))).filter(Boolean),fresh=[],by=new Map(stored.map(n=>[n.day,{...n}]));
  for(const {n,call} of got){
    const old=by.get(n.day),now={day:n.day};let more=false;
    for(const k of ["sleep_min","sleep_score","rhr","hrv"]){now[k]=old&&old[k]!=null?old[k]:n[k];if(now[k]!==(old&&old[k]!=null?old[k]:null))more=true}
    if(!old&&now.sleep_min==null&&now.rhr==null&&now.hrv==null)continue;                   // nothing synced from Garmin yet
    if(more)fresh.push(now);
    by.set(n.day,{...now,call});
  }
  return {list:[...by.values()].sort((a,b)=>a.day<b.day?-1:1),fresh,failed};
}

async function loadReadiness(){
  const who=athlete,on=!!who.sees_readiness;
  $("rd").hidden=!on;$("rd-card").hidden=on&&!canLog();$("rd-later").hidden=on;$("rd-import").hidden=!on||!canLog();
  if(!on)return;
  const show=nights.of===who.id;if(!show){nights=[];nightAt=null;$("rd-show").hidden=true;$("rd-msg").textContent="Loading…"}
  const ask=++rdAsk,left=()=>athlete!==who||ask!==rdAsk;let got,feed=null;                  // left: they moved on, or it's loading again
  try{got=await Data.readiness(who.id)}
  catch(e){if(!left())$("rd-msg").textContent="Couldn't load your numbers. Check your connection and try again.";return}
  if(feedOf(who)&&!left())feed=await addFeed(who,got);                                     // before drawing, so the verdict doesn't flip on screen
  if(left())return;
  if(nights.length&&nightAt===nights[nights.length-1].day)nightAt=null;                      // they were on the newest night, so move to today's
  nights=feed?feed.list:got;nights.of=who.id;$("rd-msg").textContent="";drawReadiness();
  if(!feed)return;
  if(feed.failed)$("rd-msg").textContent="Couldn't get the latest from Claude chat. Tap Readiness to try again.";
  if(feed.fresh.length&&canLog())try{await Data.saveReadiness(who.id,feed.fresh)}catch(e){if(!left())$("rd-msg").textContent="The new numbers are showing but didn't save. The app will try again next time."}
}

function drawReadiness(){
  const has=nights.length>0;$("rd-show").hidden=!has;
  if(!has){$("rd-msg").textContent=canLog()?"No numbers yet. "+(me.garmin_consent_at?"Tap Import to add them.":"First tap \"I agree\" below, then import them."):"No numbers yet.";return}
  const end=nights[nights.length-1],last=parseDay(end.day);
  // 14 days in a row up to the newest night, so a missed night leaves a gap
  const days=Array.from({length:14},(_,i)=>{const d=new Date(last);d.setDate(d.getDate()-13+i);return {d,n:nights.find(x=>x.day===isoDay(d))}});
  if(!days.some(x=>x.n&&x.n.day===nightAt))nightAt=end.day;
  const at=days.findIndex(x=>x.n&&x.n.day===nightAt),n=days[at].n,r=readNight(n),stale=+last<+today;
  $("rd-msg").textContent=stale?"Today's numbers aren't in yet. These are the latest.":"";
  const call=$("rd-call");call.className=r.c;
  call.replaceChildren(el("p","when",(+days[at].d===+today?"Today, ":"")+dayName(days[at].d)),el("p","big",r.title),el("p","",r.why));
  if(r.reasons&&r.reasons.length){const u=el("ul");r.reasons.forEach(t=>u.append(el("li","",t)));call.append(u)}
  if(r.from)call.append(el("p","from",r.from));
  $("rd-own").textContent=nights.some(x=>x.call)?"The verdict comes from Claude chat when there is one. On other days the app works it out from your normal.":"";
  $("rd-days").replaceChildren(...days.map(({d,n:x})=>{
    const b=el("button"),c=x?readNight(x):null;b.type="button";b.disabled=!x;
    if(x){b.dataset.night=x.day;b.setAttribute("aria-pressed",x.day===nightAt)}
    b.setAttribute("aria-label",dayName(d)+": "+(c?c.title:"no numbers"));
    const mark=el("i",c?c.c:"gap");if(c)mark.innerHTML=icon(MARK[c.c]);
    b.append(el("span","",DN[(d.getDay()+6)%7][0]),el("b","",d.getDate()),mark);return b}));
  $("rd-cards").innerHTML=MEASURES.map(m=>{
    const v=n[m.k],b=normal(m,n),k=v==null||!b?1:v<=b.lo?0:v>=b.hi?2:1,bad=k!==1&&(k===0)===m.up;
    return `<div class="card met"><h3>${icon(m.ic)}${m.name}</h3><p class="row"><span class="val">${v==null?"–":m.fmt(v)}</span>${v!=null&&b?`<span class="say2 ${bad?"bad":k===1?"":"good"}">${m.say[k]}</span>`:""}</p>
      ${nightChart(m,days,at,b)}<p class="nm2">${b?"Your normal: "+(m.k==="sleep_min"?hm(b.lo):Math.round(b.lo))+" to "+m.fmt(b.hi):"Still learning your normal"}</p></div>`}).join("");
}
function nightChart(m,days,at,b){
  const v=days.map(x=>x.n&&x.n[m.k]!=null?x.n[m.k]:null),all=v.filter(t=>t!=null).concat(b?[b.lo,b.hi]:[]);if(!all.length)return "";
  const lo=Math.min(...all),hi=Math.max(...all),w=320,h=84,p=8,x=i=>p+i*(w-2*p)/13,y=t=>h-p-(t-lo)/((hi-lo)||1)*(h-2*p);
  let up=true;const path=v.map((t,i)=>{if(t==null){up=true;return ""}const s=(up?"M":"L")+x(i).toFixed(1)+" "+y(t).toFixed(1);up=false;return s}).join("");
  return `<svg class="rc" viewBox="0 0 ${w} ${h}" role="img" aria-label="${m.name}, last 14 days">${b?`<rect x="0" y="${y(b.hi)}" width="${w}" height="${y(b.lo)-y(b.hi)}" rx="4" class="band"/>`:""}
    <path d="${path}" class="ln"/>${v.map((t,i)=>t!=null&&i!==at&&(i===0||v[i-1]==null)&&(i===13||v[i+1]==null)?`<circle cx="${x(i)}" cy="${y(t)}" r="2.5" class="pt"/>`:"").join("")}${v[at]==null?"":`<circle cx="${x(at)}" cy="${y(v[at])}" r="6" class="dot"/>`}</svg>`;
}
$("rd-days").addEventListener("click",e=>{const b=e.target.closest("[data-night]");if(!b)return;
  nightAt=b.dataset.night;drawReadiness();document.querySelector(`[data-night="${nightAt}"]`).focus({preventScroll:true})});

/* ---------- Import ---------- */

let rdFor=null,rdHave=[],rdNew=[];        // whose numbers, what's stored already, and what's about to be saved
const rdCode=p=>p.id.slice(0,8);
// The coach has two profiles, a coach one and an athlete one, with the same name on both. Their own numbers come from
// their personal athletedata connection. Anyone else's come from the coaching team one.
const ownNumbers=p=>p.id===me.id||me.role==="coach"&&sameName(p.name,me.name);
const readinessAsk=p=>{
  const from=new Date(today),end=rdHave.length?parseDay(rdHave[rdHave.length-1].day):null;
  // The first time gets 75 nights. After that, just what's new, plus two nights again in case Garmin has corrected them
  from.setDate(from.getDate()-75);if(end&&end>from){from.setTime(+end);from.setDate(from.getDate()-2)}
  const own=ownNumbers(p),they=own?"I":p.name;
  return [own?"Please get my own Garmin numbers from athletedata, using my personal connection and not the coaching team one."
      :"Please get "+p.name+"'s Garmin numbers from athletedata, using my coaching team connection and not my personal one. "+p.name+" is one of the athletes on my team. If you can't tell for certain which one, ask me for their email before you fetch anything. Don't use my own numbers or anyone else's.",
    "I need every night from "+isoDay(from)+" to "+isoDay(today)+". If they come back in parts, keep going until you have them all.",
    "","Reply with one code block of JSON like this:",
    '{"for":"'+rdCode(p)+'","nights":[{"day":"2026-01-31","sleep_min":412,"sleep_score":71,"rhr":47,"hrv":58}]}',
    "","- Keep \"for\" exactly as it is. The app uses it to check whose numbers they are.",
    "- day is the date "+they+" woke up. sleep_min is minutes asleep. sleep_score is Garmin's own sleep score. rhr is resting heart rate. hrv is the overnight average in ms.",
    "- Garmin numbers only. Never guess or fill a gap: use null for anything missing, and leave out a night with nothing at all."].join("\n");
};
async function openReadinessImport(p){
  rdFor=p;rdNew=[];rdHave=[];$("rdi-text").value="";$("rdi-msg").textContent="";$("rdi-sum").textContent="";$("rdi-save").hidden=true;$("rdi-check").hidden=false;$("rdi-copy").disabled=true;
  $("rd-box").showModal();
  try{const got=await Data.readiness(p.id);if(rdFor===p)rdHave=got;$("rdi-copy").disabled=false}
  catch(e){$("rdi-msg").textContent="Couldn't connect. Close this and try again."}
}
function readNights(text,p){
  const stop=t=>{throw Object.assign(new Error(t),{plain:true})};
  let got;try{got=JSON.parse(text.slice(text.indexOf("{"),text.lastIndexOf("}")+1))}catch(e){stop("I can't read that. Copy the whole code block from Claude and paste it again.")}
  if(got.for!==rdCode(p))stop("I can't tell whose numbers these are. Use \"Copy the request\" above, then ask Claude again.");
  if(!Array.isArray(got.nights)||!got.nights.length)stop("There are no nights in that.");
  if(got.nights.length>200)stop("That's more than 200 nights. Ask for fewer at a time.");
  const seen={};
  return got.nights.map(n=>{
    const day=String(n&&n.day||""),d=/^\d{4}-\d\d-\d\d$/.test(day)?parseDay(day):null;
    if(!d||isNaN(d)||isoDay(d)!==day)stop("One of the nights doesn't have a proper date.");
    if(+d>+today)stop(dayName(d)+" hasn't happened yet. Nothing has been saved.");
    if(seen[day])stop(dayName(d)+" is in there twice.");seen[day]=1;
    const num=(k,lo,hi,what)=>{const v=n[k];if(v==null)return null;if(typeof v!=="number"||!(v>=lo&&v<=hi))stop(dayName(d)+": the "+what+" doesn't look right ("+String(v).slice(0,20)+").");return Math.round(v)};
    return {day,sleep_min:num("sleep_min",0,1440,"sleep"),sleep_score:num("sleep_score",0,100,"sleep score"),rhr:num("rhr",20,150,"resting heart rate"),hrv:num("hrv",1,400,"HRV")};
  }).filter(n=>n.sleep_min!=null||n.rhr!=null||n.hrv!=null).sort((a,b)=>a.day<b.day?-1:1);
}
$("rd-import").addEventListener("click",()=>openReadinessImport(athlete));
$("rdi-copy").addEventListener("click",async()=>{$("rdi-msg").textContent=await toClipboard(readinessAsk(rdFor),$("rd-box"))?"Copied. Paste it into Claude chat, then paste the answer below.":"Your browser blocked the copy. Try again."});
$("rdi-text").addEventListener("input",()=>{rdNew=[];$("rdi-sum").textContent="";$("rdi-msg").textContent="";$("rdi-save").hidden=true;$("rdi-check").hidden=false});
$("rdi-check").addEventListener("click",()=>{
  try{
    rdNew=readNights($("rdi-text").value,rdFor);if(!rdNew.length)throw Object.assign(new Error("There are no numbers in that."),{plain:true});
    const z=rdNew[rdNew.length-1],a=rdNew[0];
    $("rdi-sum").textContent=rdNew.length+(rdNew.length===1?" night":" nights, "+dayName(parseDay(a.day))+" to "+dayName(parseDay(z.day)))+". Latest, "+dayName(parseDay(z.day))+": "+
      [z.sleep_min!=null&&hm(z.sleep_min)+" sleep",z.rhr!=null&&"resting heart rate "+z.rhr,z.hrv!=null&&"HRV "+z.hrv].filter(Boolean).join(", ")+".";
    $("rdi-msg").textContent="";$("rdi-save").hidden=false;$("rdi-check").hidden=true;
  }catch(e){if(!e.plain)console.error(e);$("rdi-msg").textContent=e.plain?e.message:"I can't read that. Copy the whole code block from Claude and paste it again."}
});
$("rdi-save").addEventListener("click",async()=>{
  const b=$("rdi-save"),p=rdFor,m=$("rdi-msg");b.disabled=true;m.textContent="Saving…";
  try{
    await Data.saveReadiness(p.id,rdNew);$("rd-box").close();
    if($("screen-coach").hidden)await loadReadiness();else{$("coachlist-msg").textContent="Saved. The numbers are in "+p.name+"'s Readiness tab.";teamReadiness()}
  }catch(e){m.textContent=e.kind==="denied"?(p.id===me.id?"First tap \"I agree\" in the Readiness tab, then import again.":p.name+" needs to agree to sharing Garmin data first, in the Readiness tab."):"Nothing was saved. Check your connection and try again."}
  b.disabled=false;
});
document.querySelector("[data-rd-close]").addEventListener("click",()=>$("rd-box").close());

/* ---------- The coach dashboard: the last 7 days ---------- */

// Athletes whose Readiness tab is on, and those whose numbers only the coach sees (coach_readiness). Each one's nights are kept on their entry in team, as t.rd
const RD_DAYS=7,rdQuiet=t=>t.p.coach_readiness&&!t.p.sees_readiness,rdShown=t=>t.p.sees_readiness||rdQuiet(t);
async function teamReadiness(){
  const mine=team;                                                                          // left behind if the dashboard loads again
  await Promise.all(mine.filter(rdShown).map(async t=>{
    try{
      const got=await Data.readiness(t.p.id),feed=feedOf(t.p)?await addFeed(t.p,got):null;
      t.rd={list:feed?feed.list:got,failed:!!(feed&&feed.failed)};
    }catch(e){t.rd={list:[],lost:true}}
    if(team===mine)drawTeamReadiness();
  }));
}
function drawTeamReadiness(){
  const old=$("co-rd");if(!old)return;
  const at=team.find(t=>t.p.id===coAt),focus=old.contains(document.activeElement)&&document.activeElement.dataset.who,now=at?readinessWeek(at):readinessTeam();
  if(now)old.replaceWith(now);else old.remove();
  if(focus){const b=now&&now.querySelector(`[data-who="${focus}"]`);if(b)b.focus({preventScroll:true})}
}
// The 7 days up to today. A night that isn't in yet leaves a gap, so an old verdict never looks like today's
const lastDays=list=>Array.from({length:RD_DAYS},(_,i)=>{const d=new Date(today);d.setDate(d.getDate()-RD_DAYS+1+i);const n=list.find(x=>x.day===isoDay(d));return {d,n,r:n?readNight(n,list):null}});
const rdMark=r=>{const m=el("i","rdm "+(r?r.c:"gap"));if(r)m.innerHTML=icon(MARK[r.c]);return m};
function rdSay(t){
  if(!t.p.garmin_consent_at)return ["","Hasn't agreed to share Garmin data"];
  if(!t.rd)return ["","Loading…"];
  if(t.rd.lost)return ["","Couldn't load the numbers. Press Refresh to try again."];
  if(!t.rd.list.length)return ["","No numbers yet"];
  const r=lastDays(t.rd.list)[RD_DAYS-1].r;
  if(!r)return ["",t.rd.failed?"Couldn't get today's numbers. Press Refresh to try again.":"Today's numbers aren't in yet"];
  if(rdQuiet(t))return ["","Only you see these"];                                            // the numbers, and no verdict
  const s=r.short?r.short.join(", "):r.c==="train"&&!r.from?"":r.why;
  return ["Today: "+r.title,s&&s[0].toUpperCase()+s.slice(1)];
}
const rdHead=text=>{const h=add(el("div","cohead"),el("h2","",text)),k=el("div","rdkey");
  [["train","Train as planned"],["easy","Go easy"],["restd","Rest"]].forEach(([c,name])=>k.append(add(el("span"),rdMark({c}),name)));return add(h,k)};
// Last night's numbers in a row, for someone with no verdict
function rdLatest(t,days){
  const n=days[RD_DAYS-1].n,list=t.rd?t.rd.list:[],line=el("span","rdnums");
  MEASURES.forEach((m,i)=>{const w=n&&rdOut(m,n,list);line.append(add(el("span"),el("small","",["Sleep","Resting HR","HRV"][i]),el("b",w?"flag":"",!n||n[m.k]==null?"–":(i?String(n[m.k]):hm(n[m.k]))+(w?" "+w:""))))});
  return line;
}
// An arrow when a number is outside their normal in the wrong direction
const rdOut=(m,n,list)=>{const b=normal(m,n,list);return !b||n[m.k]==null?"":m.up?(n[m.k]<=b.lo?"↓":""):(n[m.k]>=b.hi?"↑":"")};
// Everyone, one row each
function readinessTeam(){
  const who=team.filter(t=>rdShown(t)&&!isHidden(t));if(!who.length)return null;
  const box=add(el("section","copanel"),rdHead("Readiness, last 7 days"));box.id="co-rd";
  who.forEach(t=>{
    const days=lastDays(t.rd?t.rd.list:[]),[big,small]=rdSay(t),row=button("rdrow",null,()=>goTo(t.p.id)),line=el("span","dots");row.dataset.who=t.p.id;
    if(rdQuiet(t)){box.append(add(row,el("b","rdwho",t.p.name),rdLatest(t,days),add(el("span","rdsay"),el("span","sub",small))));return}
    days.forEach(({d,r})=>line.append(add(el("span","dot"),el("small","",+d===+today?"Today":DN[(d.getDay()+6)%7]),rdMark(r))));
    row.setAttribute("aria-label",t.p.name+". "+[big,small].filter(Boolean).join(". ")+". "+(t.rd&&t.rd.list.length?"Last 7 days: "+days.map(({d,r})=>DN[(d.getDay()+6)%7]+" "+(r?r.title:"no numbers")).join(", ")+".":""));
    box.append(add(row,el("b","rdwho",t.p.name),line,add(el("span","rdsay"),big?el("b","",big):null,small?el("span","sub",small):null)))});
  return box;
}
// One athlete: the verdict and the numbers behind it, day by day
function readinessWeek(t){
  if(!rdShown(t))return null;
  const quiet=rdQuiet(t),box=add(el("section","copanel"),quiet?el("h2","","Garmin, last 7 days"):rdHead("Readiness, last 7 days"));box.id="co-rd";
  const [big,small]=rdSay(t);box.append(add(el("p","rdsay"),big?el("b","",big+". "):null,small?el("span","sub",small):null));
  if(!t.rd||!t.rd.list.length)return box;
  const list=t.rd.list,days=lastDays(list),tb=el("table"),head=el("tr"),body=el("tbody"),cell=(tag,scope,text)=>{const c=el(tag,"",text);if(scope)c.scope=scope;return c};
  head.append(cell("th","col",""),...days.map(({d})=>cell("th","col",DN[(d.getDay()+6)%7]+" "+d.getDate())),cell("th","col","Normal"));
  const verdict=add(el("tr"),cell("th","row","Verdict"),...days.map(({r})=>{const c=el("td"),m=rdMark(r);m.setAttribute("role","img");m.setAttribute("aria-label",r?r.title:"No numbers");return add(c,m)}),el("td","none","–"));
  if(!quiet)body.append(verdict);
  // Shown in red with an arrow when it's outside their normal in the wrong direction
  const row=(name,show,wrong,usual)=>body.append(add(el("tr"),cell("th","row",name),...days.map(({n})=>{const v=n?show(n):null,w=v==null?"":wrong(n);return el("td",v==null?"none":w?"flag":"",v==null?"–":v+(w?" "+w:""))}),el("td","sub",usual)));
  const last=[...days].reverse().find(x=>x.n),out=m=>n=>rdOut(m,n,list),usual=m=>{const b=last&&normal(m,last.n,list);return b?(m.k==="sleep_min"?hm(b.lo):Math.round(b.lo))+" to "+m.fmt(b.hi):"Still learning"};
  const [sl,hr,hv]=MEASURES,val=m=>n=>n[m.k]==null?null:m.k==="sleep_min"?hm(n[m.k]):String(n[m.k]);
  row("Sleep",val(sl),out(sl),usual(sl));
  row("Garmin sleep score",n=>n.sleep_score==null?null:String(n.sleep_score),n=>n.sleep_score<MIN_SCORE?"↓":"",MIN_SCORE+" or more");
  row("Resting heart rate",val(hr),out(hr),usual(hr));row("HRV",val(hv),out(hv),usual(hv));
  box.append(add(el("div","coscroll"),add(tb,add(el("thead"),head),body)));
  return box;
}
