/* The coach dashboard: everything on one screen for a laptop, stacked on a phone.
   Only the coach ever sees it. It uses the plan and log helpers in app.js. */

const NIGGLE_FLAG=4;                      // niggles at this score or higher show in red
let team=[];                              // one entry per athlete: {p, plans, plan, logs, own}
const CAL="calendar";                     // what coAt is while the calendar (coach-cal.js) is on screen
let coAt=null,coWk=0,coPick=null;         // athlete on screen (null: everyone), week, and the open session or workout

/* ---------- Loading ---------- */

async function openCoach(at=null){
  loadingText("Loading…");
  athlete=plan=null;document.title="REPutation dashboard";sessionStorage.removeItem("rep-view");
  const people=await Data.athletes();
  team=await Promise.all(people.map(async p=>{
    const all=await Data.plans(p.id);
    plans=all;const now=currentPlan();
    const [agreed,asked,cis]=await Promise.all([Data.agreements(p.id).catch(()=>[]),Data.healthChecks(p.id).catch(()=>null),Data.checkIns(p.id).catch(()=>null)]);
    const [l,o]=now?await Promise.all([Data.logs(p.id,now.id),Data.ownWorkouts(p.id)]):[{},[]];
    return {p,plans:all,plan:now,logs:l,own:o,deals:agreed,checks:asked,cis}}));
  $("coachlist-msg").textContent=people.length?"":"No athletes yet.";
  $("co-when").textContent="Updated "+new Date().toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"});
  coAt=at===CAL||team.some(t=>t.p.id===at)?at:null;coPick=null;
  if(coAt&&coAt!==CAL){standIn(team.find(t=>t.p.id===coAt));coWk=cur}
  drawCoach();backupNote();show("coach");if(coAt===CAL)loadCal();
  teamReadiness();teamFood();
}

// Point the app's helpers (isLogged, clipsOf, ALL, dateOf...) at one athlete
function standIn(t){athlete=t.p;plans=t.plans;usePlan(t.plan);logs=t.logs;own=t.own}

/* ---------- Small pieces ---------- */

const add=(box,...kids)=>{box.append(...kids.filter(k=>k!=null&&k!==""));return box};
const withIcon=(node,name)=>{node.insertAdjacentHTML("afterbegin",icon(name));return node};
const button=(cls,text,go)=>{const b=el("button",cls,text);b.type="button";b.addEventListener("click",go);return b};
const niggle=(n,words,where)=>el("span",n>=NIGGLE_FLAG?"flag":"",(words?"Niggle ":"")+(n??"–")+(where?", "+where:""));
const kindTile=(k,cls="")=>withIcon(el("span","tile "+cls),k);
const clipsNow=s=>clipsOf(s).filter(c=>!c.removed);
const isPast=s=>dateOf(s.w,dayIndex(s))<today;
const dayIndex=s=>DN.findIndex(d=>s.id.includes("-"+d.toLowerCase()+"-"));

/* ---------- Backup ---------- */

// Saves every plan, log and added workout as one file. The date of the last one is remembered on this computer.
const BACKUP_KEY="rep-coach-backup",BACKUP_DAYS=7;
function backupNote(){
  const at=stored(localStorage,BACKUP_KEY).at,due=!at||Date.now()-at>BACKUP_DAYS*864e5;
  $("co-backup-when").textContent=at?(due?"Backup due. ":"")+"Last one: "+dayName(new Date(at)):"No backup on this computer yet";
}
async function downloadBackup(){
  const b=$("co-backup"),m=$("co-backup-when");b.disabled=true;m.textContent="Getting everything…";
  try{
    const all=await Data.backup();
    if(!team.every(t=>all.profiles.some(p=>p.id===t.p.id)))throw new Error("Someone is missing from the backup");
    const link=el("a"),d=new Date(),two=n=>String(n).padStart(2,"0");
    link.href=URL.createObjectURL(new Blob([JSON.stringify(all,null,1)],{type:"application/json"}));
    link.download=`reputation-backup-${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())}.json`;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    localStorage.setItem(BACKUP_KEY,JSON.stringify({at:Date.now()}));
    const n=all.logs.length+all.own_workouts.length;
    m.textContent="Check your Downloads folder. "+all.plans.length+(all.plans.length===1?" plan, ":" plans, ")+n+(n===1?" log or workout.":" logs and workouts.");
  }catch(e){m.textContent="No backup was made. Check your connection and try again."}
  b.disabled=false;
}

/* ---------- Hiding athletes ---------- */

// Keeps someone off the dashboard, like a test athlete. It's only remembered on this computer: their app, plan and logs
// don't change, and they're still in the backup.
const HIDE_KEY="rep-coach-hidden";
let hiddenOpen=false;
const hiddenIds=()=>{const d=stored(localStorage,HIDE_KEY);return Array.isArray(d.ids)?d.ids:[]};
const isHidden=t=>hiddenIds().includes(t.p.id);
function hideButton(t){
  const name=t.p.name,save=ids=>localStorage.setItem(HIDE_KEY,JSON.stringify({ids}));
  if(isHidden(t))return button("btn2","Unhide",()=>{save(hiddenIds().filter(id=>id!==t.p.id));goTo(t.p.id);$("coachlist-msg").textContent=name+" is back on your dashboard."});
  const b=button("btn2","Hide",()=>{
    if(!b.dataset.sure){b.dataset.sure=1;b.textContent="Tap again to hide "+name;$("coachlist-msg").textContent="You won't see "+name+"'s new logs or niggles on your dashboard. Nothing changes in their app.";return}
    save(hiddenIds().concat(t.p.id));hiddenOpen=false;goTo(null);$("coachlist-msg").textContent=name+" is hidden. Click Hidden to find them again."});
  return b;
}

/* ---------- To look at ---------- */

// Ticked-off items are remembered on this computer. A new save or video brings the session back.
const DONE_KEY="rep-coach-done";
const doneItems=()=>{const d=stored(localStorage,DONE_KEY);return Array.isArray(d.keys)?d.keys:[]};
function inbox(){
  const items=[];
  team.filter(t=>t.plan&&!isHidden(t)).forEach(t=>{
    standIn(t);
    ALL.forEach(s=>{const L=logs[s.id],clips=clipsNow(s);if(!L||(!L.savedAt&&!clips.length))return;
      const newest=Math.max(L.savedAt||0,...clips.map(c=>c.at||0));
      items.push({key:[t.p.id,t.plan.id,s.id,newest].join("|"),at:newest,t,pick:s.id,w:s.w,kind:s.k,title:s.title,when:dayName(dateOf(s.w,dayIndex(s))),
        effort:L.effort,niggle:L.niggle,where:niggleInfo(s).where,notes:L.notes,clips:clipCount(s),swaps:logItems(s).filter((x,k)=>swapped(s,k)).length})});
    own.forEach(x=>items.push({key:[t.p.id,"own",x.id,x.day,x.title,x.effort].join("|"),at:+parseDay(x.day),t,pick:"own:"+x.id,w:weekOf(parseDay(x.day)),kind:x.kind,
      title:x.title,when:dayName(parseDay(x.day)),effort:x.effort,niggle:null,notes:x.notes,clips:"",added:true}))});
  const done=doneItems();
  return items.filter(i=>!done.includes(i.key)).sort((a,b)=>(b.niggle>=NIGGLE_FLAG)-(a.niggle>=NIGGLE_FLAG)||b.at-a.at);
}
function tickOff(keys){localStorage.setItem(DONE_KEY,JSON.stringify({keys:[...new Set(doneItems().concat(keys))].slice(-2000)}))}

/* ---------- Niggles ---------- */

const NIGGLE_DAYS=14;                     // how far back the dashboard looks
// Every session where they gave a niggle a score, newest first
function nigglesOf(t){
  standIn(t);
  return ALL.filter(s=>isLogged(s)&&logs[s.id].niggle>0).map(s=>({t,s,...niggleInfo(s),notes:logs[s.id].notes,day:dateOf(s.w,dayIndex(s))})).reverse();
}
// Score, where and when side by side on the session itself
const niggleBox=s=>{const x=niggleInfo(s),part=(k,v,cls)=>add(el("div"),el("span","",k),el("b",v?cls||"":"sub",v||"Not given"));
  return add(el("div","nigbox"+(x.n>=NIGGLE_FLAG?" high":"")),part("Niggle",x.n+" out of 10",x.n>=NIGGLE_FLAG?"flag":""),part("Where",x.where),part("Came on",x.when))};
function nigglePanel(list,title,empty,one){
  const box=add(el("section","copanel"+(one?" one":"")),el("h2","",title));box.id="co-niggles";
  if(!list.length)return add(box,el("p","sub",empty));
  const rows=el("div","niglist"),top=add(el("div","nigtop"),...["Score",one?null:"Athlete","Where","Date","Came on","Session","Notes"].filter(Boolean).map(h=>el("span","",h)));
  top.setAttribute("aria-hidden","true");rows.append(top);
  list.forEach(x=>{const score=el("span","nigscore"+(x.n>=NIGGLE_FLAG?" high":""),x.n);score.setAttribute("aria-label","Niggle "+x.n+" out of 10");
    rows.append(add(button("nigrow",null,()=>goTo(x.t.p.id,{pick:x.s.id,w:x.s.w})),score,one?null:el("b","",x.t.p.name),el("span",x.where?"":"sub",x.where||"Where not given"),el("span","",dayName(x.day)),
      el("span",x.when?"":"sub",x.when||"When not given"),el("span","",x.s.title),el("span","sub",x.notes||"No notes")))});
  return add(box,rows);
}

/* ---------- Drawing ---------- */

function drawCoach(){
  const waiting=inbox(),t=team.find(x=>x.p.id===coAt);
  const side=(label,id,n)=>{const b=button("coperson",null,()=>id===CAL?openCal():goTo(id));add(b,el("span","",label),n?el("span","count",n):null);
    if(n)b.setAttribute("aria-label",label+", "+n+" to look at");if(id===coAt)b.setAttribute("aria-current","page");return b};
  const away=team.filter(isHidden),open=hiddenOpen||!!t&&isHidden(t),more=away.length?button("link","Hidden ("+away.length+")",()=>{hiddenOpen=!open;if(t&&isHidden(t))goTo(null);else drawCoach();const m=$("co-hidden");if(m)m.focus({preventScroll:true})}):null;
  if(more){more.id="co-hidden";more.setAttribute("aria-expanded",open)}
  $("athletes").replaceChildren(side("Everyone",null,waiting.length),side("Calendar",CAL,0),...team.filter(x=>!isHidden(x)).map(x=>side(x.p.name,x.p.id,waiting.filter(i=>i.t===x).length)),
    ...(more?[more]:[]),...(open?away.map(x=>side(x.p.name,x.p.id,0)):[]));
  $("co-main").classList.toggle("wide",coAt===CAL);$("co-main").replaceChildren(...(coAt===CAL?calPage():t?onePerson(t,waiting):everyone(waiting)));
}
function goTo(id,item){
  coAt=id;coPick=item?item.pick:null;$("coachlist-msg").textContent="";
  const t=team.find(x=>x.p.id===id);
  if(t&&t.plan){standIn(t);coWk=item?item.w:cur}
  drawCoach();scrollTo(0,0);
  if(item&&$("co-detail"))$("co-detail").scrollIntoView({block:"nearest"});
}

let missedOpen=false;                     // whether the list under "Missed this week" is showing
function showMissed(){const b=button("link",missedOpen?"Hide them":"See which",()=>{missedOpen=!missedOpen;drawCoach();const x=$("co-missed-go");if(x)x.focus({preventScroll:true})});b.id="co-missed-go";b.setAttribute("aria-expanded",missedOpen);return b}
function everyone(waiting){
  const list=el("div","colist");
  waiting.forEach(i=>{
    const row=el("div","coitem"+(i.added?" own":" "+i.kind)),open=button("coopen",null,()=>goTo(i.t.p.id,i));
    add(open,kindTile(i.kind),
      add(el("span","what"),el("b","",i.t.p.name),el("span","",i.title+(i.added?" (added)":"")+", "+i.when)),
      add(el("span","facts"),i.effort!=null?el("span","","Effort "+i.effort):null,i.niggle!=null?niggle(i.niggle,true,i.where):null,i.swaps?el("span","",i.swaps+(i.swaps>1?" swaps":" swap")):null,i.clips?withIcon(el("span","vids",i.clips),"video"):null),
      el("span","said",i.notes||""));
    add(row,open,button("btn2","Done",()=>{tickOff([i.key]);drawCoach()}));list.append(row)});
  const table=el("div","coteam");
  const shown=team.filter(t=>!isHidden(t));
  if(!shown.length&&team.length)table.append(el("p","sub","Everyone is hidden."));
  shown.forEach(t=>{
    const row=button("corow",null,()=>goTo(t.p.id));
    if(!t.plan)add(row,el("b","",t.p.name),el("span","sub","No plan yet"));
    else{
      standIn(t);const w=W[cur],ss=w.d.flat().filter(s=>s.k!=="rest"),last=ALL.filter(isLogged).sort((a,b)=>logs[b.id].savedAt-logs[a.id].savedAt)[0],L=last&&logs[last.id];
      const dots=el("span","dots");
      w.d.forEach((day,d)=>{const box=add(el("span","dot"),el("small","",DN[d]));
        day.forEach(s=>box.append(s.k==="rest"?kindTile("rest","quiet"):add(el("i",isLogged(s)?"on":isPast(s)?"late":s.k),kindTile(isLogged(s)?"check":s.k))));dots.append(box)});
      const facts=!t.p.consent_at?el("span","sub","Hasn't agreed to the privacy notice yet")
        :L?add(el("span","sub"),"Last log: "+last.title+", "+dayName(new Date(L.savedAt))+". Effort "+(L.effort??"–")+", ",niggle(L.niggle,true)):el("span","sub","Nothing logged yet");
      add(row,add(el("span","who"),el("b","",t.p.name),el("span","sub",START>today?"Starts "+dayName(START):"Week "+(cur+1)+" of "+W.length)),dots,
        add(el("span","tally"),el("b","",ss.filter(isLogged).length+" of "+ss.length),el("span","sub","logged")),facts);
    }
    table.append(row)});
  const live=shown.filter(t=>t.plan),started=live.filter(t=>{standIn(t);return START<=today}),count=pick=>started.reduce((n,t)=>{standIn(t);return n+W[cur].d.flat().filter(s=>s.k!=="rest"&&pick(s)).length},0);
  const from=new Date(today);from.setDate(from.getDate()-NIGGLE_DAYS);
  const sore=live.flatMap(nigglesOf).filter(x=>x.day>=from).sort((a,b)=>(b.n>=NIGGLE_FLAG)-(a.n>=NIGGLE_FLAG)||b.day-a.day),high=sore.filter(x=>x.n>=NIGGLE_FLAG).length;
  const missed=started.flatMap(t=>{standIn(t);return W[cur].d.flat().filter(s=>s.k!=="rest"&&isPast(s)&&!isLogged(s)).map(s=>({t,s,day:dateOf(s.w,dayIndex(s))}))}).sort((a,b)=>b.day-a.day);
  const sum=add(el("section","cosum"),...[["Logged this week",count(isLogged)+" of "+count(()=>true)],["Missed this week",missed.length,missed.length],["Niggles at "+NIGGLE_FLAG+" or more, "+NIGGLE_DAYS+" days",high,high],["To look at",waiting.length]].map(([k,v,bad])=>add(el("div"),el("span","",k),el("b",bad?"flag":"",v),k.startsWith("Missed")&&v?showMissed():null)));
  const missedList=missedOpen&&missed.length?add(el("section","copanel"),el("h2","","Missed this week"),...missed.map(({t,s,day})=>add(button("ckrow",null,()=>goTo(t.p.id,{pick:s.id,w:s.w})),el("b","",t.p.name),el("span","",s.title),el("span","sub",dayName(day))))):null;if(missedList)missedList.id="co-missed";
  const head=add(el("div","cohead"),el("h2","","To look at"));
  if(waiting.length>1){const all=button("link","Mark all done",()=>{if(!all.dataset.sure){all.dataset.sure=1;all.textContent="Tap again to clear all "+waiting.length;return}tickOff(waiting.map(i=>i.key));drawCoach()});head.append(all)}
  return [add(el("section"),el("h1","","Dashboard")),
    sum,
    missedList,
    checksPanel(),
    ciPanel(),
    readinessTeam(),
    nigglePanel(sore,"Niggles, last "+NIGGLE_DAYS+" days","Nobody has logged a niggle in the last "+NIGGLE_DAYS+" days."),
    add(el("section","copanel"),el("h2","","This week"),table),
    add(el("section","copanel"),head,waiting.length?list:el("p","sub","All done. New logs and videos show up here."))].filter(Boolean);
}

/* ---------- One athlete ---------- */

function onePerson(t,waiting){
  const top=add(el("section","cohead"),add(el("div"),el("h1","",t.p.name),el("p","sub",(t.plan?t.plan.block:"No plan yet")+" · Garmin data: "+(t.p.garmin_consent_at?"agreed "+dayName(new Date(t.p.garmin_consent_at)):"not agreed")+" · Agreement: "+dealState(t)+" · Health check: "+checkState(t)+" · Check-ins: "+(t.p.check_ins?"on":"off"))));
  const health=button("btn2","Health check",()=>openChecks(t));
  const checkins=button("btn2","Check-ins",()=>openCheckIns(t));
  const agreement=button("btn2",t.deals.length?"Agreement":"Add agreement",()=>openDeals(t));
  if(!t.plan)return [add(top,add(el("div","cobtns"),agreement,health,checkins,hideButton(t)))];   // an agreement can go out before the plan
  standIn(t);
  top.append(add(el("div","cobtns"),button("btn2","Copy for Claude",()=>copyForClaude(t)),button("btn2","Import changes",()=>openImport(t)),
    t.p.sees_readiness?button("btn2","Import Garmin",()=>openReadinessImport(t.p)):null,agreement,health,checkins,foodButton(t),button("btn2","See what "+t.p.name+" sees",()=>openAthlete(t.p).catch(()=>{show("coach");$("coachlist-msg").textContent="Couldn't open it. Check your connection and try again."})),hideButton(t)));
  const weeks=el("div","coweeks");
  W.forEach((w,i)=>{const ss=w.d.flat().filter(s=>s.k!=="rest"),b=button("",null,()=>{coWk=i;coPick=null;drawCoach()});
    b.setAttribute("aria-pressed",i===coWk);add(b,el("b","","Week "+(i+1)),el("span","",weekDates(i)),el("span","",ss.filter(isLogged).length+" of "+ss.length+" logged"));weeks.append(b)});

  const inWeek=ALL.filter(s=>s.w===coWk),mine=x=>{const k=Math.round((parseDay(x.day)-dateOf(coWk,0))/864e5);return k>=0&&k<7?k:-1};
  if(!coPick){const l=inWeek.filter(s=>isLogged(s)||clipsNow(s).length).pop()||inWeek[0];coPick=l?l.id:null}
  const board=el("div","coboard");
  W[coWk].d.forEach((ss,d)=>{const dt=dateOf(coWk,d),col=add(el("div","coday"+(+dt===+today?" now":"")),add(el("p","dn"),DN[d],el("small","",dt.getDate()+" "+month(dt))));
    ss.forEach(s=>{
      if(s.k==="rest"){col.append(withIcon(el("p","corest","Rest"),"rest"));return}
      const L=logs[s.id],done=isLogged(s);
      const c=pickCard(s.id,s.k+(done?" on":""),done?"check":s.k,s.title);
      if(s.k==="coach"&&s.when)add(c,el("span","state",s.when));
      add(c,el("span","state"+(done?" ok":""),done?"Logged":isPast(s)?"Not logged":"Planned"));
      if(done)add(c,add(el("span","state"),"Effort "+(L.effort??"–")+" · ",niggle(L.niggle,true,L.niggle>0&&niggleInfo(s).where)));
      if(clipCount(s))c.append(withIcon(el("span","state vids",clipCount(s)),"video"));
      col.append(c)});
    own.filter(x=>mine(x)===d).forEach(x=>col.append(add(pickCard("own:"+x.id,"own",x.kind,x.title),el("span","state","Added"+(x.effort?" · Effort "+x.effort:"")))));
    board.append(col)});

  const early=own.filter(x=>parseDay(x.day)<START||parseDay(x.day)>dateOf(W.length-1,6)),extra=early.length&&add(el("section","copanel"),el("h2","","Added outside the plan's weeks"),
    ...early.map(x=>el("p","",[dayName(parseDay(x.day)),x.title,x.minutes&&x.minutes+" min",x.effort&&"Effort "+x.effort,x.notes].filter(Boolean).join(" · "))));
  return [top,weeks,add(el("section"),el("h2","","Week "+(coWk+1)+": "+W[coWk].t)),board,
    add(el("div","cosplit"),detail(waiting.find(i=>i.t===t&&i.pick===coPick)),add(el("div","costack"),tests(),runsPanel())),nigglePanel(nigglesOf(t),"Niggles in this plan","No niggles logged in this plan.",true),readinessWeek(t),foodPanel(t),liftTable(),extra||null].filter(Boolean);
}
function pickCard(id,cls,ic,title){
  const b=button("cocard "+cls,null,()=>{coPick=id;drawCoach();const f=document.querySelector(".cocard[aria-pressed=true]");if(f)f.focus({preventScroll:true});$("co-detail").scrollIntoView({block:"nearest"})});
  b.setAttribute("aria-pressed",coPick===id);return add(b,kindTile(ic),el("b","",title));
}

// The session or added workout that's selected
// item is its line in "To look at", if it's still there
function detail(item){
  const box=el("section","copanel");box.id="co-detail";
  if(item)box.append(button("btn2 codone","Done",()=>{tickOff([item.key]);drawCoach()}));
  const stats=list=>add(el("div","costats"),...list.filter(([,v])=>v!=null&&v!=="").map(([k,v])=>add(el("div"),el("span","",k),el("b",k==="Niggles"&&v>=NIGGLE_FLAG?"flag":"",v))));
  if(coPick&&coPick.startsWith("own:")){
    const x=own.find(o=>"own:"+o.id===coPick);if(!x)return box;
    return add(box,el("h2","",x.title),el("p","sub",dayName(parseDay(x.day))+" · "+OWN_KIND[x.kind]+" · added by "+athlete.name),stats([["Minutes",x.minutes],["Effort",x.effort]]),el("p","said",x.notes||"No notes."));
  }
  const s=ALL.find(o=>o.id===coPick);if(!s)return add(box,el("p","sub","Nothing planned this week."));
  const L=logs[s.id],done=isLogged(s);
  add(box,el("h2","",s.title),el("p","sub",dayName(dateOf(s.w,dayIndex(s)))+" · "+(done?"Logged "+dayName(new Date(L.savedAt)):"Not logged yet")));
  box.append(timeRow(s));
  if(done)add(box,stats([["Effort",L.effort],["Niggles",L.niggle>0?null:L.niggle],["Score",L.score]]),L.niggle>0?niggleBox(s):null,el("h3","","Notes"),el("p","said",L.notes||"No notes."));
  const clips=clipsOf(s);
  if(clips.length)add(box,el("h3","",clips.every(c=>/^image/.test(c.type||""))?"Photos":"Videos"),add(el("div","clips"),...clips.map(c=>clipEl(c,s))));
  const items=logItems(s);
  if(items.length){
    const before=i=>{const p=lastTime(s,i);return p?p.text:"–"};
    box.append(el("h3","","Exercises"),grid(["Exercise","Planned","Done","Effort","Last time"],items.map((x,i)=>{const v=L&&didText(x,L.weights,i).replace(/ x /g,"\u00a0x\u00a0");return [x.n+(swapped(s,i)?", swapped for "+swapped(s,i):""),x.s,v||"–",exEffort(s,i)||"–",before(i)]})));
  }
  const run=(s.blocks||[]).find(b=>b.t==="run");if(run)add(box,el("h3","","Planned run"),el("p","",run.kind+", "+run.dist+". "+run.target));
  return box;
}
/* ---------- Set time: the line under a session's title, like "4 to 5pm at Raw" ---------- */

let timeEdit=null;                        // {id, plan, text, busy, msg} while the box is open. Kept here so a redraw doesn't lose the typing
function timeRow(s){
  const t=team.find(x=>x.plan&&x.plan.id===plan.id),row=el("div","cotime"),open=timeEdit&&timeEdit.id===s.id&&timeEdit.plan===plan.id;
  if(!open){
    add(row,el("p","",s.when?"Time: "+s.when:"No time set"));
    if(!isLogged(s)&&!clipsOf(s).length)row.append(button("btn2",s.when?"Change time":"Set time",()=>{timeEdit={id:s.id,plan:plan.id,text:s.when||"",msg:""};drawCoach();$("time-text").focus();$("time-text").select()}));
    return row;
  }
  const form=el("form"),label=el("label","","Time, as "+athlete.name+" will see it"),i=el("input"),save=el("button","btn2 main",timeEdit.busy?"Saving…":"Save time"),no=button("btn2","Cancel",()=>{timeEdit=null;drawCoach()}),m=el("p","msg",timeEdit.msg);
  i.id=label.htmlFor="time-text";i.maxLength=80;i.autocomplete="off";i.placeholder="like 4 to 5pm at Raw";i.value=timeEdit.text;m.id="time-msg";m.setAttribute("role","status");
  i.disabled=save.disabled=no.disabled=!!timeEdit.busy;
  i.addEventListener("input",()=>{timeEdit.text=i.value});
  form.addEventListener("submit",e=>{e.preventDefault();saveTime(t,s)});
  return add(row,add(form,label,i,add(el("div","cobtns"),save,no),m));
}
async function saveTime(t,s){
  const mine=timeEdit,text=mine.text.trim().replace(/\s+/g," "),say=x=>{mine.busy=false;mine.msg=x;if(timeEdit===mine)drawCoach()};
  if(mine.busy)return;
  if(text===(s.when||"")){timeEdit=null;drawCoach();return}
  mine.busy=true;mine.msg="";drawCoach();
  const [w,d,n]=[s.w,dayIndex(s),+s.id.split("-")[2]];
  try{
    const was=((await Data.plans(t.p.id)).find(x=>x.id===t.plan.id)||{}).data,old=was&&was[w].d[d][n];
    if(!old||old.title!==s.title||(old.when||"")!==(s.when||"")){say("The plan has changed since you opened it. Refresh the page and try again.");return}
    const now=structuredClone(was),x=now[w].d[d][n];if(text)x.when=text;else delete x.when;   // nothing else in the plan is touched
    await Data.changePlan(t.plan.id,was,now);
    t.plan={...t.plan,data:now};t.plans=(t.plans||[]).map(p=>p.id===t.plan.id?t.plan:p);
    if(timeEdit===mine)timeEdit=null;
    drawCoach();$("coachlist-msg").textContent="Time saved. "+t.p.name+" will see it the next time they open the app.";
  }catch(e){
    say(/already logged/i.test(e.message)?"That session has just been logged, so its time can't change."
      :/changed since/.test(e.message)?"The plan has changed since you opened it. Refresh the page and try again."
      :"The time wasn't saved. Check your connection and try again.");
  }
}
function grid(head,rows){
  const tr=(cells,tag)=>add(el("tr"),...cells.map((c,i)=>{const e=el(tag==="th"||!i?"th":"td",c==="–"?"none":"",c);e.scope=tag==="th"?"col":"row";if(e.tagName==="TD")e.removeAttribute("scope");return e}));
  return add(el("div","coscroll"),add(el("table"),add(el("thead"),tr(head,"th")),add(el("tbody"),...rows.map(r=>tr(r,"td")))));
}
function tests(){
  const list=settings.baselines||[];if(!list.length)return null;
  return add(el("section","copanel"),el("h2","","Baselines"),grid(["Test",(settings.baselineCols||["First"])[0]],list.map(b=>[b.test,String(((logs[b.sid]||{}).weights||{})[b.i]||"–")])));
}
function runsPanel(){
  const runs=ALL.filter(s=>s.k==="run"||/5k time trial/.test(s.title)),goal=settings.runGoal||runs.length;if(!goal)return null;
  return add(el("section","copanel"),el("h2","",settings.runHeading||"Runs"),add(el("p","big",runs.filter(isLogged).length+" "),el("small","","of "+goal)));
}
// Every lift, week by week
function liftTable(){
  const lifts=Object.create(null);
  ALL.filter(s=>s.k==="strength").forEach(s=>logItems(s).forEach((x,i)=>{const v=didText(x,(logs[s.id]||{}).weights,i);if(v){const n=didName(s,i);(lifts[n]=lifts[n]||W.map(()=>[]))[s.w].push(v)}}));
  const names=Object.keys(lifts),box=add(el("section","copanel"),el("h2","","Weights week by week"));
  return add(box,names.length?grid(["Lift",...W.map((_,w)=>"Week "+(w+1))],names.map(n=>[n,...lifts[n].map(v=>v.join(", ")||"–")])):el("p","sub","No weights logged yet."));
}
