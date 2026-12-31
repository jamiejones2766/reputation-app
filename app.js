/* The app's screens and logging. Talks to the database only through Data (data.js). */

const $=i=>document.getElementById(i);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=(name,cls="")=>`<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// Demo videos for the lifts, shared by every athlete: one YouTube link per exercise, between the quotes.
// Empty means no link. HYROX stations have none: JJ coaches those in person.
const VIDS={
  "Goblet squat": "https://www.youtube.com/watch?v=4YVgTSY2E38",
  "Dumbbell Romanian deadlift": "https://www.youtube.com/watch?v=hQgFixeXdZo",
  "Rear-foot elevated split squat": "https://www.youtube.com/watch?v=8kvZmrlOo2M",
  "Single-leg calf raise, straight knee": "https://www.youtube.com/watch?v=7beBAKg6LUc",
  "Bent-knee calf raise": "https://www.youtube.com/watch?v=atUz_RyJgrg",
  "Tib raise": "https://www.youtube.com/watch?v=dnxy5DhY0Ks",
  "Side plank": "https://www.youtube.com/watch?v=44ND4bOB-T0",
  "Single-arm dumbbell row": "https://www.youtube.com/watch?v=fURsHPHgssI",
  "Lat pulldown": "https://www.youtube.com/watch?v=trZQjegcRx0",
  "Half-kneeling landmine press": "https://www.youtube.com/watch?v=qofz4WVKrUQ",
  "Hip thrust": "https://www.youtube.com/watch?v=UAzA6GGhUaw",
  "Dumbbell reverse lunge": "https://www.youtube.com/watch?v=Q2k3kYbtOcI",
  "Farmers carry": "",
  "Dead bug": "https://www.youtube.com/watch?v=bxn9FBrt4-A",
};

/* ==================== THE PLAN ====================
   Each athlete's plan is a row in the "plans" table. data is the W array: weeks > days > sessions.
   Don't reorder, add or remove exercises or sessions once they've been logged:
   saved weights are stored by session ID and by each exercise's position. */

let W=[],ALL=[],START=null,settings={},cur=0;   // filled by usePlan. cur is the week on screen, from 0
let me=null,athlete=null,plan=null,plans=[];    // me: who is logged in. athlete: whose app is on screen
const DN=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const dateOf=(w,d)=>new Date(START.getFullYear(),START.getMonth(),START.getDate()+w*7+d);
const sid=(w,d,i)=>"w"+(w+1)+"-"+DN[d].toLowerCase()+"-"+i;
const isoDay=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
const parseDay=s=>{const [y,m,d]=s.split("-");return new Date(+y,m-1,+d)};

let today=new Date();today.setHours(0,0,0,0);
const weekOf=t=>Math.min(W.length-1,Math.max(0,Math.floor(Math.round((t-START)/864e5)/7)));

// The plan running now, or the next one if none has started
const currentPlan=()=>[...plans].reverse().find(p=>parseDay(p.start_date)<=today)||plans[0]||null;

function usePlan(p){
  plan=p;settings=p.settings||{};START=parseDay(p.start_date);
  W=structuredClone(p.data);
  W.forEach((wk,w)=>wk.d.forEach((ss,d)=>ss.forEach((s,i)=>{s.id=sid(w,d,i);s.w=w})));
  ALL=W.flatMap(wk=>wk.d.flat()).filter(s=>s.k!=="rest");
  cur=weekOf(today);calAt=null;
}

/* ==================== STATE ==================== */

let logs={};
let own=[];                             // workouts she added herself, oldest first
let drafts={};                            // typed but not saved, by field ID. Kept on the phone until saved
let busy={};                            // sessions being saved right now
let notice={};                          // last save message per session: {ok,text}

// What each effort score means. Change the wording here
const EFFORT=[
  "Basically a nap.",
  "A stroll to the fridge.",
  "Easy. You could chat the whole way through.",
  "Still chatty, just slightly less smug about it.",
  "Working, but the gossip carries on.",
  "Getting sweaty. Shorter sentences now.",
  "Hard. About 3 good reps left, and small talk is cancelled.",
  "Very hard. 2 reps left. A few words, not all of them polite.",
  "1 rep left. Questioning your life choices, and your coach.",
  "Nothing left. You and the floor are best friends now."];
// The short version, for the list beside each exercise
const EFFORT_SHORT=["Very easy","Very easy","Easy","Easy","Steady","Working","3 reps left","2 reps left","1 rep left","Nothing left"];
const effortGuide=()=>`<details class="guide"><summary>${icon("chev","chev")}What do the numbers mean?</summary>
  <p>It's called RPE, short for "rate of perceived exertion". In plain English: how hard did it feel? For one exercise, score how hard your last set felt. For the whole session, score it all together. Low isn't bad and high isn't better, just be honest.</p>
  <ol>${EFFORT.map(t=>`<li>${esc(t)}</li>`).join("")}</ol>
  <p>Pain isn't effort, so log that under niggles. If you feel dizzy, faint or get chest pain, stop and get help.</p></details>`;

const KIND={coach:"With JJ",strength:"Strength",run:"Run",class:"Class"};
const isLogged=s=>!!(logs[s.id]&&logs[s.id].savedAt);
const clipsOf=s=>{const L=logs[s.id];return (L&&Array.isArray(L.clips)?L.clips:[]).filter(c=>c&&typeof c.id==="string")};
// "1 video", "2 videos" or "1 photo", leaving out any JJ has removed
const clipCount=s=>{const c=clipsOf(s).filter(c=>!c.removed),pics=c.filter(x=>/^image\//.test(x.type||"")).length,word=!pics?"video":pics===c.length?"photo":"clip";return c.length?c.length+" "+word+(c.length>1?"s":""):""};
const canLog=()=>me&&athlete&&me.id===athlete.id&&!!me.consent_at;
const month=dt=>dt.toLocaleDateString("en-GB",{month:"short"});
const dayName=dt=>DN[(dt.getDay()+6)%7]+" "+dt.getDate()+" "+month(dt);
const weekDates=w=>{const a=dateOf(w,0),b=dateOf(w,6);return a.getDate()+(month(a)===month(b)?"":" "+month(a))+" to "+b.getDate()+" "+month(b)};
const withKg=v=>/^[\d. \/–]*\d$|^\d[\d. \/–]*–$/.test(v)?v+" kg":v;
// Only a box that asks for kg gets "kg" after the number, not reps or help used
const amount=(x,v)=>x.ph==="kg used"?withKg(String(v)):String(v);
/* One box per set. Every exercise still saves one piece of text: "20" when all the planned sets match, or "20 / 22.5 / 25".
   A set left empty saves as a dash. An extra set makes the list longer, and a removed one makes it shorter. */
const UNIT={"kg used":"kg","reps done":"reps","secs held":"secs","help used":"help"},MAX_SETS=12;
const unitOf=x=>UNIT[x.ph]||"reps";
// How many sets are planned, or 0 if the exercise just has one box.
// Exercises next to each other with the same "ss" letter are a superset
const setCount=x=>{const m=/^(\d+) x /.exec(x.s||"");return (UNIT[x.ph]||x.ss&&x.ph!=="notes")&&m&&+m[1]>1&&+m[1]<9?+m[1]:0};
const setParts=v=>(/^\d+(\.\d+)?(,\s+\d+(\.\d+)?)+$/.test(v.trim())?v.split(","):v.split("/")).map(t=>t.trim());
const joinSets=(a,plan=a.length)=>{const v=a.map(t=>t.replace(/\s*\/\s*/g," ").trim());
  while(v.length>plan&&!v[v.length-1])v.pop();        // an extra set nobody used
  return !v.some(Boolean)?"":v.length===plan&&v.every(t=>t===v[0])?v[0]:v.map(t=>t||"–").concat(v.length===1&&plan>1?"–":[]).join(" / ")};
// One value stands for every planned set, but not for extra ones
const splitSets=(v,n,plan=n)=>{const p=setParts(v);return Array.from({length:n},(_,k)=>p.length===1?(k<plan?p[0]:""):p[k]||"").map(t=>t==="–"?"":t)};
/* Reps go beside the weight, set by set. They're optional, and kept with the weights as "r" and the exercise's position,
   written the same way: {"0":"45","r0":"10 / 10 / 8"}. The weight itself is saved exactly as it always was.
   Carries and holds go by distance or time, so they don't get a reps box. */
const hasReps=x=>x.ph==="kg used"&&setCount(x)>0&&!/^\d+ x \d+(?:\s*(?:-|–|to)\s*\d+)?\s*(?:m|km|s|secs?|seconds?|mins?|minutes?|met(?:re|er)s?|cals?)\b/i.test(x.s);
// How many sets the saved text covers. One value on its own stands for every planned set
const setsIn=(plan,...texts)=>{const n=texts.filter(Boolean).map(v=>{const p=setParts(v);return p.length>1?p.length:plan});return n.length?Math.max(...n):plan};
const oneSet=(w,r)=>{const kg=/^\d+(\.\d+)?$/.test(w)?w+"kg":w;return w&&r?kg+" x "+r:kg||(r?r+" reps":"–")};
// What was done, like "45kg x 10 / 45kg x 8". Without any reps it reads as it did before
function didText(x,weights,i){
  const v=(weights||{})[i],r=(weights||{})["r"+i],plan=setCount(x);
  if(!r||!plan)return v?amount(x,v):"";
  const n=setsIn(plan,v,r),R=splitSets(r,n,plan),all=splitSets(v||"",n,plan).map((w,k)=>oneSet(w,R[k]));
  return all.every(t=>t===all[0])?all[0]+", all "+n+" sets":all.join(" / ");
}
// The heaviest set as a number, or NaN if anything isn't a plain weight
const topSet=v=>{const p=v.split("/").map(t=>t.trim()).filter(t=>t!=="–");return p.every(t=>/^\d+(\.\d+)?\s*(kg)?$/i.test(t))?Math.max(...p.map(parseFloat)):NaN};
const runDist=s=>{const b=(s.blocks||[]).find(x=>x.t==="run");return b?b.dist:""};

/* ==================== SESSION CARDS ==================== */

const logItems=s=>s.blocks.flatMap(b=>["sets","station"].includes(b.t)?b.items:[]);
// If the kit was taken, an athlete can say what they did instead. It's saved with the weights as "s" and the
// exercise's position, so {"0":"60","s0":"Leg press"} means 60 on the leg press in place of exercise 0.
const canSwap=s=>s.k==="strength";
// Kept with the weights in the same way: "e" and the position is how hard that exercise felt, "nw" is where a niggle is
// and "nd" is when it came on
const exEffort=(s,i)=>((logs[s.id]||{}).weights||{})["e"+i]||"";
const niggleInfo=s=>{const L=logs[s.id]||{},w=L.weights||{};return {n:L.niggle,where:w.nw||"",when:w.nd||""}};
const swapped=(s,i)=>{const v=((logs[s.id]||{}).weights||{})["s"+i];return typeof v==="string"?v:""};
const didName=(s,i)=>swapped(s,i)||logItems(s)[i].n;
const sameName=(a,b)=>a.trim().toLowerCase()===b.trim().toLowerCase();
// What was lifted the last time this exercise came up in the same session. Goes by name, as exercises can be swapped
function lastTime(s,i,now=didName(s,i)){
  return ALL.filter(o=>o.title===s.title&&o.w<s.w&&logs[o.id]&&logs[o.id].weights).map(o=>{
    const n=logItems(o).length,is=k=>k<n&&sameName(didName(o,k),now),j=is(i)?i:Array.from({length:n},(_,k)=>k).findIndex(is);
    const L=logs[o.id].weights;return {w:o.w,v:j<0?"":L[j]||"",r:j<0?"":L["r"+j]||"",text:j<0?"":didText(logItems(o)[j],L,j)}}).filter(p=>p.v||p.r).pop();
}
const scored=s=>s.blocks.filter(b=>["amrap","fortime","emom"].includes(b.t)).length;
const hasScore=s=>scored(s)>0;

// Where tapping a lift goes. Strength sessions only, and only if VIDS has a link for it.
function vidURL(x,s){
  const u=VIDS[x.n];
  return s.k==="strength"&&u&&/^https:\/\//.test(u)?u:"";
}

const DONE_TAG=`<span class="exdone">${icon("check")}Done</span>`;
// One exercise with its log box. i is its position in the session, which is how weights are stored.
function exHTML(x,s,i,tag="",amount=x.s){
  const fid=s.id+"-w"+i,url=vidURL(x,s),n=setCount(x);
  const name=url?`<a href="${esc(url)}" target="_blank" rel="noopener" aria-label="${esc(x.n)}: watch on YouTube">${icon("play")}<span>${esc(x.n)}</span></a>`:n?`<b class="nm">${esc(x.n)}</b>`:`<label for="${fid}">${esc(x.n)}</label>`;
  return `<div class="ex${n||x.ph==="notes"||x.ph.length>10?" wide":""}">
    <div>${n&&!tag?DONE_TAG:""}${tag?`<i class="tag">${tag}</i>`:""}${name}<span class="r">${esc(amount)}</span>${x.x?`<span class="x">${esc(x.x)}</span>`:""}<span class="prev" id="${s.id}-p${i}"></span></div>
    ${n&&tag?"":n?setsHTML(x,fid,n):`<input id="${fid}" aria-label="${esc(x.n)}, ${esc(x.ph)}" placeholder="${esc(x.ph)}" autocomplete="off">`}
    ${tag?"":rpeHTML(x,s.id+"-e"+i)}${canSwap(s)?swapHTML(x,s.id+"-s"+i):""}
  </div>`;
}
// How hard one exercise felt. A superset has its own at the end, one for each letter
const rpeHTML=(x,id,tag="")=>`<div class="rpe"><label for="${id}">${tag?`<i class="tag">${tag}</i>`:""}Effort (RPE)</label><select id="${id}" aria-label="${esc(x.n)}, effort out of 10"><option value="">Pick</option>${EFFORT_SHORT.map((t,k)=>`<option value="${k+1}">${k+1}: ${t}</option>`).join("")}</select></div>`;
// "3 x 5" in a superset is 3 rounds with 5 in each. Gives {n: rounds, each: "5 reps"}, or null if it isn't written like that
function perRound(x){
  const m=/^(\d+) x (.+)$/.exec(x.s||"");if(!m||!+m[1])return null;
  return {n:+m[1],each:m[2].trim().replace(/^(\d+(?:\s*(?:-|–|to)\s*\d+)?)(?=$|,|\s+(?:each|per)\b)/,"$1 reps").replace(/^1 reps/,"1 rep")};
}
const roundWord=n=>n+(n===1?" round":" rounds");
// A superset, round by round: round 1 is A then B, then round 2, and so on. The boxes save in the same place as any other set
function superHTML(list,s,first){
  const T=list.map((x,k)=>({x,t:"ABCDEFGH"[k],fid:s.id+"-w"+(first+k),n:setCount(x)})),boxed=T.filter(o=>o.n),ids=boxed.map(o=>o.fid);
  boxed.forEach(o=>{SETS[o.fid]={s,x:o.x,i:+o.fid.split("-w").pop(),plan:o.n,n:o.n,tag:o.t,group:ids}});
  // How many rounds, and what to do in each one. If any exercise doesn't say, they all show as written in the plan
  const P=list.map(perRound),clear=P.every(Boolean),top=clear?Math.max(...P.map(p=>p.n)):0,order=T.map(o=>o.t).join(", then ")+", then rest";
  const each=k=>clear?P[k].each+(P[k].n<top?", first "+(P[k].n===1?"round":roundWord(P[k].n))+" only":""):list[k].s;
  return `<div class="super">${boxed.length?DONE_TAG:""}<p class="sshead">Superset: ${clear?roundWord(top):order}</p>${clear?`<p class="sshow">Each round: ${order}.</p>`:""}${T.map((o,k)=>exHTML(o.x,s,first+k,o.t,each(k))).join("")}
    ${boxed.length?`<div class="rounds" id="${ids[0]}-rows">${roundsHTML(ids)}</div>
    ${boxed.map(o=>`<button type="button" class="link same" data-same="${o.fid}" hidden>${o.t}: same ${hasReps(o.x)?"weight ":""}for every round</button><input type="hidden" id="${o.fid}">${repsField(o.fid,o.x)}`).join("")}${setBtns(ids[0],"round")}`:""}${T.map((o,k)=>rpeHTML(o.x,s.id+"-e"+(first+k),o.t)).join("")}</div>`;
}
// Which sets go in which round. Planned sets keep their place, and an added round has every exercise in it,
// even when one was planned for fewer sets than the other
function roundsOf(ids){
  const top=Math.max(...ids.map(f=>SETS[f].plan)),out=[];
  ids.forEach(f=>{const {n,plan}=SETS[f];for(let k=0;k<n;k++){const r=k<plan?k:top+k-plan;(out[r]=out[r]||[]).push([f,k])}});
  return out.filter(Boolean);
}
function roundsHTML(ids){
  return roundsOf(ids).map((list,r)=>`<div class="round"><p><b>Round ${r+1}</b></p>${list.map(([f,k])=>{const o=SETS[f],u=unitOf(o.x);
    return `<div class="rrow${hasReps(o.x)?" two":""}"><span class="who"><i class="tag">${o.tag}</i><span data-ssn="${f}" data-name="${esc(o.x.n)}">${esc(o.x.n)}</span><em data-last="${f}"${u==="kg"?"":" data-plain"}></em></span>${setBox(f,o.x,k,u,r,"round")}</div>`}).join("")}</div>`).join("");
}
function itemsHTML(items,s,first){
  let out="";
  for(let i=0;i<items.length;){
    let j=i+1;while(items[i].ss&&j<items.length&&items[j].ss===items[i].ss)j++;
    out+=j-i>1?superHTML(items.slice(i,j),s,first+i):exHTML(items[i],s,first+i);i=j;
  }
  return out;
}
function swapHTML(x,id){
  return `<div class="swap"><button type="button" class="link" data-swap="${id}" aria-label="Swap ${esc(x.n)}">Swap this</button>
    <div id="${id}-box" hidden><label for="${id}">What did you do instead?</label><input id="${id}" placeholder="like leg press" maxlength="60" autocomplete="off">
    <p class="msg">Pick something similar that doesn't set off a niggle. Not sure? Ask JJ.</p></div></div>`;
}
// Show the box if there's a swap or it was just opened, and cross out the planned exercise once there's a swap
function paintSwap(id,open){
  const e=$(id);if(!e)return;
  const on=!!e.value.trim(),box=$(id+"-box"),b=document.querySelector(`[data-swap="${id}"]`);
  if(open!=null)box.hidden=!open;else if(on)box.hidden=false;else if(!canLog())box.hidden=true;
  b.textContent=box.hidden?"Swap this":on?"Undo swap":"Cancel";e.closest(".ex").classList.toggle("swapped",on);
  document.querySelectorAll(`[data-ssn="${id.replace(/-s(\d+)$/,"-w$1")}"]`).forEach(x=>{x.textContent=on?e.value.trim():x.dataset.name});
}

/* ---------- One row per set: a box, a tick, and Add or Remove set ---------- */

const SETS={};                            // what each set of boxes is for, by field ID. n is how many rows are showing
const setBox=(fid,x,k,u,r=k,word="set")=>`<input data-set="${fid}" aria-label="${esc(x.n)}, ${word} ${r+1}, ${u}" placeholder="${u}" maxlength="12" autocomplete="off">${hasReps(x)?`<input data-reps="${fid}" aria-label="${esc(x.n)}, ${word} ${r+1}, reps, optional" placeholder="reps" inputmode="numeric" maxlength="6" autocomplete="off">`:""}<button type="button" class="tickset" data-tick="${fid}" data-k="${k}" aria-pressed="false" aria-label="${esc(x.n)}, ${word} ${r+1} done">${icon("check")}</button>`;
const setBtns=(fid,word="set")=>`<div class="setbtns"><button type="button" class="link" data-addset="${fid}">Add ${word}</button><button type="button" class="link" data-cutset="${fid}">Remove ${word}</button></div>`;
// The hidden input holds the sets joined together, which is what gets saved.
function setsHTML(x,fid,n){
  const u=unitOf(x),s=ALL.find(o=>fid.startsWith(o.id+"-"));SETS[fid]={s,x,i:+fid.split("-w").pop(),plan:n,n,group:null};
  return `<div class="sets${hasReps(x)?" two":""}"><div class="top" aria-hidden="true"><span>Set</span><span data-lasthead="${fid}"></span>${hasReps(x)?"<span>kg</span><span>Reps</span>":`<span>Today, ${u}</span>`}<span>Done</span></div><div id="${fid}-rows">${rowsHTML(fid)}</div></div>
    <button type="button" class="link same" data-same="${fid}" hidden>Same ${u==="kg"?"weight ":""}for every set</button><input type="hidden" id="${fid}">${repsField(fid,x)}${setBtns(fid)}`;
}
function rowsHTML(fid){
  const o=SETS[fid],u=unitOf(o.x);
  return Array.from({length:o.n},(_,k)=>`<div class="srow"><span>${k+1}</span><em data-last="${fid}"${u==="kg"?"":" data-plain"}></em>${setBox(fid,o.x,k,u)}</div>`).join("");
}
const setBoxes=fid=>[...document.querySelectorAll(`[data-set="${fid}"]`)];
const repBoxes=fid=>[...document.querySelectorAll(`[data-reps="${fid}"]`)];
const repsId=fid=>fid.replace(/-w(\d+)$/,"-r$1"),repsNow=fid=>{const e=$(repsId(fid));return e?e.value:""};
const repsField=(fid,x)=>hasReps(x)?`<input type="hidden" id="${repsId(fid)}">`:"";
// Offer to copy set 1 across while the other sets are empty
function paintSame(fid){
  const b=setBoxes(fid);if(!b.length)return;
  document.querySelector(`[data-same="${fid}"]`).hidden=!canLog()||b.length<2||!b[0].value.trim()||b.slice(1).some(e=>e.value.trim());
}

/* Ticks and the number of rows are only kept on the phone, never in the log: {n: rows, t: ticks, v and r: the weights and reps they go with}.
   If the text has changed since, say on another phone, they're worked out again from what was logged. */
let marks={};
const marksKey=()=>"rep-ticks:"+athlete.id+":"+plan.id;
function setState(fid){
  const v=$(fid).value,r=repsNow(fid),plan=SETS[fid].plan,m=marks[fid],same=m&&m.v===v&&(m.r||"")===r,n=same?m.n:setsIn(plan,v,r);
  if(same&&m.t)return {n,t:m.t};
  const saved=!(fid in drafts)&&!(repsId(fid) in drafts)&&isLogged(SETS[fid].s);   // no ticks used: a set with something logged counts as done
  const R=splitSets(r,n,plan);return {n,t:splitSets(v,n,plan).map((x,k)=>saved&&!!(x||R[k]))};
}
// Save what's in the boxes, with the ticks that go with it
function putSets(fid,vals,t,reps=repBoxes(fid).map(b=>b.value)){
  const e=$(fid),was=e.value,q=$(repsId(fid)),had=q?q.value:"";e.value=joinSets(vals,SETS[fid].plan);if(q)q.value=joinSets(reps,SETS[fid].plan);
  marks[fid]={n:vals.length,t:t.some(Boolean)?t:null,v:e.value,...(q&&q.value?{r:q.value}:{})};
  if(canLog())localStorage.setItem(marksKey(),JSON.stringify(marks));
  if(e.value!==was)e.dispatchEvent(new Event("input",{bubbles:true}));
  if(q&&q.value!==had)q.dispatchEvent(new Event("input",{bubbles:true}));
}
// Tapping the tick on an empty set fills it in: the set above, then the planned reps, then last time
function likelySet(fid,k){
  const x=SETS[fid].x,above=setBoxes(fid).slice(0,k).map(b=>b.value.trim()).filter(Boolean).pop();if(above)return above;
  const plan=unitOf(x)==="kg"||unitOf(x)==="help"?null:/^\d+ x (\d+)(?!\d*\s*-)(?!\d)/.exec(x.s);if(plan)return plan[1];
  const c=document.querySelectorAll(`[data-last="${fid}"]`)[k];return c?(c.dataset.w||"").slice(0,12):"";
}
function tickSet(fid,k){
  const t=[...setState(fid).t],b=setBoxes(fid);t[k]=!t[k];
  if(t[k]&&!b[k].value.trim())b[k].value=likelySet(fid,k);
  putSets(fid,b.map(x=>x.value),t);paintDone(fid);paintSame(fid);
}
// A superset adds or removes a whole round
function changeSets(first,by){
  const ids=SETS[first].group||[first],R=roundsOf(ids),top=Math.max(...ids.map(f=>SETS[f].plan)),want={};
  if(R.length+by<1||R.length+by>MAX_SETS)return;
  if(by<0)R[R.length-1].forEach(([f,k])=>{want[f]=k});
  else if(R.length<top)ids.forEach(f=>{if(SETS[f].plan>R.length)want[f]=R.length+1});    // put back a planned set
  else{const extra=Math.max(0,...ids.map(f=>SETS[f].n-SETS[f].plan))+1;ids.forEach(f=>{want[f]=SETS[f].plan+extra})}
  Object.keys(want).forEach(f=>{
    const vals=setBoxes(f).map(b=>b.value),reps=repBoxes(f).map(b=>b.value),t=[...setState(f).t],n=want[f];
    while(vals.length<n){vals.push("");t.push(false)}
    while(reps.length&&reps.length<n)reps.push("");
    vals.length=t.length=n;if(reps.length)reps.length=n;SETS[f].n=n;putSets(f,vals,t,reps)});
  drawRows(first);
}
// Put the saved weights and reps in their boxes
function fillBoxes(fid,n){
  const plan=SETS[fid].plan,b=setBoxes(fid),r=repBoxes(fid);
  splitSets($(fid).value,n,plan).forEach((v,k)=>{b[k].value=v});
  if(r.length)splitSets(repsNow(fid),n,plan).forEach((v,k)=>{r[k].value=v});
}
function drawRows(fid){
  const o=SETS[fid],ids=o.group||[fid];
  $(ids[0]+"-rows").innerHTML=o.group?roundsHTML(ids):rowsHTML(fid);
  ids.forEach(f=>{const q=SETS[f];fillBoxes(f,q.n);
    if(q.s.k==="strength")paintPrev(q.s,q.i);if(q.group&&$(q.s.id+"-s"+q.i))paintSwap(q.s.id+"-s"+q.i);
    paintSame(f);paintDone(f)});
  $(ids[0]+"-rows").querySelectorAll("input,button").forEach(e=>{e.disabled=!canLog()});
}
// Shade each set that's ticked, and the whole block once every set is
function paintDone(fid){
  const o=SETS[fid],ids=o.group||[fid],t=setState(fid).t;
  document.querySelectorAll(`[data-tick="${fid}"]`).forEach((b,k)=>{b.setAttribute("aria-pressed",!!t[k]);b.parentElement.classList.toggle("on",!!t[k])});
  const rows=$(ids[0]+"-rows"),ticks=[...rows.querySelectorAll("[data-tick]")];
  rows.querySelectorAll(".round").forEach(r=>r.classList.toggle("on",[...r.querySelectorAll("[data-tick]")].every(b=>b.getAttribute("aria-pressed")==="true")));
  rows.closest(o.group?".super":".ex").classList.toggle("alldone",ticks.every(b=>b.getAttribute("aria-pressed")==="true"));
  const n=roundsOf(ids).length,box=rows.closest(o.group?".super":".ex"),cut=box.querySelector("[data-cutset]");
  delete cut.dataset.sure;cut.textContent="Remove "+(o.group?"round":"set");cut.hidden=n<2;box.querySelector("[data-addset]").hidden=n>=MAX_SETS;
}
function paintSets(fid){
  const b=setBoxes(fid);if(!b.length||b.concat(repBoxes(fid)).includes(document.activeElement))return;
  const o=SETS[fid],n=setState(fid).n;
  if(n!==o.n){o.n=n;drawRows(fid);return}
  fillBoxes(fid,n);paintSame(fid);paintDone(fid);
}

// Last time's weights, one beside each set
function paintLast(fid,p){
  const cells=[...document.querySelectorAll(`[data-last="${fid}"]`)];if(!cells.length)return;
  const split=t=>p?splitSets(t,cells.length,SETS[fid].plan):[],v=split(p&&p.v),r=split(p&&p.r);
  cells.forEach((c,k)=>{c.dataset.w=v[k]||"";c.textContent=r[k]?oneSet(v[k],r[k]):v[k]?v[k]+(/^[\d.]+$/.test(v[k])&&!("plain" in c.dataset)?" kg":""):""});
  const head=document.querySelector(`[data-lasthead="${fid}"]`);if(head)head.textContent=p?"Last time":"";   // a superset says it beside each set
}

function blockHTML(b,s,first){
  const h=b.h?`<h4>${esc(b.h)}</h4>`:"";
  if(b.t==="note")return `<div class="blk">${h}<p class="note">${esc(b.text)}</p></div>`;
  if(b.t==="steps")return `<div class="blk">${h}<ol class="steps">${b.items.map(x=>`<li>${esc(x)}</li>`).join("")}</ol></div>`;
  if(b.t==="run")return `<div class="blk runbox"><h4>${esc(b.kind)} run: ${esc(b.dist)}</h4><p class="note">${esc(b.target)}</p></div>`;
  if(["sets","station"].includes(b.t))return `<div class="blk">${h}${itemsHTML(b.items,s,first)}</div>`;
  if(["amrap","fortime","emom"].includes(b.t)){
    const lab={amrap:"AMRAP",fortime:"For time",emom:"EMOM"}[b.t];
    return `<div class="blk"><h4>${lab}${b.cap?" · "+esc(b.cap):""}</h4>${b.items.map(x=>`<div class="ex plain"><span>${esc(x.n)}</span><span class="r">${esc(x.s)}</span></div>`).join("")}
    <div class="timer"><output>0:00</output><button class="btn2" data-timer="${s.id}" data-dir="${b.t==="amrap"?"down":"up"}" data-cap="${b.capS||0}">Start</button></div></div>`}
  return "";
}

// Shown once a niggle scores 1 or more: where it is, and what brought it on
function niggleHTML(s){
  const id=s.id,when=["Before I started",...new Set(logItems(s).map(x=>x.n)),s.k==="run"?"During the run":"During the session","Afterwards","Not sure"];
  return `<div class="nigmore" id="${id}-niggle-more" hidden><label class="q" for="${id}-nw">Where is it?</label><input id="${id}-nw" placeholder="like outside of left knee" maxlength="80" autocomplete="off">
  <label class="q" for="${id}-nd">When did it come on?</label><select id="${id}-nd"><option value="">Pick one</option>${when.map(t=>`<option>${esc(t)}</option>`).join("")}</select></div>`;
}

// Tap buttons for effort and niggles. The hidden input holds the value that gets saved.
function pickHTML(fid,cls,label,from,to){
  const btns=Array.from({length:to-from+1},(_,i)=>`<button type="button" data-pick="${fid}" data-v="${from+i}" aria-pressed="false">${from+i}</button>`).join("");
  return `<p class="q" id="${fid}-l">${label}</p><div class="pick ${cls}" role="group" aria-labelledby="${fid}-l">${btns}</div><input type="hidden" id="${fid}">${cls==="effort"?`<p class="say" id="${fid}-say" role="status"></p>${effortGuide()}`:""}`;
}

function logHTML(s){
  const id=s.id;
  return `<div class="log"><h4>Log this session</h4>
  ${hasScore(s)?`<label class="q" for="${id}-score">Score</label><input id="${id}-score" placeholder="${scored(s)>1?"one for each part, like 25 / 15":"rounds or time"}" autocomplete="off">`:""}
  ${pickHTML(id+"-effort","effort","Whole session: effort out of 10",1,10)}
  ${pickHTML(id+"-niggle","niggle","Niggles out of 10 (0 is none)",0,10)}${niggleHTML(s)}
  <p class="q"><label for="${id}-notes">Notes</label></p>
  <textarea id="${id}-notes" placeholder="Anything JJ should know"></textarea>
  <div class="save" id="${id}-save" data-state="idle"><button type="button" data-save="${id}"><i class="spin"></i>${icon("check")}<span>Save log</span></button><p class="msg" id="${id}-msg" role="status"></p></div>
  <div class="up" id="${id}-up"><label class="upl"><i class="spin"></i>${icon("video")}<span>Upload a form video</span><input type="file" accept="video/*,image/*" data-up="${id}"></label><p class="msg" id="${id}-umsg" role="status"></p></div>
  <div class="clips" id="${id}-clips"></div></div>`;
}

function sessHTML(s){
  if(s.k==="rest")return `<p class="rest">${icon("rest")}<span>${esc(s.text)}</span></p>`;
  let n=0;                                // running exercise position across blocks
  const blocks=s.blocks.map(b=>{const h=blockHTML(b,s,n);if(["sets","station"].includes(b.t))n+=b.items.length;return h}).join("");
  return `<details class="s ${s.k}" id="${s.id}"><summary>
    <span class="tile">${icon(s.k)}</span>
    <span class="st"><b>${esc(s.title)}</b><span>${KIND[s.k]}${s.when?" · "+esc(s.when):""}</span> <span class="done">${icon("check")}Logged</span><span class="unsaved">Not saved yet</span><span class="vids" id="${s.id}-vids"></span></span>
    ${runDist(s)?`<span class="dist">${esc(runDist(s))}</span>`:""}${icon("chev","chev")}</summary>
  <div class="body">${blocks}${logHTML(s)}</div></details>`;
}

/* ==================== PLAN TAB ==================== */

// Panel at the top: today's sessions, or the first one coming up.
function renderHero(){
  const box=$("hero"),n=Math.round((today-START)/864e5);
  const day=i=>W[Math.floor(i/7)].d[i%7];
  let i=Math.max(0,n);
  while(i<W.length*7&&day(i).every(s=>s.k==="rest"))i++;
  box.hidden=n>=W.length*7;
  if(box.hidden)return;
  const rows=i<W.length*7?day(i).filter(s=>s.k!=="rest").map(s=>`<button data-go="${s.id}"><span class="tile">${icon(isLogged(s)?"check":s.k)}</span><span class="st"><b>${esc(s.title)}</b><span>${[runDist(s),s.when,isLogged(s)?"Logged":""].filter(Boolean).map(esc).join(" · ")}</span></span>${icon("go")}</button>`).join(""):"";
  const head=(label,k)=>`<div class="when"><b>${label}</b><span>${dayName(dateOf(Math.floor(k/7),k%7))}</span></div>`;
  const resting=n>=0&&i!==n;
  box.innerHTML=(resting?head("Today",n)+`<p class="restline">${esc(day(n)[0].text)}</p>`:"")
    +(rows?head(n<0?"First session":resting?"Next up":"Today",i)+rows:"");
}

// Week buttons, day strip and "Logged" marks. Runs again whenever her logs change.
function renderMarks(){
  const count=w=>W[w].d.flat().filter(s=>s.k!=="rest");
  $("weeks").innerHTML=W.map((wk,i)=>`<button aria-pressed="${i===cur}" data-w="${i}"><b>Week ${i+1}</b><span class="dates">${weekDates(i)}</span><span class="segs">${count(i).map(s=>`<i class="${isLogged(s)?"on":""}"></i>`).join("")}</span></button>`).join("");
  $("strip").innerHTML=W[cur].d.map((ss,d)=>{
    const dt=dateOf(cur,d),now=+dt===+today;
    const what=ss.map(s=>s.k==="rest"?"rest":s.title+(isLogged(s)?", logged":"")).join(", ");
    return `<button data-day="${d}" class="${now?"now":""}" aria-label="${esc(dayName(dt)+(now?", today":"")+": "+what)}"><span class="d">${DN[d]}</span><b>${dt.getDate()}</b><span class="kinds">${ss.map(s=>isLogged(s)?icon("check","on"):icon(s.k)).join("")}</span></button>`}).join("");
  const all=count(cur);
  $("wcount").textContent=all.filter(isLogged).length+" of "+all.length+" sessions logged";
  all.forEach(s=>{const e=$(s.id);if(!e)return;e.classList.toggle("logged",isLogged(s));
    const v=$(s.id+"-vids"),t=clipCount(s);if(v.textContent!==t)v.innerHTML=t?icon("video")+t:""});
  renderHero();calendar();renderOwn();
}

function renderWeek(){
  $("wtitle").textContent="Week "+(cur+1)+": "+W[cur].t;
  $("wnote").textContent=W[cur].n;
  $("days").innerHTML=W[cur].d.map((ss,d)=>{const dt=dateOf(cur,d);return `<div class="day" id="day-${d}"><div class="dn">${DN[d]}<small>${dt.getDate()} ${month(dt)}</small>${+dt===+today?`<span class="pill">Today</span>`:""}</div><div>${ss.map(sessHTML).join("")}<div data-own-day="${isoDay(dt)}"></div></div></div>`}).join("");
  refresh();
  applyAccess();
}

// Put her saved logs and drafts on the week that's showing.
function refresh(){
  renderMarks();
  W[cur].d.flat().forEach(s=>{if(s.k!=="rest")fill(s)});
}

/* ==================== CALENDAR TAB ==================== */

let calAt=null;                           // first day of the month on screen
function calendar(){
  const last=dateOf(W.length-1,6),first=d=>new Date(d.getFullYear(),d.getMonth(),1);
  const from=first(START),to=first(last);
  const mine={};own.forEach(x=>(mine[x.day]=mine[x.day]||[]).push(x));
  if(!calAt)calAt=first(today);
  if(calAt<from)calAt=from;if(calAt>to)calAt=to;
  const y=calAt.getFullYear(),m=calAt.getMonth(),days=new Date(y,m+1,0).getDate(),lead=(calAt.getDay()+6)%7;
  $("c-month").textContent=calAt.toLocaleDateString("en-GB",{month:"long",year:"numeric"});
  $("c-prev").disabled=calAt<=from;$("c-next").disabled=calAt>=to;$("c-prev").hidden=$("c-next").hidden=+from===+to;
  let all=0,done=0,html=DN.map(d=>`<span class="dh" aria-hidden="true">${d}</span>`).join("")+"<span></span>".repeat(lead);
  for(let n=1;n<=days;n++){
    const dt=new Date(y,m,n),k=Math.round((dt-START)/864e5),now=+dt===+today?" now":"",xs=mine[isoDay(dt)]||[];
    const ownIcons=xs.map(x=>`<i class="own"><span class="tile">${icon(x.kind)}</span></i>`).join("");
    if(k<0||k>=W.length*7){html+=`<span class="cd off${now}"><b>${n}</b>${ownIcons}</span>`;continue}
    const ss=W[Math.floor(k/7)].d[k%7],real=ss.filter(s=>s.k!=="rest");
    all+=real.length;done+=real.filter(isLogged).length;
    const what=ss.map(s=>s.k==="rest"?"rest":s.title+(isLogged(s)?", logged":"")).concat(xs.map(x=>x.title+", added")).join(", ");
    html+=`<button type="button" class="cd${now}" data-cal="${k}" aria-label="${esc(dayName(dt)+(now?", today":"")+": "+what)}"><b>${n}</b>${ss.map(s=>s.k==="rest"?`<i class="none">${icon("rest")}</i>`:`<i class="${s.k}${isLogged(s)?" on":""}"><span class="tile">${icon(isLogged(s)?"check":s.k)}</span></i>`).join("")}${ownIcons}</button>`;
  }
  $("c-grid").innerHTML=html;
  const shown=own.filter(x=>x.day.startsWith(isoDay(calAt).slice(0,7)));
  $("c-own-h").hidden=!shown.length;$("c-own-h").textContent=canLog()?"Workouts you've added":"Workouts "+athlete.name+" added";
  keepOpen($("c-own"),shown.map(x=>ownHTML(x,true)).join(""));
  $("own-add").hidden=!canLog();$("own-add").querySelector("span").textContent=ownDraft()?"Finish adding your workout":"Add a workout";
  $("c-count").textContent=done+" of "+all+" sessions logged";
}

/* ==================== HER OWN WORKOUTS ==================== */

const OWN_KIND={run:"Run",class:"Class",strength:"Strength",other:"Other"};
function ownHTML(x,withDay){
  const line=[withDay&&dayName(parseDay(x.day)),OWN_KIND[x.kind],x.minutes&&x.minutes+" min",x.effort&&"Effort "+x.effort].filter(Boolean).join(" · ");
  return `<details class="s own" data-own="${esc(x.id)}"><summary><span class="tile">${icon(x.kind)}</span><span class="st"><b>${esc(x.title)}</b><span>${esc(line)}</span></span>${icon("chev","chev")}</summary>
  <div class="body"><p class="note">${esc(x.notes||"No notes.")}</p>${canLog()?`<button type="button" class="btn2" data-own-edit="${esc(x.id)}">Edit or delete</button>`:""}</div></details>`;
}
// Redraw a list without closing the ones she has open
function keepOpen(box,html){
  const open=[...box.querySelectorAll("details[open]")].map(d=>d.dataset.own);
  box.innerHTML=html;box.querySelectorAll("details").forEach(d=>{d.open=open.includes(d.dataset.own)});
}
function renderOwn(){
  document.querySelectorAll("[data-own-day]").forEach(b=>keepOpen(b,own.filter(x=>x.day===b.dataset.ownDay).map(x=>ownHTML(x)).join("")));
}

// The form. What she types stays on the phone until it's saved or cancelled.
const ownKey=()=>"rep-drafts:own:"+athlete.id;
const ownDraft=()=>{const d=canLog()&&stored(localStorage,ownKey());return d&&d.id?d:null};
const OWN_FIELDS=["day","kind","title","minutes","effort","notes"];
let ownId=null,ownBusy=false;
function ownRange(){const a=dateOf(W.length-1,6);return [isoDay(new Date(START.getFullYear(),START.getMonth(),1)),isoDay(new Date(a.getFullYear(),a.getMonth()+1,0))]}
const newId=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
function openOwn(id){
  if(!canLog())return;
  const draft=ownDraft(),[min,max]=ownRange(),t=isoDay(today);
  const x=draft&&(!id||draft.id===id)?draft:own.find(o=>o.id===id)||{id:newId(),day:t<min?min:t>max?max:t};
  ownId=x.id;
  $("own-day").min=min;$("own-day").max=max;
  OWN_FIELDS.forEach(f=>{$("own-"+f).value=x[f]??""});paintPick("own-kind");paintPick("own-effort");
  const saved=own.some(o=>o.id===ownId);
  $("own-h").textContent=saved?"Edit workout":"Add a workout";$("own-del").hidden=!saved;
  resetOwnDelete();ownSay("");$("own").showModal();$("own").scrollTop=0;
}
const ownSay=(t,bad)=>{$("own-msg").textContent=t;$("own-msg").classList.toggle("bad",!!bad)};
const resetOwnDelete=()=>{delete $("own-del").dataset.sure;$("own-del").textContent="Delete this workout"};
const ownForm=()=>Object.fromEntries([["id",ownId],...OWN_FIELDS.map(f=>[f,$("own-"+f).value])]);
function closeOwn(){localStorage.removeItem(ownKey());$("own").close()}
async function saveOwn(){
  if(ownBusy)return;
  const v=ownForm(),[min,max]=ownRange(),mins=v.minutes.trim();
  const say=(t,f)=>{ownSay(t,true);const e=$(f);if(e)e.focus()};
  if(!v.day)return say("Pick a date.","own-day");
  if(v.day<min||v.day>max)return say("Pick a date between "+dayName(parseDay(min))+" and "+dayName(parseDay(max))+".","own-day");
  if(!v.kind)return say("Pick a type.");
  if(!v.title.trim())return say("Say what you did.","own-title");
  if(mins&&!(/^\d+$/.test(mins)&&+mins>=1&&+mins<=1440))return say("Minutes should be a whole number, like 45.","own-minutes");
  const row={id:v.id,day:v.day,kind:v.kind,title:v.title.trim(),minutes:mins?+mins:null,effort:v.effort?+v.effort:null,notes:v.notes.trim()};
  await ownDo("Saving…",async()=>{const x=await Data.saveOwn(athlete.id,row);own=own.filter(o=>o.id!==x.id).concat(x).sort((a,b)=>a.day<b.day?-1:a.day>b.day?1:0);calAt=parseDay(x.day.slice(0,8)+"01")},"Couldn't save just now. What you typed is kept on this phone. Try again in a minute.");
}
async function deleteOwn(){
  const b=$("own-del"),id=ownId;if(ownBusy)return;
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent="Tap again to delete it for good";return}
  await ownDo("Deleting…",async()=>{await Data.deleteOwn(id);own=own.filter(o=>o.id!==id)},"Couldn't delete it just now. Try again in a minute.");
  resetOwnDelete();
}
async function ownDo(text,work,failed){
  ownBusy=true;$("own-save").disabled=$("own-del").disabled=$("own-cancel").disabled=true;ownSay(text);
  try{await work();closeOwn();renderMarks()}
  catch(e){const p=problem(e,failed);ownSay(text==="Deleting…"&&p.startsWith("No connection")?"No connection, so it hasn't been deleted. Try again when you're back online.":p,true)}
  ownBusy=false;$("own-save").disabled=$("own-del").disabled=$("own-cancel").disabled=false;
}
$("own-add").addEventListener("click",()=>openOwn());
$("own-cancel").addEventListener("click",()=>{closeOwn();calendar()});
$("own").addEventListener("cancel",e=>{if(ownBusy)e.preventDefault()});   // Escape closes it but keeps the draft
$("own").addEventListener("close",()=>{if(plan)calendar()});
$("own-form").addEventListener("submit",e=>{e.preventDefault();saveOwn()});
$("own-del").addEventListener("click",deleteOwn);
$("own-form").addEventListener("input",()=>{ownSay("");resetOwnDelete();localStorage.setItem(ownKey(),JSON.stringify(ownForm()))});

/* ==================== LOG FORM ==================== */

function fieldIds(s){const ids=logItems(s).flatMap((x,i)=>["r","w","e",...(canSwap(s)?["s"]:[])].map(k=>s.id+"-"+k+i));if(hasScore(s))ids.push(s.id+"-score");return ids.concat(["effort","niggle","nw","nd","notes"].map(k=>s.id+"-"+k))}

function fill(s){
  const L=logs[s.id];
  fieldIds(s).forEach(fid=>{const e=$(fid);if(!e||e===document.activeElement)return;
    if(fid in drafts)e.value=drafts[fid];
    else if(L){const k=fid.slice(s.id.length+1);const v=/^w\d+$/.test(k)?(L.weights||{})[k.slice(1)]:/^([rse]\d+|nw|nd)$/.test(k)?(L.weights||{})[k]:L[k];e.value=v==null?"":String(v)}
    paintPick(fid);paintSets(fid);if(/-s\d+$/.test(fid))paintSwap(fid)});
  // Strength: show what she lifted last time on the same session
  if(s.k==="strength")logItems(s).forEach((x,i)=>paintPrev(s,i));
  const box=$(s.id+"-clips"),clips=clipsOf(s);
  const key=clips.map(c=>c.id+(c.removed?"-":"")).join();
  if(box&&box.dataset.key!==key){           // only rebuild when clips change, so a playing video isn't cut off
    box.dataset.key=key;box.replaceChildren();
    clips.forEach(c=>box.append(clipEl(c,s)))}
  showSaveState(s);
}

function paintPrev(s,i){
  const x=logItems(s)[i],now=$(s.id+"-s"+i).value.trim(),p=lastTime(s,i,now||x.n);   // goes by the swap, if there is one
  paintLast(s.id+"-w"+i,p);
  $(s.id+"-p"+i).textContent=p&&!setCount(x)?"Week "+(p.w+1)+": "+p.text:"";
}

// One video or photo. The private link is fetched when the clip is drawn, and once more if it has expired.
function clipEl(c,s){
  if(c.removed)return el("p","msg gone",(canLog()?"JJ has watched this ":"You removed this ")+(/^image\//.test(c.type||"")?"photo":"video")+(canLog()?" and removed it to save space.":" on "+dayName(new Date(c.removed))+"."));
  const isImg=/^image\//.test(c.type||""),e=document.createElement(isImg?"img":"video"),wrap=document.createElement("div");
  let tries=0;
  const load=()=>Data.clipUrl(c.id).then(u=>{e.src=isImg?u:u+"#t=0.1"},()=>fail("Couldn't load this clip. Reopen the app to try again."));
  const fail=t=>{const p=document.createElement("p");p.className="msg";p.textContent=t;wrap.replaceChildren(p)};
  e.onerror=()=>{if(!e.getAttribute("src"))return;if(tries++)fail("This clip won't play in this browser. Try it on a phone.");else load()};
  if(isImg)e.alt=String(c.name||"Form photo");else{e.controls=true;e.playsInline=true;e.preload="metadata"}
  wrap.append(e);load();
  if(me.role!=="coach")return wrap;
  const all=document.createElement("div");all.append(wrap,clipTools(c,s));return all;
}

// Coach only: save a copy of a clip, or remove it from the app to free up space
function clipTools(c,s){
  const who=athlete,p=plan,box=el("div","ctools"),keep=el("button","btn2","Save a copy"),bin=el("button","btn2 bin","Remove from app"),msg=el("p","msg");
  keep.type=bin.type="button";msg.setAttribute("role","status");box.append(keep,bin,msg);
  const day=isoDay(dateOf(s.w,DN.findIndex(d=>s.id.includes("-"+d.toLowerCase()+"-"))));
  const ext=(/\.[a-z0-9]{1,5}$/i.exec(c.id)||[""])[0],n=clipsOf(s).findIndex(x=>x.id===c.id)+1;
  const name=(who.name+" "+day+" "+s.title+" "+n).replace(/[^\p{L}\p{N} -]+/gu," ").replace(/\s+/g," ").trim()+ext;
  keep.addEventListener("click",async()=>{
    keep.disabled=true;msg.textContent="Getting it…";
    try{const a=document.createElement("a");a.href=await Data.saveLink(c.id,name);a.click();msg.textContent="Check your Downloads folder for \""+name+"\"."}
    catch(e){msg.textContent="Couldn't download it. Check your connection and try again."}
    keep.disabled=false;
  });
  bin.addEventListener("click",async()=>{
    if(!bin.dataset.sure){bin.dataset.sure=1;bin.textContent="Tap again to remove it for good";msg.textContent="It can't be undone. Save a copy first if you want to keep it.";return}
    bin.disabled=keep.disabled=true;msg.textContent="Removing…";
    try{
      const clips=await Data.removeClip(who.id,p.id,s.id,c.id);
      if(athlete===who&&plan===p){logs[s.id]={...logs[s.id],clips};if($("screen-coach").hidden)refresh();else drawCoach()}
    }catch(e){
      delete bin.dataset.sure;bin.textContent="Remove from app";bin.disabled=keep.disabled=false;
      msg.textContent=e.fileGone?"The video is gone, but the log wasn't updated. Tap Remove again to finish.":"It hasn't been removed. Check your connection and try again.";
    }
  });
  return box;
}


function paintPick(fid){
  const v=$(fid).value,say=$(fid+"-say"),more=$(fid+"-more");
  if(more)more.hidden=!(v>0);
  if(say)say.textContent=v?v+": "+EFFORT[v-1]:"";
  document.querySelectorAll(`[data-pick="${fid}"]`).forEach(b=>{
    b.setAttribute("aria-pressed",b.dataset.v===v);
    b.classList.toggle("under",v!==""&&+b.dataset.v<+v)});
}

// idle, dirty (typed but not saved), saving, saved or error
function showSaveState(s){
  const box=$(s.id+"-save");if(!box)return;
  const n=notice[s.id],dirty=fieldIds(s).some(f=>f in drafts);
  let state="idle",text="";
  if(busy[s.id]){state="saving"}
  else if(n&&!n.ok){state="error";text=n.text}
  else if(dirty){state="dirty";text="Not saved yet"}
  else if(n){state="saved";text=n.text}
  else if(isLogged(s)){const d=new Date(logs[s.id].savedAt);state="saved";text="Logged "+d.toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"})}
  box.dataset.state=state;
  box.querySelector("button span").textContent={saving:"Saving…",saved:"Saved"}[state]||"Save log";
  $(s.id+"-msg").textContent=text;
  $(s.id).classList.toggle("unsaved-work",dirty&&!busy[s.id]);
}

function applyAccess(){
  // Coach view, or no consent yet: everything shows, nothing can be changed
  const ok=canLog();
  document.body.classList.toggle("can-upload",ok);document.body.classList.toggle("read-only",!ok);
  document.querySelectorAll("#days input,#days select,#days textarea,#days [data-pick],#days [data-save],#days [data-swap],#days [data-tick]").forEach(e=>e.disabled=!ok);
}

// What to tell her when something doesn't save
const problem=(e,other)=>({
  offline:"No connection, so this isn't saved yet. What you typed is kept on this phone. Try again when you're back online.",
  denied:"You can't save here yet. Let JJ know.",
  loggedout:"You've been logged out. Log in again to save. What you typed is kept on this phone.",
}[navigator.onLine===false?"offline":e&&e.kind]||other);

/* What hasn't been filled in yet, in plain words. A set counts if it's ticked or has something in it. */
function missing(s){
  const out=[],noEffort=[],val=k=>$(s.id+"-"+k).value.trim();
  logItems(s).forEach((x,i)=>{
    const fid=s.id+"-w"+i,name=canSwap(s)&&val("s"+i)||x.n,n=setCount(x)?SETS[fid].n:0;let any=!!val("w"+i)||!!val("e"+i);
    if(n){const t=setState(fid).t,R=repBoxes(fid),done=setBoxes(fid).filter((b,k)=>t[k]||b.value.trim()||R[k]&&R[k].value.trim()).length;any=done>0;
      if(any&&done<n)out.push(name+": "+done+" of "+n+" sets done")}
    if(!any)out.push(name+": not done");else if(!val("e"+i))noEffort.push(name)});
  if(noEffort.length)out.push("Effort for "+(noEffort.length>3?noEffort.length+" exercises":noEffort.join(", ")));
  if(hasScore(s)&&!val("score"))out.push("Your score");
  if(!val("effort"))out.push("Effort for the whole session");
  if(!val("niggle"))out.push("Niggles (tap 0 if you have none)");else if(+val("niggle")){if(!val("nw"))out.push("Where the niggle is");if(!val("nd"))out.push("When the niggle came on")}
  return out;
}
let asking=null;                          // the session waiting on "Are you sure?"
function askFirst(id,list){
  asking=id;$("sure-list").replaceChildren(...list.map(t=>el("li","",t)));$("sure").showModal();$("sure").scrollTop=0;
}
$("sure-go").addEventListener("click",()=>{const id=asking;$("sure").close();if(id)save(id,true)});
$("sure-no").addEventListener("click",()=>$("sure").close());
$("sure").addEventListener("close",()=>{asking=null});

async function save(id,sure){
  const s=ALL.find(x=>x.id===id);if(!s||busy[id]||!canLog())return;
  if(!sure){const list=missing(s);if(list.length){askFirst(id,list);return}}
  const weights={};logItems(s).forEach((x,i)=>{const v=$(id+"-w"+i).value.trim().slice(0,150);if(v)weights[i]=v;
    const w=canSwap(s)?$(id+"-s"+i).value.trim().slice(0,60):"";if(w)weights["s"+i]=w[0].toUpperCase()+w.slice(1);
    const e=$(id+"-e"+i).value;if(e)weights["e"+i]=e;
    const r=$(id+"-r"+i);if(r&&r.value.trim())weights["r"+i]=r.value.trim().slice(0,150)});
  if(+$(id+"-niggle").value)["nw","nd"].forEach(k=>{const v=$(id+"-"+k).value.trim().slice(0,80);if(v)weights[k]=v});
  const num=e=>e.value===""?null:Number(e.value);
  const doc={sid:id,week:s.w+1,title:s.title,weights,effort:num($(id+"-effort")),niggle:num($(id+"-niggle")),notes:$(id+"-notes").value.trim().slice(0,2000),savedAt:Date.now()};
  if(hasScore(s))doc.score=$(id+"-score").value.trim().slice(0,40);
  const sent={...drafts};                 // so anything typed while saving stays a draft
  busy[id]=true;delete notice[id];showSaveState(s);
  try{
    logs[id]=await Data.saveLog(athlete.id,plan.id,doc);
    fieldIds(s).forEach(f=>{if(drafts[f]===sent[f])delete drafts[f]});keepDrafts();
    notice[id]={ok:true,text:"Saved. JJ can see it now."};
  }catch(e){notice[id]={ok:false,text:problem(e,"Couldn't save just now. What you typed is kept on this phone. Try again in a minute.")}}
  delete busy[id];refresh();
}

async function upload(id,file){
  const s=ALL.find(x=>x.id===id);if(!s||!canLog())return;
  const say=(t,on)=>{const m=$(id+"-umsg");if(m){m.textContent=t;$(id+"-up").classList.toggle("busy",!!on)}};
  if(!/^(video|image)\//.test(file.type)){say("That file isn't a video or photo.");return}
  if(file.size>Data.MAX_MB*1024*1024){say("That clip is over "+Data.MAX_MB+" MB. Trim it to the key set and try again.");return}
  say("Uploading… keep the app open",true);
  try{
    logs[id]=await Data.upload(athlete.id,plan.id,s,file,p=>say("Uploading… "+p+"%. Keep the app open",true));
    say("Uploaded. JJ will take a look.");refresh();
  }catch(e){say(navigator.onLine===false?"The connection dropped, so the video didn't upload. Try again when you're back online.":"Upload didn't work. Try again, or try a shorter clip.")}
}

const timers=new Map();                   // by button, as a session can have more than one
function timer(btn){
  const out=btn.previousElementSibling,down=btn.dataset.dir==="down",cap=+btn.dataset.cap||0;
  const stop=()=>{clearInterval(timers.get(btn));timers.delete(btn);btn.textContent="Start"};
  if(timers.has(btn))return stop();
  const t0=Date.now();btn.textContent="Stop";
  timers.set(btn,setInterval(()=>{
    if(!btn.isConnected)return stop();    // the week was redrawn
    let s=Math.floor((Date.now()-t0)/1000);if(cap)s=Math.min(s,cap);
    const show=down&&cap?cap-s:s;
    out.value=Math.floor(show/60)+":"+String(show%60).padStart(2,"0");
    if(cap&&s===cap)stop();
  },250));
}

/* ==================== PROGRESS TAB ==================== */

// Small helper: make an element with a class and plain text (never HTML)
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};

function progress(){
  // Runs: one column per week, one tile per run. Tap a tile to open it.
  const runs=ALL.filter(s=>s.k==="run"||/5k time trial/.test(s.title));
  const goal=settings.runGoal||runs.length;
  $("p-runs-card").hidden=!goal;            // no runs in this plan
  $("p-runs-h").textContent=settings.runHeading||"Runs";$("p-goal").textContent=settings.runGoalText||"";
  $("p-runs").textContent=Math.min(runs.filter(isLogged).length,goal);$("p-of").textContent="of "+goal;
  $("p-grid").innerHTML=W.map((_,w)=>`<div class="col"><span class="wk">Week ${w+1}</span>${runs.filter(s=>s.w===w).map(s=>`<button data-go="${s.id}" class="${isLogged(s)?"on":""}" aria-label="Week ${w+1}, ${esc(s.title)} ${esc(runDist(s))}${isLogged(s)?", logged":""}">${icon(isLogged(s)?"check":"run")}${esc(runDist(s)||"5k trial")}</button>`).join("")}</div>`).join("");

  // Baselines
  const t=(sidv,i)=>{const L=logs[sidv];return L&&L.weights&&L.weights[i]?String(L.weights[i]):"–"};
  const tests=settings.baselines||[],cols=settings.baselineCols||["First","Retest"];
  $("p-base").hidden=!tests.length;$("p-col1").textContent=cols[0];$("p-col2").textContent=cols[1];
  const rows=tests.map(b=>[b.test,t(b.sid,b.i)]);
  $("p-tests").replaceChildren(...rows.map(r=>{const tr=el("tr");[r[0],r[1],"–"].forEach(v=>tr.append(el("td",v==="–"?"none":"",v)));return tr}));
  drawLifts();
}
function drawLifts(){
  // Latest weight per exercise, with a bar per week when every entry is a plain number
  const lifts=Object.create(null);           // no built-in names, as an athlete can type any
  ALL.filter(s=>s.k==="strength").forEach(s=>{const L=logs[s.id];if(!L||!L.weights)return;
    logItems(s).forEach((x,i)=>{if(L.weights[i]){const n=didName(s,i);(lifts[n]=lifts[n]||[]).push({v:String(L.weights[i]),w:s.w,x})}})});
  const names=Object.keys(lifts),before=Object.create(null);   // before: lifts imported from before the app, by lower-case name
  pastLifts().forEach(x=>{const k=x.name.toLowerCase();(before[k]=before[k]||{n:x.name,list:[]}).list.push({v:x.done,when:shortDay(x.day),kg:x.in_kg})});
  const only=Object.values(before).filter(b=>!names.some(n=>sameName(n,b.n)));
  $("p-lnone").style.display=names.length||only.length?"none":"block";
  $("p-lifts").replaceChildren(...names.map(n=>{
    const old=before[n.trim().toLowerCase()];
    if(old)return liftRow(n,old.list.concat(lifts[n].map(o=>({v:o.v,when:"Week "+(o.w+1),kg:o.x.ph==="kg used"}))));
    const list=lifts[n],last=list[list.length-1],row=el("div","lift");
    const nums=list.map(o=>topSet(o.v)),max=Math.max(...nums);
    const bars=el("span","bars");bars.setAttribute("aria-hidden","true");
    if(max>0)for(let w=0;w<W.length;w++){const k=list.findIndex(o=>o.w===w),b=el("i",k<0?"":list[k]===last?"last":"on");b.style.height=(k<0?0:nums[k]/max*100)+"%";bars.append(b)}
    const top=nums[nums.length-1],many=last.x.ph==="kg used"&&last.v.includes("/")&&top>=0;
    const v=el("span","v",many?top+" kg":amount(last.x,last.v));if(many)v.append(el("small","",last.v));v.append(el("small","","Week "+(last.w+1)));
    row.append(el("span","n",n),bars,v);return row}),
    ...(only.length&&names.length?[el("h4","hold","Before this plan")]:[]),...only.map(b=>liftRow(b.n,b.list)));
}

/* ==================== TABS, TAPS AND RELOADS ==================== */

function tab(name){
  [["plan","t-plan","v-plan"],["cal","t-cal","v-cal"],["ready","t-ready","v-ready"],["prog","t-prog","v-prog"],["food","t-food","v-food"]].forEach(([n,t,v])=>{$(t).setAttribute("aria-selected",n===name);$(v).style.display=n===name?"block":"none"});
  if(name==="prog"){progress();loadHistory()}if(name==="ready"){$("garmin-msg").textContent="";garmin();loadReadiness()}if(name==="food")loadFood();snap();
}
// Survives a refresh: the week and tab for this visit, and anything typed but not saved until it's saved
const draftKey=()=>"rep-drafts:"+athlete.id+":"+plan.id;
function snap(){sessionStorage.setItem("rep-view",JSON.stringify({plan:plan.id,cur,tab:document.querySelector("nav [aria-selected=true]").id}))}
function keepDrafts(){
  if(!canLog())return;
  if(Object.keys(drafts).length)localStorage.setItem(draftKey(),JSON.stringify(drafts));else localStorage.removeItem(draftKey());
}
const stored=(box,key)=>{try{return JSON.parse(box.getItem(key))||{}}catch(e){return {}}};

const glide=e=>e.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"auto":"smooth",block:"start"});
function openSession(id){
  const s=ALL.find(x=>x.id===id);if(!s)return;
  if(cur!==s.w){cur=s.w;renderWeek()}
  tab("plan");$(id).open=true;glide($(id));$(id).querySelector("summary").focus({preventScroll:true});
}

document.addEventListener("click",e=>{
  const hit=a=>e.target.closest("["+a+"]");
  const w=hit("data-w");if(w){cur=+w.dataset.w;renderWeek();snap();document.querySelector(`[data-w="${cur}"]`).focus({preventScroll:true});return}
  const dy=hit("data-day");if(dy){glide($("day-"+dy.dataset.day));return}
  const oe=hit("data-own-edit");if(oe){openOwn(oe.dataset.ownEdit);return}
  const cd=hit("data-cal");if(cd){          // open that day in the plan
    const k=+cd.dataset.cal,w=Math.floor(k/7);if(cur!==w){cur=w;renderWeek()}
    tab("plan");const d=$("day-"+k%7);glide(d);const f=d.querySelector("summary");if(f)f.focus({preventScroll:true});return}
  if(hit("id=c-prev")||hit("id=c-next")){calAt=new Date(calAt.getFullYear(),calAt.getMonth()+(hit("id=c-next")?1:-1),1);calendar();return}
  const sm=hit("data-same");if(sm){
    const b=setBoxes(sm.dataset.same);b.forEach(x=>{x.value=b[0].value});
    b[0].dispatchEvent(new Event("input",{bubbles:true}));return}
  const tk=hit("data-tick");if(tk){tickSet(tk.dataset.tick,+tk.dataset.k);return}
  const ad=hit("data-addset");if(ad){changeSets(ad.dataset.addset,1);return}
  const ct=hit("data-cutset");if(ct){       // ask first if there's something in the set that would go
    const f=ct.dataset.cutset,R=roundsOf(SETS[f].group||[f]),n=R.length;
    if(!ct.dataset.sure&&R[n-1].some(([i,k])=>[setBoxes(i)[k],repBoxes(i)[k]].some(b=>b&&b.value.trim()))){ct.dataset.sure=1;ct.textContent="Tap again to remove "+(SETS[f].group?"round ":"set ")+n;return}
    changeSets(f,-1);return}
  const go=hit("data-go");if(go){openSession(go.dataset.go);return}
  const pk=hit("data-pick");if(pk){         // tap again to clear
    const i=$(pk.dataset.pick);i.value=i.value===pk.dataset.v?"":pk.dataset.v;paintPick(i.id);
    i.dispatchEvent(new Event("input",{bubbles:true}));return}
  const sw=hit("data-swap");if(sw){          // open the box, or clear the swap
    const id=sw.dataset.swap,i=$(id),was=i.value,open=$(id+"-box").hidden;
    if(!open)i.value="";
    paintSwap(id,open);if(open)i.focus();else if(was)i.dispatchEvent(new Event("input",{bubbles:true}));return}
  const sv=hit("data-save");if(sv){save(sv.dataset.save);return}
  const tm=hit("data-timer");if(tm){timer(tm);return}
  const tb=e.target.closest("nav button");if(tb){tab({"t-plan":"plan","t-cal":"cal","t-ready":"ready","t-prog":"prog","t-food":"food"}[tb.id]);scrollTo(0,0)}
});
document.addEventListener("input",e=>{
  if(e.target.dataset.set||e.target.dataset.reps){   // a set box: update the joined value, which then counts as typed
    const fid=e.target.dataset.set||e.target.dataset.reps;putSets(fid,setBoxes(fid).map(b=>b.value),setState(fid).t);paintSame(fid);paintDone(fid);return}
  if(!e.target.id||!/^w\d+-/.test(e.target.id))return;
  drafts[e.target.id]=e.target.value;keepDrafts();
  const s=ALL.find(x=>e.target.id.startsWith(x.id+"-"));
  if(s){delete notice[s.id];showSaveState(s);
    const m=/-s(\d+)$/.exec(e.target.id);if(m){paintSwap(e.target.id);paintPrev(s,+m[1])}}
});
document.addEventListener("change",e=>{const u=e.target.closest("[data-up]");if(u&&u.files[0]){upload(u.dataset.up,u.files[0]);u.value=""}});

// Coming back to the app: move the "today" marker, and pick up anything new
let checkedAt=0;
document.addEventListener("visibilitychange",()=>{
  if(document.hidden||!plan||$("screen-app").hidden)return;
  const t=new Date();t.setHours(0,0,0,0);
  if(+t!==+today){if(cur===weekOf(today))cur=weekOf(t);today=t;renderWeek()}
  if(Date.now()-checkedAt>30000){loadLogs().catch(()=>{});getCheckIns();checkAgain().catch(()=>{})}
});

/* ==================== OPENING THE APP ==================== */

// Only one of these shows at a time: loading, login, consent, check (the health check), deal (the coaching agreement), coach, app
function show(name){
  ["loading","login","consent","check","deal","coach","app"].forEach(n=>$("screen-"+n).hidden=n!==name);
  scrollTo(0,0);
}
function loadingText(t,retry){$("loadmsg").textContent=t;$("retry").hidden=!retry;$("loadspin").hidden=!!retry;show("loading")}

async function boot(){
  if(!Data.ready){loadingText("This app isn't connected yet. Add the Supabase details to config.js.");$("loadspin").hidden=true;return}
  loadingText("Loading…");
  try{
    const id=await Data.userId();
    if(!id){show("login");return}
    me=await Data.profile(id);
    if(!me){loadingText("You're logged in, but your training isn't set up yet. Let JJ know.",true);$("loadlogout").hidden=false;return}
    if(me.role==="coach")await openCoach();
    else if(!me.consent_at)show("consent");
    else await enter();
  }catch(e){
    if(e.kind==="loggedout"){await Data.logOut();show("login");return}
    loadingText(e.kind==="offline"||navigator.onLine===false?"Can't connect. Check your signal and try again.":"Something went wrong. Try again in a minute.",true);
  }
}

async function loadLogs(){
  const who=athlete.id,which=plan.id,[got,mine,all]=await Promise.all([Data.logs(who,which),Data.ownWorkouts(who),Data.plans(who)]);
  if(!athlete||athlete.id!==who||plan.id!==which)return;      // moved on while it was loading
  Object.keys(busy).forEach(id=>{if(logs[id])got[id]=logs[id]}); // don't undo a save in progress
  own=mine;logs=got;checkedAt=Date.now();
  const p=all.find(x=>x.id===which),typing=document.activeElement&&document.activeElement.closest("#days input,#days select,#days textarea");
  if(p&&!typing&&!Object.keys(busy).length&&JSON.stringify(p.data)!==JSON.stringify(plan.data)){   // JJ has changed the plan
    const week=cur,open=[...document.querySelectorAll("#days details[open]")].map(e=>e.id);
    plans=all;usePlan(p);cur=week;renderWeek();open.forEach(id=>{const e=$(id);if(e)e.open=true});
  }else refresh();
  if($("v-prog").style.display==="block")progress();if($("v-ready").style.display==="block")loadReadiness();if($("v-food").style.display==="block")loadFood();
}

async function openAthlete(p){
  loadingText("Loading…");
  athlete=p;plans=await Data.plans(p.id);
  const coach=me.role==="coach";
  $("who").textContent=p.name+"'s training";document.title=p.name+"'s training";
  $("coachbar").hidden=!coach;
  $("coachmsg").textContent=coach?"You can look, but only "+p.name+" can log.":"";
  $("danger").hidden=!coach;$("delname").value="";$("delmsg").textContent="";$("delwho").textContent=p.name;
  $("noconsent").hidden=coach||!!me.consent_at;dealLinks();ciCard();getCheckIns();
  if(!plans.length){
    if(coach){show("coach");$("coachlist-msg").textContent=p.name+" doesn't have a plan yet.";return}
    loadingText("Your plan isn't here yet. JJ is still putting it together.",true);$("loadlogout").hidden=false;return;
  }
  await openFood(p);
  const seen=stored(sessionStorage,"rep-view");
  await openPlan(plans.find(x=>x.id===seen.plan)||currentPlan(),seen);
}

async function openPlan(p,seen={}){
  usePlan(p);
  logs={};own=[];busy={};notice={};drafts=canLog()?stored(localStorage,draftKey()):{};marks=canLog()?stored(localStorage,marksKey()):{};
  if(seen.plan===p.id&&W[seen.cur])cur=seen.cur;
  $("intro").textContent=settings.intro||"";$("intro").hidden=!settings.intro;
  $("blockpick").hidden=plans.length<2;
  $("blocks").replaceChildren(...plans.map(x=>{const o=el("option","",x.block);o.value=x.id;o.selected=x.id===p.id;return o}));
  await loadLogs0();
  show("app");
  tab(seen.plan===p.id&&{"t-prog":"prog","t-ready":"ready","t-cal":"cal","t-food":foodOn()?"food":""}[seen.tab]||"plan");
}
// First load: draw the week, then put her logs on it
async function loadLogs0(){[logs,own]=await Promise.all([Data.logs(athlete.id,plan.id),Data.ownWorkouts(athlete.id)]);checkedAt=Date.now();renderWeek()}

/* ==================== LOGIN ==================== */

let email="",sentAt=0;
async function sendCode(){
  const b=$("sendcode"),m=$("loginmsg");
  b.disabled=true;m.textContent="Sending…";
  try{
    await Data.sendCode(email);
    sentAt=Date.now();m.textContent="";$("codefor").textContent=email;
    $("emailform").hidden=true;$("codeform").hidden=false;$("codemsg").textContent="";$("code").value="";$("code").focus();
  }catch(e){
    m.textContent=navigator.onLine===false||/fetch|network|load failed/i.test(e.message)?"No connection. Check your signal and try again."
      :e.status===429?"That's a lot of codes. Wait a minute, then try again."
      :/signups? not allowed|not found/i.test(e.message)||e.code==="otp_disabled"?"That email isn't set up yet. Use the one you gave JJ, or ask JJ to add you."
      :"The code couldn't be sent. Try again in a minute, or let JJ know.";
  }
  b.disabled=false;
}
$("emailform").addEventListener("submit",e=>{e.preventDefault();email=$("email").value.trim().toLowerCase();if(email)sendCode()});
$("codeform").addEventListener("submit",async e=>{
  e.preventDefault();
  const code=$("code").value.replace(/\D/g,""),m=$("codemsg"),b=$("checkcode");
  if(code.length!==6){m.textContent="The code is 6 digits.";return}
  if(b.disabled)return;
  b.disabled=true;m.textContent="Checking…";
  try{await Data.verifyCode(email,code);m.textContent="";$("codeform").hidden=true;$("emailform").hidden=false;await boot()}
  catch(x){m.textContent=navigator.onLine===false||/fetch|network|load failed/i.test(x.message)?"No connection. Check your signal and try again.":"That code didn't work. Check it, or get a new one."}
  b.disabled=false;
});
$("code").addEventListener("input",()=>{if($("code").value.replace(/\D/g,"").length===6)$("codeform").requestSubmit()});
$("newcode").addEventListener("click",async()=>{
  const wait=60-Math.floor((Date.now()-sentAt)/1000);
  if(wait>0){$("codemsg").textContent="You can get a new code in "+wait+" seconds.";return}
  $("codemsg").textContent="Sending…";await sendCode();if($("loginmsg").textContent)$("codemsg").textContent=$("loginmsg").textContent;else $("codemsg").textContent="New code sent.";
});
$("otheremail").addEventListener("click",()=>{$("codeform").hidden=true;$("emailform").hidden=false;$("email").focus()});

// Logging out clears anything unsaved from this phone, so it asks first if there is any
document.querySelectorAll("[data-logout]").forEach(b=>b.addEventListener("click",async()=>{
  const keys=Object.keys(localStorage).filter(k=>k.startsWith("rep-drafts:"));
  if(keys.length&&!b.dataset.sure){b.dataset.sure=1;b.textContent="You have unsaved notes. Log out and lose them?";return}
  delete b.dataset.sure;b.textContent="Log out";
  keys.concat(Object.keys(localStorage).filter(k=>k.startsWith("rep-ticks:"))).forEach(k=>localStorage.removeItem(k));sessionStorage.removeItem("rep-view");
  await Data.logOut();location.reload();
}));
$("retry").addEventListener("click",boot);

/* ==================== CONSENT ==================== */

$("agree").addEventListener("change",()=>{$("start").disabled=!$("agree").checked});
$("start").addEventListener("click",async()=>{
  const b=$("start");b.disabled=true;$("consentmsg").textContent="Saving…";
  try{const at=await Data.giveConsent();me.garmin_consent_at=await Data.setGarmin($("agree-garmin").checked);me.consent_at=at;$("consentmsg").textContent="";await enter()}
  catch(e){if($("screen-consent").hidden)show("consent");b.disabled=false;$("consentmsg").textContent=problem(e,"That didn't save. Try again in a minute.").replace(" What you typed is kept on this phone.","")}
});
// The Garmin answer is separate, and can be changed in the Readiness tab
function garmin(){
  const yes=!!me.garmin_consent_at;
  $("garmin").hidden=!canLog();
  $("garmin-now").textContent=yes?"You've agreed to JJ using your sleep, resting heart rate, heart rate variability and running to plan your training."
    :"JJ isn't allowed to use your Garmin data. If you agree, JJ can use your sleep, resting heart rate, heart rate variability and running to plan your training.";
  if(yes&&me.sees_readiness)$("garmin-now").textContent+=" If you stop sharing, the numbers above and any runs you imported are deleted from the app.";
  if(yes&&me.coach_readiness&&!me.sees_readiness)$("garmin-now").textContent+=" Each morning the app fetches your sleep, resting heart rate and heart rate variability for JJ. If you stop sharing, they're deleted from the app.";
  $("garmin-set").textContent=yes?"Stop sharing":"I agree";
}
$("garmin-set").addEventListener("click",async()=>{
  const b=$("garmin-set"),m=$("garmin-msg");b.disabled=true;m.textContent="Saving…";
  try{me.garmin_consent_at=await Data.setGarmin(!me.garmin_consent_at);garmin();loadReadiness();m.textContent=me.garmin_consent_at?"Saved. Thank you.":"Saved. JJ will stop using it."}
  catch(e){m.textContent="That didn't save, so nothing has changed. Check your connection and try again."}
  b.disabled=false;
});
// They can say no to storing health information here, but if JJ needs a health check it has to be done another way first
$("later").addEventListener("click",async()=>{
  try{await getChecks();if(waitingCheck()){$("consentmsg").textContent="JJ needs your health check before you can see your plan. If you'd rather not do it in the app, message JJ to do it another way.";return}await openAthlete(me)}
  catch(e){boot()}
});
$("consentnow").addEventListener("click",()=>show("consent"));

/* ==================== COACH VIEW ==================== */

// The dashboard itself is in coach.js
$("back").addEventListener("click",()=>openCoach(athlete.id).catch(boot));
$("co-refresh").addEventListener("click",()=>openCoach(coAt).catch(boot));
$("co-backup").addEventListener("click",downloadBackup);
$("blocks").addEventListener("change",()=>openPlan(plans.find(p=>p.id===$("blocks").value)).catch(()=>loadingText("Can't connect. Check your signal and try again.",true)));

$("delname").addEventListener("input",()=>{$("delgo").disabled=$("delname").value.trim()!==athlete.name});
$("delgo").addEventListener("click",async()=>{
  const p=athlete,b=$("delgo");if($("delname").value.trim()!==p.name)return;
  b.disabled=true;$("delmsg").textContent="Deleting…";
  try{await Data.deleteAthlete(p.id);await openCoach();$("coachlist-msg").textContent=p.name+"'s login, plan, logs and videos have been deleted."}
  catch(e){b.disabled=false;$("delmsg").textContent="Not finished: "+e.message+". Nothing is lost by trying again."}
});

/* ==================== START ==================== */

// On an iPhone the home-screen app keeps its own login, so it's best to add it before logging in
$("installtip").hidden=!(/iPhone|iPad/.test(navigator.userAgent)&&!navigator.standalone);
if(Data.ready)Data.onLoggedOut(()=>{if($("screen-login").hidden){me=athlete=plan=null;show("login")}});
document.addEventListener("DOMContentLoaded",boot);   // once every file has loaded
