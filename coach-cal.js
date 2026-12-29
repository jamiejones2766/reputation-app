/* The coach calendar: a week of JJ's Google Calendar on the dashboard. Only the coach sees it.
   Google keeps the only copy, so a change made here or there shows in both. Coaching entries can be
   added, changed and deleted here. Everything else is only shown. */

let calFrom=null,calItems=null,calMsg="",calAsk=0,calEdit=null;   // Monday on screen, its entries, and the entry in the box

const calDay=n=>new Date(calFrom.getFullYear(),calFrom.getMonth(),calFrom.getDate()+n);
const thisMonday=()=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-(today.getDay()+6)%7);
const CAL_WORDS={setup:"Your Google Calendar isn't linked yet.",readonly:"Google won't let the app change this calendar yet. Check the sharing setting says \"Make changes to events\".",
  changed:"That entry has changed in Google since you opened it. Close this, click Refresh and try again.",gone:"That entry isn't in Google any more. Close this and click Refresh.",
  home:"Only PTs and gym coaching can be changed here. Use Google Calendar for the rest.",offline:"Check your connection and try again."};
const calWords=e=>CAL_WORDS[e.code]||CAL_WORDS[e.kind]||"Something went wrong. Try again in a minute.";

function openCal(){
  coAt=CAL;coPick=null;calFrom=calFrom||thisMonday();$("coachlist-msg").textContent="";
  loadCal();scrollTo(0,0);
}
async function loadCal(){
  const ask=++calAsk;calItems=null;calMsg="Loading…";drawCoach();
  try{const got=await Data.calendar({job:"list",from:isoDay(calFrom),to:isoDay(calDay(6))});if(ask!==calAsk)return;calItems=got.items;calMsg=""}
  catch(e){if(ask!==calAsk)return;calMsg=e.code==="setup"?calWords(e):"Couldn't load your calendar. "+calWords(e)}
  if(coAt===CAL)drawCoach();
}
const calGo=d=>{calFrom=d;loadCal()};

// Entries on one day. Google's end date for an all-day entry is the day after it finishes.
const onDay=iso=>(calItems||[]).filter(e=>e.allDay?e.start<=iso&&iso<e.end:e.start.slice(0,10)<=iso&&(iso+"T00:00"<e.end||e.start.slice(0,10)===iso));
const clock=(e,iso)=>e.allDay?"All day":(e.start.slice(0,10)<iso?"Until ":e.start.slice(11)+(e.end.slice(0,10)>iso?" onwards":" to "))+(e.end.slice(0,10)>iso?"":e.end.slice(11));
// Two timed entries that overlap, when at least one is coaching
const clashes=e=>!e.coaching||e.allDay?[]:(calItems||[]).filter(x=>x!==e&&!x.allDay&&x.start<e.end&&e.start<x.end);

function calPage(){
  const now=+calFrom===+thisMonday(),a=calDay(0),b=calDay(6);
  const top=add(el("section","cohead"),add(el("div"),el("h1","","Calendar"),el("p","sub",dayName(a)+" to "+dayName(b)+" "+b.getFullYear())),
    add(el("div","cobtns"),calArrow("Previous week","prev",-7),now?null:button("btn2","This week",()=>calGo(thisMonday())),calArrow("Next week","next",7),
      calItems?button("btn2 main","Add coaching",()=>openEntry()):null));
  if(!calItems){const p=el("p","sub",calMsg);p.setAttribute("role","status");return [top,add(el("section","copanel"),p)]}
  const board=el("div","coboard");
  for(let n=0;n<7;n++){
    const d=calDay(n),iso=isoDay(d),col=add(el("div","coday"+(+d===+today?" now":"")),add(el("h2","dn"),DN[n],el("small","",d.getDate()+" "+month(d)))),list=onDay(iso);
    list.forEach(e=>{
      if(!e.coaching){col.append(add(el("p","cohome"),el("span","",clock(e,iso)),e.title));return}
      const c=add(button("cocard coach",null,()=>openEntry(e)),kindTile("coach"),el("b","",e.title),el("span","state",clock(e,iso)),e.place?el("span","state",e.place):null,e.weekly?el("span","state","Every week"):null);
      const hit=clashes(e);if(hit.length)c.append(el("span","state clash","Overlaps "+hit.map(x=>x.title).join(", ")));
      col.append(c)});
    if(!list.length)col.append(el("p","cohome","Nothing on"));
    board.append(col);
  }
  return [top,board,el("p","sub","Click a coaching entry to change it. Home entries can only be changed in Google Calendar.")];
}
function calArrow(label,cls,n){const b=button("btn2 calgo "+cls,null,()=>calGo(calDay(n)));b.setAttribute("aria-label",label);return withIcon(b,"chev")}

/* ---------- The box for adding or changing one ---------- */

const calKind=()=>document.querySelector('#cal-box [name=cal-kind]:checked').value;
const calTitle=()=>{const who=$("cal-who").value.trim().replace(/\s+/g," ");return calKind()+(who?": "+who:"")};
const calSay=(t,bad)=>{$("cal-msg").textContent=t;$("cal-msg").classList.toggle("bad",!!bad)};
function calLabels(){$("cal-who-l").textContent=calKind()==="PT"?"Who, first name only":"Label (optional)"}
function openEntry(e){
  const first=+calFrom===+thisMonday()?today:calFrom,m=e&&/^\s*(PT|Gym coaching)\b[\s:\-\u2013]*(.*)$/i.exec(e.title);
  calEdit=e?{id:e.id,etag:e.etag,weekly:e.weekly}:{id:crypto.randomUUID().replace(/-/g,""),isNew:true};
  $("cal-h").textContent=e?"Change this entry":"Add coaching";
  const gym=m&&/^gym/i.test(m[1]);document.querySelectorAll('#cal-box [name=cal-kind]').forEach(r=>r.checked=(r.value==="PT")===!gym);
  $("cal-who").value=m?m[2]:"";$("cal-day").value=e?e.start.slice(0,10):isoDay(first);
  $("cal-from").value=e&&!e.allDay?e.start.slice(11):"";$("cal-to").value=e&&!e.allDay?e.end.slice(11):"";$("cal-place").value=e?e.place:"";
  $("cal-weekly").checked=false;$("cal-weekly-row").hidden=!!e;$("cal-one").hidden=!(e&&e.weekly);
  $("cal-names").replaceChildren(...team.filter(t=>!isHidden(t)).map(t=>{const o=el("option");o.value=t.p.name;return o}));
  $("cal-del").hidden=!e;$("cal-del").textContent=e&&e.weekly?"Delete this one":"Delete";$("cal-later").hidden=!(e&&e.weekly);$("cal-later").textContent="Delete this and all later ones";
  [$("cal-del"),$("cal-later")].forEach(b=>delete b.dataset.sure);
  calBusy(false);calLabels();calSay("");$("cal-box").showModal();
}
const calBusy=on=>{$("cal-box").querySelectorAll("button,input").forEach(b=>b.disabled=on);$("cal-save").textContent=on?"Saving…":"Save"};
async function calSend(ask,done){
  const mine=calEdit;calBusy(true);calSay("");
  try{await Data.calendar(ask)}
  catch(e){if(calEdit===mine){calBusy(false);calSay("It wasn't saved. "+calWords(e),true)}return}
  $("cal-box").close();await loadCal();if(coAt===CAL)$("coachlist-msg").textContent=done;
}
$("cal-form").addEventListener("submit",ev=>{
  ev.preventDefault();
  const [day,start,end]=["cal-day","cal-from","cal-to"].map(i=>$(i).value),bad=(id,t)=>{calSay(t,true);$(id).focus()};
  if(calKind()==="PT"&&!$("cal-who").value.trim())return bad("cal-who","Who is the PT with?");
  if(!day)return bad("cal-day","Pick a date.");
  if(!start!==!end)return bad(start?"cal-to":"cal-from","Add both times, or leave both empty for all day.");
  if(start&&end<=start)return bad("cal-to","The finish needs to be after the start.");
  calSend({job:"save",id:calEdit.id,etag:calEdit.etag,isNew:!!calEdit.isNew,title:calTitle(),place:$("cal-place").value,day,start,end,weekly:$("cal-weekly").checked},"Saved to Google Calendar.");
});
[["cal-del",false],["cal-later",true]].forEach(([id,later])=>$(id).addEventListener("click",()=>{
  const b=$(id);if(!b.dataset.sure){b.dataset.sure=1;b.textContent=later?"Tap again to delete them all":"Tap again to delete it";return}
  calSend({job:"remove",id:calEdit.id,etag:calEdit.etag,later},"Deleted from Google Calendar.")}));
document.querySelectorAll('#cal-box [name=cal-kind]').forEach(r=>r.addEventListener("change",calLabels));
$("cal-close").addEventListener("click",()=>$("cal-box").close());
$("cal-box").addEventListener("cancel",e=>{if($("cal-save").disabled)e.preventDefault()});
