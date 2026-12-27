/* Training from before the app, in the Progress tab: past lifts and runs, pasted in from Claude chat.
   For the same athletes as the Readiness numbers (sees_readiness). Nobody else sees any of it. */

let past=[];                              // oldest first. past.of is whose it is
const HIST_WEEKS=12;                      // weeks of running in the chart, and how far back the first import goes
const pastLifts=()=>athlete&&past.of===athlete.id?past.filter(x=>x.kind==="lift"):[];
const shortDay=d=>dayName(parseDay(d)).slice(4)+(parseDay(d).getFullYear()===today.getFullYear()?"":" "+parseDay(d).getFullYear());

async function loadHistory(){
  const who=athlete,on=!!who.sees_readiness;
  $("h-bar").hidden=!on||!canLog();$("h-msg").textContent="";
  if(past.of!==who.id){past=[];past.of=who.id}
  drawRuns();if(!on)return;
  try{const got=await Data.history(who.id);if(athlete!==who)return;past=got;past.of=who.id;drawRuns();drawLifts()}
  catch(e){if(athlete===who)$("h-msg").textContent="Couldn't load your history. Check your connection and try again."}
}

/* ---------- Runs ---------- */

const pace=x=>{const s=Math.round(x.mins*60/x.km);return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")+" /km"};
function drawRuns(){
  const runs=past.filter(x=>x.kind==="run");$("h-runs").hidden=!runs.length;if(!runs.length)return;
  const mon=new Date(today);mon.setDate(mon.getDate()-(mon.getDay()+6)%7);
  const weeks=Array.from({length:HIST_WEEKS},(_,i)=>{
    const a=new Date(mon),b=new Date(mon);a.setDate(a.getDate()-(HIST_WEEKS-1-i)*7);b.setDate(b.getDate()-(HIST_WEEKS-2-i)*7);
    return {a,km:runs.filter(x=>parseDay(x.day)>=a&&parseDay(x.day)<b).reduce((t,x)=>t+(x.km||0),0)}});
  const max=Math.max(...weeks.map(w=>w.km),1),km=v=>v>=10?Math.round(v):Math.round(v*10)/10;
  $("h-chart").replaceChildren(...weeks.map((w,i)=>{const c=el("div",i===HIST_WEEKS-1?"now":""),bar=el("i");bar.style.height=Math.max(w.km/max*90,w.km?3:0)+"px";
    c.append(el("b","",w.km?km(w.km):""),bar,el("span","",i%3===2?w.a.getDate()+" "+month(w.a):""));c.setAttribute("role","img");c.setAttribute("aria-label","Week of "+w.a.getDate()+" "+month(w.a)+": "+km(w.km)+" km");return c}));
  const row=x=>{const r=el("div","hrun"),l=el("div");l.append(el("b","",x.name),el("small","",[shortDay(x.day),x.hr&&x.hr+" bpm",x.watts&&x.watts+" W"].filter(Boolean).join(" · ")));
    const v=el("div","hv",x.km?x.km.toFixed(1)+" km":x.mins?Math.round(x.mins)+" min":"–");if(x.km&&x.mins)v.append(el("small","",pace(x)));r.append(l,v);return r};
  const list=runs.slice().reverse(),more=list.slice(5),open=$("h-list").querySelector("details[open]");
  $("h-list").replaceChildren(...list.slice(0,5).map(row));
  if(more.length){const d=el("details","hmore"),s=el("summary","","Show "+more.length+" earlier "+(more.length===1?"run":"runs"));d.open=!!open;d.append(s,...more.map(row));$("h-list").append(d)}
}

/* ---------- Lifts ---------- */

// Everything done on one lift, before and in this plan: [{v, when, kg}], oldest first
function liftRow(name,list){
  const last=list[list.length-1],show=list.slice(-8),nums=show.map(o=>o.kg?topSet(o.v):NaN),max=Math.max(...nums.filter(n=>n>=0),0);
  const row=el("details","hlift"),s=el("summary","lift"),bars=el("span","bars"),text=o=>o.kg?withKg(o.v):o.v;bars.setAttribute("aria-hidden","true");
  if(max>0)show.forEach((o,i)=>{const b=el("i",o===last?"last":"on");b.style.height=(nums[i]>=0?nums[i]/max*100:0)+"%";bars.append(b)});
  const top=last.kg?topSet(last.v):NaN,many=last.v.includes("/")&&top>=0,v=el("span","v",many?top+" kg":text(last));if(many)v.append(el("small","",last.v));v.append(el("small","",last.when));
  s.append(el("span","n",name),bars,v);row.append(s,...list.slice().reverse().map(o=>{const p=el("p","hline");p.append(el("span","",o.when),el("b","",text(o)));return p}));return row;
}

/* ---------- Import ---------- */

let hNew=[],hWipe=0;
const historyAsk=()=>{
  const runs=past.filter(x=>x.kind==="run"),from=new Date(today);from.setDate(from.getDate()-HIST_WEEKS*7);
  const last=runs.length?parseDay(runs[runs.length-1].day):null,runFrom=last&&last>from?last:from;if(last)runFrom.setDate(runFrom.getDate()-2);
  const first=plans.map(p=>p.start_date).sort()[0],names=[...new Set(ALL.filter(s=>s.k==="strength").flatMap(s=>logItems(s).map(x=>x.n)))];
  return ["Please give me my past training so I can see it in my coaching app.","",
    "RUNS: use my own athletedata connection, not the coaching team one. Every run from "+isoDay(runFrom)+" to "+isoDay(today)+". If they come back in parts, keep going until you have them all. Count each run once.",
    ...(pastLifts().length?["LIFTS: leave these out. The app has them already."]:["LIFTS: what I actually lifted in the last few months, before "+first+", from this chat and anything else of mine you can read. If you can't find any, say so and leave them out."]),
    "","Reply with one code block of JSON like this:",
    '{"for":"'+athlete.id.slice(0,8)+'","lifts":[{"day":"2026-01-31","name":"Goblet squat","done":"20 / 22.5 / 25","kg":true}],"runs":[{"day":"2026-01-31","name":"Easy run","km":5.2,"mins":31.5,"hr":142,"watts":220}]}',
    "","- Keep \"for\" exactly as it is. The app uses it to check whose training this is.",
    "- done is each set in order with \" / \" between, or one number if every set was the same. Use weight in kg, with \"kg\":true. For bodyweight reps, put the reps and \"kg\":false.",
    "- Use these exact names when it's the same exercise: "+names.join("; ")+".",
    "- mins is moving time. hr and watts are averages. Use null for anything missing.",
    "- Only what I really did. Never use planned weights, and never guess."].join("\n");
};
function readHistory(text){
  const stop=t=>{throw Object.assign(new Error(t),{plain:true})};
  let got;try{got=JSON.parse(text.slice(text.indexOf("{"),text.lastIndexOf("}")+1))}catch(e){stop("I can't read that. Copy the whole code block from Claude and paste it again.")}
  if(got.for!==athlete.id.slice(0,8))stop("I can't tell whose training this is. Use \"Copy the request\" above, then ask Claude again.");
  const lifts=got.lifts||[],runs=got.runs||[];
  if(!Array.isArray(lifts)||!Array.isArray(runs)||!(lifts.length+runs.length))stop("There's no training in that.");
  if(lifts.length+runs.length>1000)stop("That's more than 1,000 entries. Ask for fewer at a time.");
  const seen={},base=(x,kind)=>{
    const day=String(x&&x.day||""),d=/^\d{4}-\d\d-\d\d$/.test(day)?parseDay(day):null,name=typeof (x&&x.name)==="string"?x.name.trim().slice(0,120):"";
    if(!d||isNaN(d)||isoDay(d)!==day)stop("One of the "+kind+"s doesn't have a proper date.");
    if(+d>+today)stop(dayName(d)+" hasn't happened yet. Nothing has been saved.");
    if(!name)stop("One of the "+kind+"s on "+dayName(d)+" has no name.");
    let n=name,k=2;while(seen[kind+day+n.toLowerCase()])n=name.slice(0,114)+" ("+(k++)+")";seen[kind+day+n.toLowerCase()]=1;   // two of the same in a day
    return {kind,day,name:n};
  };
  const num=(x,k,lo,hi)=>{const v=x[k];if(v==null)return null;if(typeof v!=="number"||!(v>=lo&&v<=hi))stop(x.name+" on "+dayName(parseDay(x.day))+": the "+({km:"distance",mins:"time",hr:"heart rate",watts:"power"})[k]+" doesn't look right ("+String(v).slice(0,20)+").");return v};
  const full={done:null,in_kg:true,km:null,mins:null,hr:null,watts:null};
  return lifts.map(x=>{const b=base(x,"lift"),done=String(x.done==null?"":x.done).trim();if(!done||done.length>150)stop(b.name+" on "+dayName(parseDay(b.day))+" doesn't say what you did.");return {...full,...b,done:joinSets(done.split("/")),in_kg:x.kg!==false}})
    .concat(runs.map(x=>{const b=base(x,"run"),round=v=>v==null?null:Math.round(v);return {...full,...b,km:num(x,"km",0,300),mins:num(x,"mins",0,2880),hr:round(num(x,"hr",30,230)),watts:round(num(x,"watts",0,1000))}}));
}
const hReset=()=>{hNew=[];$("hi-sum").textContent="";$("hi-msg").textContent="";$("hi-save").hidden=true;$("hi-check").hidden=false};
$("h-import").addEventListener("click",()=>{$("hi-text").value="";hReset();hWipe=0;$("hi-wipe").textContent="Delete imported history";$("hi-wipe").hidden=!past.length;$("h-box").showModal()});
$("hi-copy").addEventListener("click",async()=>{$("hi-msg").textContent=await toClipboard(historyAsk(),$("h-box"))?"Copied. Paste it into the chat with your plan, then paste the answer below.":"Your browser blocked the copy. Try again."});
$("hi-text").addEventListener("input",hReset);
$("hi-check").addEventListener("click",()=>{
  try{
    hNew=readHistory($("hi-text").value);const L=hNew.filter(x=>x.kind==="lift"),R=hNew.filter(x=>x.kind==="run"),span=a=>{const d=a.map(x=>x.day).sort();return d[0]===d[d.length-1]?shortDay(d[0]):shortDay(d[0])+" to "+shortDay(d[d.length-1])},kinds=new Set(L.map(x=>x.name.toLowerCase())).size;
    $("hi-sum").textContent=[R.length&&R.length+(R.length===1?" run":" runs")+", "+Math.round(R.reduce((t,x)=>t+(x.km||0),0))+" km ("+span(R)+")",L.length&&L.length+(L.length===1?" lift entry":" lift entries")+" across "+kinds+(kinds===1?" exercise (":" exercises (")+span(L)+")"].filter(Boolean).join(". ")+".";
    $("hi-msg").textContent="";$("hi-save").hidden=false;$("hi-check").hidden=true;
  }catch(e){if(!e.plain)console.error(e);$("hi-msg").textContent=e.plain?e.message:"I can't read that. Copy the whole code block from Claude and paste it again."}
});
$("hi-save").addEventListener("click",async()=>{
  const b=$("hi-save"),m=$("hi-msg");b.disabled=true;m.textContent="Saving…";
  try{await Data.saveHistory(athlete.id,hNew);$("h-box").close();await loadHistory()}
  catch(e){m.textContent=e.kind==="denied"?"To import runs, first tap \"I agree\" in the Readiness tab.":"Nothing was saved. Check your connection and try again."}
  b.disabled=false;
});
$("hi-wipe").addEventListener("click",async()=>{
  const b=$("hi-wipe");if(!hWipe++){b.textContent="Tap again to delete it all. Your logs in the app stay";return}
  b.disabled=true;$("hi-msg").textContent="Deleting…";
  try{await Data.deleteHistory(athlete.id);$("h-box").close();await loadHistory()}catch(e){$("hi-msg").textContent="Nothing was deleted. Check your connection and try again."}
  b.disabled=false;
});
document.querySelector("[data-h-close]").addEventListener("click",()=>$("h-box").close());
