/* The coach calendar: a month of JJ's Google Calendar on the dashboard. Only the coach sees it.
   Google keeps the only copy, so a change made here or there shows in both. Coaching entries can be
   added, changed and deleted here. Everything else is only shown. */

let calFrom=null,calItems=null,calMsg="",calAsk=0,calEdit=null,calPick=null;   // first of the month on screen, its entries, the entry in the box, and the day in the summary

const calDay=n=>new Date(calFrom.getFullYear(),calFrom.getMonth(),n);               // calDay(1) is the 1st, calDay(0) the day before it
const thisMonth=()=>new Date(today.getFullYear(),today.getMonth(),1);
const calLead=()=>(calFrom.getDay()+6)%7;                                                // days shown before the 1st, so weeks start on Monday
const calCount=()=>Math.ceil((calLead()+new Date(calFrom.getFullYear(),calFrom.getMonth()+1,0).getDate())/7)*7;
const CAL_WORDS={setup:"Your Google Calendar isn't linked yet.",readonly:"Google won't let the app change this calendar yet. Check the sharing setting says \"Make changes to events\".",
  changed:"That entry has changed in Google since you opened it. Close this, click Refresh and try again.",gone:"That entry isn't in Google any more. Close this and click Refresh.",
  home:"Only PTs, gym coaching and events can be changed here. Use Google Calendar for the rest.",offline:"Check your connection and try again."};
const calWords=e=>CAL_WORDS[e.code]||CAL_WORDS[e.kind]||"Something went wrong. Try again in a minute.";

function openCal(){
  coAt=CAL;coPick=null;calFrom=calFrom||thisMonth();$("coachlist-msg").textContent="";
  loadCal();scrollTo(0,0);
}
async function loadCal(){
  const ask=++calAsk;calItems=null;calMsg="Loading…";drawCoach();
  try{const got=await Data.calendar({job:"list",from:isoDay(calDay(1-calLead())),to:isoDay(calDay(calCount()-calLead()))});if(ask!==calAsk)return;calItems=got.items;calMsg=""}
  catch(e){if(ask!==calAsk)return;calMsg=e.code==="setup"?calWords(e):"Couldn't load your calendar. "+calWords(e)}
  if(coAt===CAL)drawCoach();
}
const calGo=d=>{calFrom=d;calPick=null;loadCal()};

// Entries on one day. Google's end date for an all-day entry is the day after it finishes.
const onDay=iso=>(calItems||[]).filter(e=>e.allDay?e.start<=iso&&iso<e.end:e.start.slice(0,10)<=iso&&(iso+"T00:00"<e.end||e.start.slice(0,10)===iso));
const clock=(e,iso)=>e.allDay?"All day":(e.start.slice(0,10)<iso?"Until ":e.start.slice(11)+(e.end.slice(0,10)>iso?" onwards":" to "))+(e.end.slice(0,10)>iso?"":e.end.slice(11));
// Two timed entries that overlap, when at least one is coaching
const clashes=e=>!e.coaching||e.allDay?[]:(calItems||[]).filter(x=>x!==e&&!x.allDay&&x.start<e.end&&e.start<x.end);

/* ---------- One day, beside the month ---------- */

const calShown=()=>calPick||isoDay(+calFrom===+thisMonth()?today:calFrom);
const isGym=e=>/^\s*gym/i.test(e.title),isEvent=e=>/^\s*event:/i.test(e.title);
function pickDay(iso){
  calPick=iso;drawCoach();
  const b=document.querySelector('.caldate[aria-pressed=true]');if(b)b.focus({preventScroll:true});
  $("cal-daybox").scrollIntoView({block:"nearest"});
}
// What each athlete has on that day: their plan, and anything they added
function dayTraining(iso){
  const d=parseDay(iso),out=[];
  team.filter(t=>t.plan&&!isHidden(t)).forEach(t=>{
    standIn(t);const n=Math.round((d-START)/864e5),w=Math.floor(n/7),inPlan=n>=0&&w<W.length,row=(title,state,cls,item)=>out.push({t,title,state,cls,item});
    if(inPlan)W[w].d[n%7].filter(s=>s.k!=="rest").forEach(s=>{const L=logs[s.id],done=isLogged(s),x=niggleInfo(s);
      row(s.title,done?"Logged"+(L.effort!=null?" · Effort "+L.effort:"")+(x.n>0?" · Niggle "+x.n+(x.where?", "+x.where:""):""):isPast(s)?"Not logged":"Planned",done?(x.n>=NIGGLE_FLAG?"flag":"ok"):isPast(s)?"flag":"",{pick:s.id,w})});
    own.filter(x=>x.day===iso).forEach(x=>row(x.title,"Added"+(x.effort?" · Effort "+x.effort:""),"ok",inPlan?{pick:"own:"+x.id,w}:null))});
  return out;
}
function dayBox(){
  const iso=calShown(),d=parseDay(iso),list=onDay(iso),mine=list.filter(e=>e.coaching),home=list.filter(e=>!e.coaching),box=el("section","copanel");box.id="cal-daybox";
  const n=(k,one,many)=>k?k+" "+(k>1?many:one):"",timed=mine.filter(e=>!e.allDay&&!isEvent(e)),gym=timed.filter(isGym).length,pts=timed.length-gym;
  box.append(add(el("div","cohead"),add(el("div"),el("h2","",(+d===+today?"Today, ":"")+dayName(d)),el("p","sub",[n(pts,"PT","PTs"),n(gym,"class","classes"),n(mine.filter(isEvent).length,"event","events")].filter(Boolean).join(", ")||"No coaching")),button("btn2","Add",()=>openEntry(null,iso))));
  if(mine.length)box.append(add(el("div","dayrows"),...mine.map(e=>{const hit=clashes(e);
    return add(button("dayrow"+(isGym(e)?" gym":isEvent(e)?" event":""),null,()=>openEntry(e)),el("span","at",e.allDay?"All day":clock(e,iso)),el("b","",e.title),e.place?el("span","sub",e.place):null,hit.length?el("span","clash","Overlaps "+hit.map(x=>x.title).join(", ")):null)})));
  if(home.length)add(box,el("h3","","Home"),...home.map(e=>add(el("p","dayhome"),e.allDay?null:el("span","sub",clock(e,iso)+" "),e.title)));
  const train=dayTraining(iso);box.append(el("h3","","Athletes training"));
  if(!train.length)return add(box,el("p","sub","Nobody has a session."));
  return add(box,add(el("div","dayrows"),...train.map(x=>add(button("dayrow plain",null,()=>goTo(x.t.p.id,x.item)),el("b","",x.t.p.name),el("span","",x.title),el("span",x.cls||"sub",x.state)))));
}

function calPage(){
  const now=+calFrom===+thisMonth();
  const top=add(el("section","cohead"),el("h1","",calFrom.toLocaleDateString("en-GB",{month:"long",year:"numeric"})),
    add(el("div","cobtns"),calArrow("Previous month","prev",-1),now?null:button("btn2","This month",()=>calGo(thisMonth())),calArrow("Next month","next",1),
      calItems?button("btn2 main","Add to calendar",()=>openEntry()):null));
  if(!calItems){const p=el("p","sub",calMsg);p.setAttribute("role","status");return [top,add(el("section","copanel"),p)]}
  const names=add(el("div","calnames"),...DN.map(d=>el("span","",d)));names.setAttribute("aria-hidden","true");
  const grid=el("div","calgrid");
  for(let k=0;k<calCount();k++){
    const d=calDay(k+1-calLead()),iso=isoDay(d),list=onDay(iso),out=d.getMonth()!==calFrom.getMonth();
    const box=el("div","calday"+(out?" out":"")+(+d===+today?" now":"")+(iso===calShown()?" chosen":"")+(list.length?"":" empty"));
    const date=add(button("caldate",null,()=>pickDay(iso)),el("span","dn",DN[(d.getDay()+6)%7]+" "),el("b","",d.getDate()));
    date.setAttribute("aria-label",dayName(d)+(+d===+today?", today":""));date.setAttribute("aria-pressed",iso===calShown());box.append(date);
    list.forEach(e=>{
      const time=clock(e,iso);
      if(!e.coaching){box.append(add(el("p","cohome"),e.allDay?null:el("span","",time),e.title));return}
      const c=add(button("calcoach"+(isGym(e)?" gym":isEvent(e)?" event":""),null,()=>openEntry(e)),el("b","",e.title),el("span","",time),e.place?el("span","",e.place):null),hit=clashes(e);
      if(hit.length)c.append(el("span","clash","Overlaps "+hit.map(x=>x.title).join(", ")));
      box.append(c)});
    grid.append(box);
  }
  return [top,add(el("div","calsplit"),add(el("div"),names,grid),dayBox()),el("p","sub","Click a date to see that day, or a coloured entry to change it. Home entries can only be changed in Google Calendar.")];
}

function calArrow(label,cls,n){const b=button("btn2 calgo "+cls,null,()=>calGo(new Date(calFrom.getFullYear(),calFrom.getMonth()+n,1)));b.setAttribute("aria-label",label);return withIcon(b,"chev")}

/* ---------- Keeping the athlete's plan in step ---------- */

// "17:00" and "18:00" read "5 to 6pm". "11:30" and "12:30" read "11:30am to 12:30pm"
function plainTime(start,end){
  const one=t=>{const [h,m]=t.split(":").map(Number);return [(h%12||12)+(m?":"+String(m).padStart(2,"0"):""),h<12?"am":"pm"]},[a,x]=one(start),[b,y]=one(end);
  return a+(x===y?"":x)+" to "+b+y;
}
// What saving the box would do to a plan. null: it isn't a PT with someone in the app.
// spots are the sessions that get the new time, as [week, day, place in that day]
function planLink(v){
  const first=s=>s.trim().toLowerCase().split(/\s+/)[0],who=v.kind==="PT"&&first(v.who),fits=who?team.filter(t=>!isHidden(t)&&first(t.p.name)===who):[];
  if(!fits.length||!v.day)return null;
  const t=fits[0],name=t.p.name,no=note=>({t,spots:[],note}),date=parseDay(v.day);
  if(fits.length>1)return no("More than one athlete is called "+name+", so no plan will change.");
  const at=p=>Math.round((date-parseDay(p.start_date))/864e5),p=t.plans.find(p=>at(p)>=0&&at(p)<p.data.length*7);
  if(!p)return no(name+" has no plan for that date, so only the calendar will change.");
  const w=Math.floor(at(p)/7),d=at(p)%7,mine=(wk,dy)=>p.data[wk].d[dy].flatMap((s,n)=>s.k==="coach"?[[wk,dy,n]]:[]);
  if(!mine(w,d).length){const other=[0,1,2,3,4,5,6].filter(x=>mine(w,x).length).map(x=>{const q=parseDay(p.start_date);q.setDate(q.getDate()+w*7+x);return dayName(q)});
    return no(name+"'s plan has no session with you that day, so only the calendar will change."+(other.length?" That week it's on "+other.join(" and ")+".":""))}
  if(!v.start||!v.end||v.end<=v.start)return no("Add both times to change "+name+"'s plan as well.");
  const logged=([a,b,n])=>{const L=p.id===(t.plan||{}).id&&t.logs["w"+(a+1)+"-"+DN[b].toLowerCase()+"-"+n];return !!L&&(!!L.savedAt||!!(L.clips||[]).length)};
  const weeks=v.weekly?p.data.map((_,i)=>i).filter(i=>i>=w&&(!v.until||(i-w)*7<=Math.round((parseDay(v.until)-date)/864e5))):[w],spots=weeks.map(i=>mine(i,d)).filter(x=>x.length===1).map(x=>x[0]).filter(x=>!logged(x));
  if(mine(w,d).length>1)return no(name+" has two sessions with you that day, so use Change time on "+name+"'s page.");
  if(!spots.length)return no(name+" has already logged that session, so only the calendar will change.");
  const place=v.place.trim().replace(/\s+/g," ").replace(/^(at\s+|@\s*)/i,""),text=(plainTime(v.start,v.end)+(place?" at "+place:"")).slice(0,80);
  return {t,plan:p,spots,text,note:name+"'s plan will say \""+text+"\""+(spots.length>1?" for "+spots.length+" sessions":"")+" too."};
}
// Changes only the time line. The database refuses if the plan has changed or a session has just been logged.
async function savePlanTime({t,plan:p,spots,text}){
  const was=((await Data.plans(t.p.id)).find(x=>x.id===p.id)||{}).data,now=structuredClone(was);
  for(const [w,d,n] of spots){const s=now[w].d[d][n],old=p.data[w].d[d][n];if(!s||s.title!==old.title||(s.when||"")!==(old.when||""))throw new Error("changed since");s.when=text}
  if(JSON.stringify(now)!==JSON.stringify(was))await Data.changePlan(p.id,was,now);
  const p2={...p,data:now};t.plans=t.plans.map(x=>x.id===p.id?p2:x);if(t.plan&&t.plan.id===p.id)t.plan=p2;
}
const calForm=()=>({kind:calKind(),who:$("cal-who").value,day:$("cal-day").value,start:$("cal-from").value,end:$("cal-to").value,place:$("cal-place").value,weekly:!$("cal-weekly-row").hidden&&$("cal-weekly").checked,until:$("cal-until").value});
function calNote(){$("cal-until-row").hidden=$("cal-weekly-row").hidden||!$("cal-weekly").checked;const l=planLink(calForm());$("cal-plan").textContent=l?l.note:""}

/* ---------- The box for adding or changing one ---------- */

const calKind=()=>document.querySelector('#cal-box [name=cal-kind]:checked').value;
const calTitle=()=>{const who=$("cal-who").value.trim().replace(/\s+/g," ");return calKind()+(who?": "+who:"")};
const calSay=(t,bad)=>{$("cal-msg").textContent=t;$("cal-msg").classList.toggle("bad",!!bad)};
function calLabels(){$("cal-who-l").textContent=({PT:"Who, first name only",Event:"What is it?"})[calKind()]||"Label (optional)"}
function openEntry(e,day){
  const m=e&&/^\s*(PT\b|Gym coaching\b|Event(?=:))[\s:\-\u2013]*(.*)$/i.exec(e.title);
  calEdit=e?{id:e.id,etag:e.etag,weekly:e.weekly}:{id:crypto.randomUUID().replace(/-/g,""),isNew:true};
  $("cal-h").textContent=e?"Change this entry":"Add to calendar";
  const kind=m?({p:"PT",g:"Gym coaching",e:"Event"})[m[1][0].toLowerCase()]:"PT";document.querySelectorAll('#cal-box [name=cal-kind]').forEach(r=>r.checked=r.value===kind);
  $("cal-who").value=m?m[2]:"";$("cal-day").value=e?e.start.slice(0,10):day||(+calFrom===+thisMonth()?isoDay(today):"");   // no guess for other months, so a wrong day can't slip through
  $("cal-from").value=e&&!e.allDay?e.start.slice(11):"";$("cal-to").value=e&&!e.allDay?e.end.slice(11):"";$("cal-place").value=e?e.place:"";
  $("cal-weekly").checked=false;$("cal-until").value="";$("cal-weekly-row").hidden=!!e;$("cal-one").hidden=!(e&&e.weekly);
  $("cal-names").replaceChildren(...team.filter(t=>!isHidden(t)).map(t=>{const o=el("option");o.value=t.p.name;return o}));
  $("cal-del").hidden=!e;$("cal-del").textContent=e&&e.weekly?"Delete this one":"Delete";$("cal-later").hidden=!(e&&e.weekly);$("cal-later").textContent="Delete this and all later ones";
  [$("cal-del"),$("cal-later")].forEach(b=>delete b.dataset.sure);
  calBusy(false);calLabels();calNote();calSay("");
  // The box holds one date, so saving would cut a longer entry down to a day
  if(e&&(e.allDay?isoDay(new Date(+parseDay(e.start)+129600000)):e.start.slice(0,10))<e.end.slice(0,10)){$("cal-save").disabled=true;calSay("This runs over more than one day, so change it in Google Calendar.")}
  $("cal-box").showModal();
}
const calBusy=on=>{$("cal-box").querySelectorAll("button,input").forEach(b=>b.disabled=on);$("cal-save").textContent=on?"Saving…":"Save"};
async function calSend(ask,done){
  const mine=calEdit;calBusy(true);calSay("");
  try{await Data.calendar(ask)}
  catch(e){if(calEdit===mine){calBusy(false);calSay("It wasn't saved. "+calWords(e),true)}return}
  const say=await done();if(calEdit!==mine)return;
  $("cal-box").close();await loadCal();if(coAt===CAL)$("coachlist-msg").textContent=say;
}
$("cal-form").addEventListener("submit",ev=>{
  ev.preventDefault();
  const [day,start,end]=["cal-day","cal-from","cal-to"].map(i=>$(i).value),bad=(id,t)=>{calSay(t,true);$(id).focus()};
  if(calKind()==="PT"&&!$("cal-who").value.trim())return bad("cal-who","Who is the PT with?");
  if(calKind()==="Event"&&!$("cal-who").value.trim())return bad("cal-who","What is the event?");
  if(!day)return bad("cal-day","Pick a date.");
  if(!start!==!end)return bad(start?"cal-to":"cal-from","Add both times, or leave both empty for all day.");
  if(start&&end<=start)return bad("cal-to","The finish needs to be after the start.");
  const f=calForm();
  if(f.weekly&&f.until&&f.until<day)return bad("cal-until","The until date needs to be on or after the first one.");
  const link=planLink(f);
  calSend({job:"save",id:calEdit.id,etag:calEdit.etag,isNew:!!calEdit.isNew,title:calTitle(),place:$("cal-place").value,day,start,end,weekly:f.weekly,until:f.weekly?f.until:""},async()=>{
    if(!link)return "Saved to Google Calendar.";
    if(!link.spots.length)return "Saved to Google Calendar. "+link.t.p.name+"'s plan wasn't changed.";
    try{await savePlanTime(link)}catch(e){return "Saved to Google Calendar, but "+link.t.p.name+"'s plan wasn't changed. Click Refresh, then use Change time on "+link.t.p.name+"'s page."}
    return "Saved to Google Calendar and "+link.t.p.name+"'s plan, which now says \""+link.text+"\"."});
});
[["cal-del",false],["cal-later",true]].forEach(([id,later])=>$(id).addEventListener("click",()=>{
  const b=$(id);if(!b.dataset.sure){b.dataset.sure=1;b.textContent=later?"Tap again to delete them all":"Tap again to delete it";return}
  calSend({job:"remove",id:calEdit.id,etag:calEdit.etag,later},()=>"Deleted from Google Calendar."+(planLink(calForm())?" The plan in the athlete's app wasn't changed.":""))}));
document.querySelectorAll('#cal-box [name=cal-kind]').forEach(r=>r.addEventListener("change",calLabels));
// An empty time box would open at the time now. Start it at 12:00, and the finish an hour after the start.
const hourOn=t=>{const h=+t.slice(0,2)+1;return h>23?"23:59":String(h).padStart(2,"0")+t.slice(2)};
[["cal-from",()=>"12:00"],["cal-to",()=>$("cal-from").value?hourOn($("cal-from").value):"12:00"]].forEach(([id,first])=>$(id).addEventListener("pointerdown",()=>{
  const i=$(id);if(!i.value&&!i.disabled){i.value=first();calNote()}}));
["input","change"].forEach(k=>$("cal-form").addEventListener(k,calNote));
$("cal-close").addEventListener("click",()=>$("cal-box").close());
$("cal-box").addEventListener("cancel",e=>{if($("cal-save").disabled)e.preventDefault()});
