/* The Food tab, for athletes the coach has switched on, and the food parts of the coach dashboard.
   They have to agree before anything is stored. Claude works out new foods on the server (supabase/functions/food-read);
   anything typed or tapped again uses the numbers already saved. */

const MACROS=["kcal","protein","carbs","fat"];
// How each type of day changes the normal-day targets. Protein stays the same
const DAY_KINDS={rest:{name:"Rest",kcal:.88,carbs:.75},normal:{name:"Normal",kcal:1,carbs:1},hard:{name:"Hard",kcal:1.15,carbs:1.3},carbload:{name:"Carb load",kcal:1.22,carbs:1.65}};
const FOOD_BACK=45;                       // days loaded at a time
const HARD_EFFORT=7,HARD_MINS=60;         // a day with a session at or over either of these counts as hard
const HARD_WORDS=/threshold|interval|tempo|time trial|\brace\b|race sim|\bsim\b|\bmax\b/i;
let food=null;                            // {on, agreed, targets} for the athlete on screen, or null
let fd={of:null};                         // {of, from, entries, days, saved}: what's loaded, and who it belongs to
let fdSavedOpen=null,fdDay=null,fdToday=null,fdOpen=null,fdBusy=false,fdLast=[],fdFind="",fdAsk=0;
const fdTimers={};

/* ---------- Sums ---------- */

const sumFood=list=>list.reduce((t,e)=>{MACROS.forEach(k=>t[k]+=+e[k]||0);return t},{kcal:0,protein:0,carbs:0,fat:0});
// On a carb load day, fat is whatever is left of the calories, so the numbers always add up
function dayTargets(set,kind){
  const k=DAY_KINDS[kind]||DAY_KINDS.normal,up=(v,f)=>v==null?null:Math.round(v*f);
  const t={kcal:up(set.kcal,k.kcal),protein:set.protein??null,carbs:up(set.carbs,k.carbs),fat:set.fat??null};
  if(kind==="carbload"&&MACROS.every(m=>t[m]!=null))t.fat=Math.min(t.fat,Math.max(0,Math.round((t.kcal-4*t.protein-4*t.carbs)/9)));
  return t;
}
const amountText=e=>e.unit?Math.round(e.amount*10)/10+e.unit:"x "+Math.round(e.amount*10)/10;
function scaleFood(e,amount){
  e.amount=Math.min(20000,Math.max(e.unit?1:.5,Math.round(amount*10)/10));
  MACROS.forEach(k=>e[k]=Math.round(e.base[k]*e.amount/e.base.amount));
}
const foodItem=e=>({name:e.name,amount:+e.amount,unit:e.unit,kcal:e.kcal,protein:e.protein,carbs:e.carbs,fat:e.fat,confidence:e.confidence,note:e.note||"",source:e.source||"",source_url:e.source_url||""});
// Where the numbers came from, in a few words
const siteOf=u=>{try{const x=new URL(u);return x.protocol==="https:"?x.hostname.replace(/^www\./,""):""}catch(e){return ""}};
const sourceText=e=>({label:"from the label",stated:"your numbers",web:siteOf(e.source_url)?"from "+siteOf(e.source_url):"",photo:"rough guess from a photo",estimate:e.confidence==="low"?"rough guess":"estimate"}[e.source]??(e.confidence==="low"?"rough guess":""));
const sameFood=(a,b)=>sameName(a.name,b.name)&&a.unit===b.unit;
// Different from the last time by more than a quarter, for the same amount
function oddFood(x,list){
  const was=list.find(e=>sameFood(e,x)&&!e.check_note);if(!was||!+was.amount)return "";
  const then=Math.round(was.kcal/was.amount*x.amount);
  return Math.abs(then-x.kcal)>Math.max(25,then*.25)?"Last time, this much was "+then+" kcal.":"";
}

/* ---------- The type of day ---------- */

// Uses what's been logged first, then what's planned. A type they've tapped always wins
function kindOf(day,rec){
  if(rec&&rec.kind)return {kind:rec.kind,why:"set for this day"};
  const d=parseDay(day),k=Math.round((d-START)/864e5),wk=W[Math.floor(k/7)],inPlan=k>=0&&!!wk;
  const ss=inPlan?wk.d[k%7].filter(s=>s.k!=="rest"):[],mine=own.filter(x=>x.day===day);
  const did=ss.filter(isLogged).map(s=>({t:s.title,e:logs[s.id].effort})).concat(mine.map(x=>({t:x.title,e:x.effort,m:x.minutes})));
  const tough=did.find(x=>x.e>=HARD_EFFORT||x.m>=HARD_MINS);
  if(tough)return {kind:"hard",why:"logged: "+tough.t};
  const left=ss.filter(s=>!isLogged(s)),plan=left.find(s=>HARD_WORDS.test([s.title,...(s.blocks||[]).filter(b=>b.t==="run").map(b=>b.kind+" "+b.target)].join(" ")));
  if(plan)return {kind:"hard",why:"planned: "+plan.title};
  if(did.length)return {kind:"normal",why:"logged: "+did[0].t};
  if(left.length)return {kind:"normal",why:"planned: "+left[0].title};
  return inPlan?{kind:"rest",why:"nothing planned"}:{kind:"normal",why:"outside your plan"};
}

/* ---------- Loading ---------- */

const addDays=(day,n)=>{const d=parseDay(day);d.setDate(d.getDate()+n);return isoDay(d)};
const foodOn=()=>!!(food&&food.on);
// Called when an athlete's app opens. If it can't load, the tab stays hidden and the rest of the app carries on
async function openFood(who){
  let got=null;try{got=await Data.foodSettings(who.id)}catch(e){}
  if(athlete!==who)return;
  food=got;fd={of:null};fdDay=null;fdOpen=fdSavedOpen=null;fdLast=[];fdFind="";
  $("t-food").hidden=!foodOn();document.querySelector("nav").classList.toggle("five",foodOn());
}
async function loadFood(){
  const who=athlete,ask=++fdAsk,left=()=>athlete!==who||ask!==fdAsk;if(!foodOn())return;
  const agreed=!!food.agreed;$("fd-ask").hidden=agreed;$("fd-main").hidden=!agreed;$("fd-yes").hidden=$("fd-no-say").hidden=!canLog();
  if(!agreed){$("fd-ask-say").hidden=canLog();$("fd-ask-say").textContent=me.id===who.id?"Agree to the privacy notice first, then come back here.":who.name+" hasn't agreed to this yet.";return}
  const now=isoDay(today);if(!fdDay||(fdDay===fdToday&&fdToday!==now))fdDay=now;fdToday=now;    // left open overnight: move on to the new day
  const from=addDays(fdDay<isoDay(today)?fdDay:isoDay(today),-FOOD_BACK);
  if(fd.of!==who.id)$("fd-msg").textContent="Loading…";
  try{
    const [entries,days,saved]=await Promise.all([Data.foodEntries(who.id,from),Data.foodDays(who.id,from),Data.foodSaved(who.id)]);
    if(left())return;
    const typing=document.activeElement&&document.activeElement.closest("#fd-list input,#fd-found input");
    if(fd.of===who.id&&(fdBusy||typing||Object.keys(fdTimers).length))return;                  // don't undo something being saved or typed
    if(fd.of!==who.id){$("fd-text").value=canLog()?(stored(localStorage,foodDraftKey()).t||""):""}
    fd={of:who.id,from,entries,days,saved};$("fd-msg").textContent="";drawFood();
  }catch(e){if(!left())$("fd-msg").textContent="Couldn't load your food. Check your connection and try again."}
}
const foodDraftKey=()=>"rep-drafts:food:"+athlete.id;
function keepFoodDraft(){const t=$("fd-text").value;if(!canLog())return;if(t.trim())localStorage.setItem(foodDraftKey(),JSON.stringify({t}));else localStorage.removeItem(foodDraftKey())}
const foodOf=day=>fd.entries.filter(e=>e.day===day);
const dayRec=day=>fd.days.find(d=>d.day===day);

/* ---------- Drawing ---------- */

const foodSay=(t,bad)=>{const m=$("fd-msg");m.textContent=t;m.classList.toggle("bad",!!bad)};
function drawFood(){
  if(fd.of!==athlete.id)return;
  const mine=canLog(),now=isoDay(today),list=foodOf(fdDay),rec=dayRec(fdDay),{kind,why}=kindOf(fdDay,rec),t=sumFood(list),goal=dayTargets(food,kind),yest=addDays(now,-1);
  $("fd-day").textContent=fdDay===now?"Today":fdDay===yest?"Yesterday":dayName(parseDay(fdDay));$("fd-next").disabled=fdDay>=now;
  // Yesterday has food on it but nobody has said if that was everything
  const y=dayRec(yest),asking=mine&&fdDay===now&&foodOf(yest).length&&(!y||y.done==null);
  $("fd-yest").hidden=!asking;
  $("fd-kinds").replaceChildren(...Object.entries(DAY_KINDS).map(([k,d])=>{const b=button("",d.name,()=>setDay(fdDay,{kind:k}));b.setAttribute("aria-pressed",k===kind);b.disabled=!mine;return b}));
  $("fd-why").textContent=DAY_KINDS[kind].name+" day, "+why;
  $("fd-totals").replaceChildren(...MACROS.map(k=>{
    const u=k==="kcal"?"":"g",g=goal[k],over=g!=null&&t[k]>g,box=el("div",k==="kcal"?"fdbig":"");
    add(box,add(el("p"),el("span","",k==="kcal"?"Calories":k[0].toUpperCase()+k.slice(1)),el("b","",t[k]+u),g==null?null:el("small",over?"over":"",over?(t[k]-g)+u+" over "+g+u:(g-t[k])+u+" left of "+g+u)));
    if(g!=null){const bar=el("i","fdbar"),fill=el("i",over?"over":"");fill.style.width=Math.min(100,t[k]/(g||1)*100)+"%";bar.append(fill);box.append(bar)}
    return box}));
  $("fd-add").hidden=!mine;
  $("fd-list").replaceChildren(...(list.length?[...list].reverse().map(foodRow):[el("p","sub",mine?"Nothing logged for this day yet.":"Nothing logged for this day.")]));
  const done=rec?rec.done:null;$("fd-done").hidden=!mine||!list.length;$("fd-done").textContent=done?"Day finished. Tap to reopen it":"Finish day";$("fd-done").classList.toggle("on",!!done);
  $("fd-done-say").hidden=!mine||!list.length;$("fd-done-say").textContent=done?"This day counts towards your averages.":"Tap this when you've logged everything. Only finished days count towards your averages.";
  if(mine)drawQuick(list);drawFoodWeek();
  $("fd-saved").hidden=$("fd-stop").hidden=!mine;if(mine&&!(fdSavedOpen&&$("fd-found").querySelector(".fdsaveedit")))drawSaved();if(mine)showFresh();
  $("fd-old").hidden=!mine||!canMove();
}
function foodRow(e){
  const open=fdOpen===e.id,mine=canLog(),box=el("div","fdrow"+(e.check_note?" odd":""));
  const top=button("fdtop",null,()=>{fdOpen=open?null:e.id;drawFood()});top.setAttribute("aria-expanded",open);
  add(top,add(el("span"),el("b","",e.name),el("small","",[amountText(e),e.at,sourceText(e)].filter(Boolean).join(" · "))),el("span","fdk",e.kcal));box.append(top);
  if(e.check_note)add(box,add(el("p","fdcheck"),el("b","","Check this one. "),e.check_note),mine?add(el("div","fdbtns"),button("btn2","It's right",()=>foodIsRight(e)),open?null:button("btn2","Change it",()=>{fdOpen=e.id;drawFood()})):null);
  if(!open)return box;
  const say=el("p","fdm",`${e.protein}g protein · ${e.carbs}g carbs · ${e.fat}g fat`),inside=add(el("div","fdin"),say,e.note?el("p","sub",e.note):null);box.append(inside);
  if(e.source==="web"&&siteOf(e.source_url)){const a=el("a","sub","See where these numbers came from");a.href=e.source_url;a.target="_blank";a.rel="noopener noreferrer";inside.append(a)}
  if(!mine)return box;
  const step=e.unit==="g"?10:e.unit==="ml"?25:1,amt=el("input");amt.inputMode="decimal";amt.value=e.amount;amt.setAttribute("aria-label","Amount"+(e.unit?" in "+e.unit:""));
  const to=v=>{if(!(v>0)){amt.value=e.amount;return}scaleFood(e,v);keepEntry(e);drawFood()};
  amt.addEventListener("change",()=>to(parseFloat(amt.value.replace(",","."))));
  const less=button("btn2","−",()=>to(e.amount-step)),more=button("btn2","+",()=>to(e.amount+step));less.setAttribute("aria-label","Less");more.setAttribute("aria-label","More");
  add(inside,add(el("div","fdstep"),less,amt,el("span","",e.unit||"of them"),more));
  // Changing the numbers themselves. They're for the amount shown
  const form=el("details","fdedit"),boxes={};form.append(el("summary","","Correct the numbers"));
  const field=(k,name,v)=>{const l=el("label","",name),i=el("input");i.value=v;if(k!=="name")i.inputMode="numeric";boxes[k]=i;l.append(i);return l};
  add(form,field("name","Food",e.name),add(el("div","fdfour"),field("kcal","Calories",e.kcal),field("protein","Protein",e.protein),field("carbs","Carbs",e.carbs),field("fat","Fat",e.fat)),
    button("btn2","Save the numbers",()=>{
      const v=Object.fromEntries(MACROS.map(k=>[k,Math.round(parseFloat(boxes[k].value))])),name=boxes.name.value.trim().slice(0,160);
      if(!name||MACROS.some(k=>!(v[k]>=0&&v[k]<=(k==="kcal"?20000:5000)))){foodSay("Fill in every box with a number.",true);return}
      const old=e.name;Object.assign(e,v,{name,confidence:"high",source:"stated",source_url:"",note:"",check_note:"",base:{amount:+e.amount,...v}});keepEntry(e);rememberFood(e,old);foodSay("Saved. It'll use these numbers next time.");drawFood()}));
  return add(box,add(inside,form,button("btn2 fdbin","Remove",()=>dropEntry(e))));
}
// One-tap foods: what they log most, with the amount from last time
function usualFoods(){
  const seen=new Map();
  [...fd.entries].reverse().forEach(e=>{if(e.check_note)return;const k=e.name.trim().toLowerCase(),x=seen.get(k);if(x)x.n++;else seen.set(k,{e,n:1})});
  return [...seen.values()].sort((a,b)=>b.n-a.n);
}
function drawQuick(list){
  const usual=usualFoods().slice(0,8),before=foodOf(addDays(fdDay,-1)).filter(e=>!e.check_note);
  $("fd-quick").replaceChildren(...usual.map(({e})=>{const b=button("fdchip",null,()=>logCopies([e]));return add(b,el("b","",e.name),el("small","",amountText(e)+" · "+e.kcal+" kcal"))}));
  $("fd-quick-h").hidden=!usual.length;
  $("fd-same").hidden=!before.length||!!list.length;$("fd-same").textContent="Same as the day before ("+before.length+(before.length===1?" food, ":" foods, ")+sumFood(before).kcal+" kcal)";
  $("fd-undo").hidden=!fdLast.length;$("fd-undo").textContent=fdLast.length>1?"Undo the last "+fdLast.length+" foods":"Undo";
}
function drawSaved(){
  const f=fdFind.trim().toLowerCase(),hits=fd.saved.filter(s=>!f||s.phrase.includes(f)||s.items.some(i=>i.name.toLowerCase().includes(f)));
  $("fd-saved-n").textContent="Saved foods ("+fd.saved.length+")";
  $("fd-found").replaceChildren(...hits.slice(0,30).map(s=>{
    if(fdSavedOpen===s.phrase)return savedForm(s);
    const row=el("div","fdsave"),log=button("",null,()=>logPhrase(s.phrase,s.items));log.setAttribute("aria-label","Log "+s.phrase);
    add(log,el("b","",s.phrase),el("small","",s.items.map(i=>i.name+" "+amountText(i)).join(", ")+" · "+sumFood(s.items).kcal+" kcal"));
    const bin=button("link","Forget",async()=>{if(!bin.dataset.sure){bin.dataset.sure=1;bin.textContent="Tap again";return}
      try{await Data.forgetFood(athlete.id,s.phrase);fd.saved=fd.saved.filter(x=>x!==s);drawFood()}catch(e){foodSay(foodProblem(e),true)}});
    return add(row,log,button("link","Edit",()=>{fdSavedOpen=s.phrase;drawSaved()}),bin)}),hits.length>30?el("p","sub","Showing 30 of "+hits.length+". Search to find the rest."):!hits.length?el("p","sub",fd.saved.length?"Nothing matches that.":"Foods you log are remembered here."):"");
}

// Changing a saved food. Days already logged stay as they are
function savedForm(s){
  const box=el("div","fdsaveedit"),rows=s.items.map(i=>{
    const f={},field=(k,name,v)=>{const l=el("label","",name),x=el("input");x.value=v;if(k!=="name")x.inputMode="decimal";f[k]=x;l.append(x);return l};
    add(box,field("name","Food",i.name),add(el("div","fdfour"),field("amount","Amount"+(i.unit?" ("+i.unit+")":""),i.amount),field("kcal","Calories",i.kcal),field("protein","Protein",i.protein),field("carbs","Carbs",i.carbs),field("fat","Fat",i.fat)));
    return {i,f}});
  box.prepend(el("b","",s.phrase));
  return add(box,add(el("div","fdbtns"),button("btn2","Save",async()=>{
    const items=rows.map(({i,f})=>{const n=k=>parseFloat(f[k].value.replace(",","."));return {...i,name:f.name.value.trim().slice(0,160),amount:Math.round(n("amount")*10)/10,...Object.fromEntries(MACROS.map(k=>[k,Math.round(n(k))])),confidence:"high",source:"stated",source_url:"",note:""}});
    if(items.some(i=>!i.name||!(i.amount>0&&i.amount<=20000)||MACROS.some(k=>!(i[k]>=0&&i[k]<=(k==="kcal"?20000:5000))))){foodSay("Fill in every box with a number.",true);return}
    try{await Data.rememberFood(athlete.id,{phrase:s.phrase,items});s.items=items;fdSavedOpen=null;foodSay("Saved food changed. Days you've already logged stay the same.");drawSaved()}catch(e){foodSay(foodProblem(e),true)}
  }),button("btn2","Cancel",()=>{fdSavedOpen=null;drawSaved()})));
}

/* ---------- The last 7 days ---------- */

// Averages use finished days only, so an unfinished day never looks like eating less
function foodWeek(entries,days,set,count=7){
  const rows=Array.from({length:count},(_,i)=>{const day=addDays(isoDay(today),i+1-count),list=entries.filter(e=>e.day===day),rec=days.find(d=>d.day===day),{kind}=kindOf(day,rec);
    return {day,kind,n:list.length,done:rec?rec.done:null,sum:sumFood(list),goal:dayTargets(set,kind)}});
  const full=rows.filter(r=>r.done&&r.n),mean=(list,f)=>list.length?Math.round(list.reduce((n,r)=>n+f(r),0)/list.length):null;
  const gap=list=>list.length&&set.kcal!=null?mean(list,r=>r.sum.kcal-r.goal.kcal):null;
  return {rows,full,avg:full.length?Object.fromEntries(MACROS.map(k=>[k,mean(full,r=>r.sum[k])])):null,gap:gap(full),hard:full.filter(r=>r.kind==="hard"),hardGap:gap(full.filter(r=>r.kind==="hard"))};
}
const gapText=n=>Math.abs(n)<50?"about on target":Math.abs(n)+" kcal a day "+(n<0?"under":"over")+" target";
const finished=n=>n+(n===1?" finished day":" finished days");
function drawFoodWeek(){
  const w=foodWeek(fd.entries,fd.days,food),top=Math.max(1,...w.rows.map(r=>Math.max(r.sum.kcal,r.goal.kcal||0)));
  $("fd-week").replaceChildren(...w.rows.map(r=>{
    const b=button(r.done&&r.n?"":"part",null,()=>{goFoodDay(r.day)}),bar=el("i"),fill=el("i");fill.style.height=r.sum.kcal/top*100+"%";bar.append(fill);
    if(r.goal.kcal!=null){const mark=el("em");mark.style.bottom=r.goal.kcal/top*100+"%";bar.append(mark)}
    b.setAttribute("aria-label",dayName(parseDay(r.day))+": "+(r.n?r.sum.kcal+" calories, "+(r.done?"finished":"not finished"):"nothing logged"));
    return add(b,el("small","",r.n?r.sum.kcal:"–"),bar,el("span","",DN[(parseDay(r.day).getDay()+6)%7]))}));
  $("fd-avg").textContent=w.avg?"Average from "+finished(w.full.length)+": "+w.avg.kcal+" kcal, "+w.avg.protein+"g protein, "+w.avg.carbs+"g carbs, "+w.avg.fat+"g fat."+(w.gap==null?"":" That's "+gapText(w.gap)+"."):"No averages yet. They start when you finish a day.";
  $("fd-hard").hidden=w.hardGap==null;if(w.hardGap!=null)$("fd-hard").textContent="Hard days: "+gapText(w.hardGap)+", from "+finished(w.hard.length)+".";
}

// The last week or two as plain text, to paste into Claude or a message
function weekText(count){
  const w=foodWeek(fd.entries,fd.days,food,count),nums=t=>t.kcal+" kcal, "+t.protein+"g protein, "+t.carbs+"g carbs, "+t.fat+"g fat",goal=g=>MACROS.filter(k=>g[k]!=null).map(k=>g[k]+(k==="kcal"?" kcal":"g "+k)).join(", ");
  const out=["Food log, last "+count+" days, to "+dayName(today),""];
  w.rows.forEach(r=>{
    const head=dayName(parseDay(r.day))+": ";
    if(!r.n){out.push(head+"nothing logged","");return}
    out.push(head+DAY_KINDS[r.kind].name.toLowerCase()+" day, "+(r.done?"finished":"not finished, so food may be missing"),"  Total: "+nums(r.sum)+(goal(r.goal)?" (target "+goal(r.goal)+")":""));
    fd.entries.filter(e=>e.day===r.day).forEach(e=>out.push("  "+(e.at?e.at+" ":"")+e.name+", "+amountText(e)+": "+nums(e)+(sourceText(e)?" ["+sourceText(e)+"]":"")+(e.check_note?" (not checked yet)":"")));
    out.push("")});
  out.push(w.avg?"Average from "+finished(w.full.length)+": "+nums(w.avg)+(w.gap==null?"":". "+gapText(w.gap)):"No finished days, so no average.","Nothing logged means it wasn't logged, not that nothing was eaten.");
  return out.join("\n");
}
document.querySelectorAll("[data-fdcopy]").forEach(b=>b.addEventListener("click",async()=>{
  const t=weekText(+b.dataset.fdcopy),m=$("fd-copy-msg"),box=$("fd-copy");
  try{await navigator.clipboard.writeText(t);box.hidden=true;m.textContent="Copied. Paste it wherever you need it."}
  catch(e){box.value=t;box.hidden=false;box.select();m.textContent="Copy the text below."}
}));

/* ---------- Saving ---------- */

const foodProblem=e=>({offline:"No connection, so that didn't save. Try again when you're back online.",loggedout:"You've been logged out. Log in again to save.",denied:"You can't save here at the moment. Let JJ know."}[navigator.onLine===false?"offline":e&&e.kind]||"That didn't save. Try again in a minute.");
const FOOD_ERR={empty:"There's nothing checked on the day before to copy.",limit:"You've reached today's limit for new foods. Foods you've logged before still work.",unreadable:"I couldn't work that out. Try naming the food and the amount.",setup:"New foods aren't set up yet. Let JJ know.",credit:"New foods aren't working at the moment. Let JJ know.",denied:"You can't log new foods at the moment. Let JJ know.",login:"You've been logged out. Log in again."};
async function setDay(day,change){
  const who=athlete.id,old=dayRec(day)||{day,kind:null,done:null},now={...old,...change};
  if(change.done&&!now.kind)now.kind=kindOf(day,old).kind;                                   // a finished day keeps its type, even if the plan changes later
  const put=x=>{fd.days=fd.days.filter(d=>d.day!==day).concat(x)};put(now);drawFood();
  try{await Data.saveFoodDay(who,now)}catch(e){if(fd.of===who){put(old);drawFood();foodSay(foodProblem(e),true)}}
}
// Waits a moment, so tapping + five times saves once
function keepEntry(e){clearTimeout(fdTimers[e.id]);fdTimers[e.id]=setTimeout(()=>flushEntry(e),600)}
async function flushEntry(e){
  const who=fd.of;clearTimeout(fdTimers[e.id]);delete fdTimers[e.id];
  try{await Data.saveFood(who,[e])}catch(x){if(fd.of===who)foodSay(foodProblem(x)+" Your last change to "+e.name+" isn't stored yet.",true)}
}
function flushFood(){if(fd.entries)Object.keys(fdTimers).forEach(id=>{const e=fd.entries.find(x=>x.id===id);if(e)flushEntry(e);else{clearTimeout(fdTimers[id]);delete fdTimers[id]}})}
async function dropEntry(e){
  clearTimeout(fdTimers[e.id]);delete fdTimers[e.id];
  try{await Data.deleteFood([e.id]);fd.entries=fd.entries.filter(x=>x!==e);fdLast=fdLast.filter(id=>id!==e.id);foodSay(e.name+" removed.");drawFood()}catch(x){foodSay(foodProblem(x),true)}
}
// Adds foods to one day. The day is fixed at the start, so moving to another day while it saves can't change where they go
async function putFoods(items,day,phrase){
  const who=fd.of,d=new Date(),at=day===isoDay(d)?String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"):null;
  const rows=items.map(x=>{const i=foodItem(x);return {id:crypto.randomUUID(),day,at,...i,check_note:x.check||"",phrase:phrase??"",base:{amount:i.amount,kcal:i.kcal,protein:i.protein,carbs:i.carbs,fat:i.fat}}});
  await Data.saveFood(who,rows);
  if(fd.of!==who)return rows;
  fd.entries.push(...rows);fdLast=rows.map(r=>r.id);return rows;
}
async function foodJob(go){
  if(fdBusy||!canLog())return;
  fdBusy=true;$("fd-add").classList.add("busy");$("fd-go").disabled=true;
  try{await go()}catch(e){foodSay(foodProblem(e),true)}
  fdBusy=false;$("fd-add").classList.remove("busy");$("fd-go").disabled=false;drawFood();
}
const added=rows=>foodSay("Added "+rows.map(r=>r.name).join(", ").slice(0,120)+(rows.some(r=>r.check_note)?". Check the one marked below.":"."));
const logCopies=list=>foodJob(async()=>added(await putFoods(list,fdDay,list.length===1?list[0].phrase:"")));
const logPhrase=(phrase,items)=>foodJob(async()=>added(await putFoods(items,fdDay,phrase)));
async function savePhrase(phrase,items){
  if(!phrase)return;const row={phrase,items:items.map(foodItem)};
  try{await Data.rememberFood(athlete.id,row);fd.saved=[row].concat(fd.saved.filter(s=>s.phrase!==phrase))}catch(e){}            // only a shortcut, so never in the way
}
// After a correction, the saved phrase gets the new numbers too
function rememberFood(e,oldName){
  if(!e.phrase)return;const s=fd.saved.find(x=>x.phrase===e.phrase),rows=foodOf(e.day).filter(x=>x.phrase===e.phrase);
  if(s)savePhrase(e.phrase,s.items.map(i=>sameName(i.name,oldName)?e:i));else if(!rows.some(x=>x.check_note))savePhrase(e.phrase,rows);
}
function foodIsRight(e){e.check_note="";keepEntry(e);rememberFood(e,e.name);drawFood()}

// "Same as yesterday" means a different thing each day, so it's never saved as a food
const YESTERDAY=/^(the )?same (as yesterday|again|as the day before)$|^(the |my )?usual$/;
const relative=p=>YESTERDAY.test(p)||/\byesterday\b|\bsame (as|again)\b|\bthe day before\b/.test(p);
const dayBefore=day=>foodOf(addDays(day,-1)).filter(e=>!e.check_note);
const phraseOf=t=>t.trim().toLowerCase().replace(/\s+/g," ").slice(0,300);
const plainFood=({name,amount,unit,kcal,protein,carbs,fat})=>({name,amount,unit,kcal,protein,carbs,fat});
// Up to 8 foods that share a word with what they typed, so "a banana" gets the same numbers as "banana"
function knownFoods(text){
  const words=new Set(phraseOf(text).split(/[^a-z0-9%]+/).filter(w=>w.length>2)),seen=new Set(),out=[];
  for(const i of [...fd.entries].reverse().filter(e=>!e.check_note).concat(fd.saved.flatMap(s=>s.items))){
    const k=i.name.toLowerCase();if(seen.has(k)||!k.split(/[^a-z0-9%]+/).some(w=>words.has(w)))continue;
    seen.add(k);out.push(foodItem(i));if(out.length===8)break}
  return out.map(plainFood);
}
const withChecks=(items,fresh)=>items.map(x=>({...x,check:x.check||(fresh?"":oddFood(x,[...fd.entries].reverse().concat(fd.saved.flatMap(s=>s.items))))}));
const typedLines=()=>$("fd-text").value.split(/\n+/).map(t=>t.trim()).filter(Boolean);
const savedFor=line=>{const p=phraseOf(line);return relative(p)?null:fd.saved.find(s=>s.phrase===p)};
const showFresh=()=>{$("fd-fresh").hidden=!fd.saved||!typedLines().some(savedFor)};
// One food or meal per line. Lines that don't work go back in the box
function logTyped(fresh){
  const lines=typedLines(),day=fdDay;if(!lines.length){foodSay("Type what you ate first.",true);return}
  foodJob(async()=>{
    const rows=[];
    while(lines.length){
      const line=lines[0],phrase=phraseOf(line),again=relative(phrase),hit=fresh?null:savedFor(line),before=again||/\busual\b/.test(phrase)?dayBefore(day):[];
      try{
        if(again&&!before.length)throw Object.assign(new Error("Food"),{code:"empty"});
        if(hit)rows.push(...await putFoods(hit.items,day,phrase));
        else if(YESTERDAY.test(phrase))rows.push(...await putFoods(before,day,""));
        else{
          foodSay("Working out "+line.slice(0,60)+"… Looking up a brand can take a minute.");
          const got=withChecks(await Data.readFood({text:line,known:fresh?[]:knownFoods(line),before:before.map(plainFood)}),fresh),put=await putFoods(got,day,again?"":phrase);
          rows.push(...put);if(!again&&!got.some(x=>x.check))await savePhrase(phrase,put);
        }
      }catch(e){
        $("fd-text").value=lines.join("\n");keepFoodDraft();fdLast=rows.map(r=>r.id);foodSay((e.code&&FOOD_ERR[e.code])||foodProblem(e)+" What you typed is still in the box.",true);return}
      lines.shift();$("fd-text").value=lines.join("\n");keepFoodDraft();showFresh();
    }
    fdLast=rows.map(r=>r.id);added(rows);
  });
}
// Makes the photo smaller before it's sent. It isn't stored anywhere
async function smallPhoto(file){
  const pic=await createImageBitmap(file),s=Math.min(1,1568/Math.max(pic.width,pic.height)),c=document.createElement("canvas");
  c.width=Math.round(pic.width*s);c.height=Math.round(pic.height*s);c.getContext("2d").drawImage(pic,0,0,c.width,c.height);pic.close();
  return c.toDataURL("image/jpeg",.9).split(",")[1];
}
function logPhoto(file){
  const text=$("fd-text").value.trim(),day=fdDay,named=text.replace(/[^a-z]/gi,"").length>2?phraseOf(text):"";
  foodJob(async()=>{
    foodSay("Looking at the photo… This can take a minute.");let image;
    try{image=await smallPhoto(file)}catch(e){foodSay("That photo couldn't be opened. Try taking it again.",true);return}
    try{
      const got=withChecks(await Data.readFood({text,image,known:knownFoods(text)})),put=await putFoods(got,day,named);
      $("fd-text").value="";keepFoodDraft();showFresh();if(named&&!relative(named)&&!got.some(x=>x.check||x.source==="photo"))await savePhrase(named,put);added(put);
    }catch(e){foodSay(e.code==="unreadable"?"I couldn't make that out. For a label, get closer with the nutrition table in focus. For a meal, get the whole plate in.":(e.code&&FOOD_ERR[e.code])||foodProblem(e),true)}
  });
}
function goFoodDay(day){
  flushFood();fdDay=day;fdOpen=null;fdLast=[];foodSay("");
  if(day<addDays(fd.from,1))loadFood();else drawFood();
}

/* ---------- Moving over from the old Food Log ---------- */

// Offered for two weeks after they agree, until there are days from well before then. Days move last, so that means it's all done
const MOVE_DAYS=14;
const canMove=()=>{const from=new Date(food.agreed),before=addDays(isoDay(from),-7);return Date.now()-from<MOVE_DAYS*864e5&&!fd.days.some(d=>d.day<before)};

// Turns the text from Food Log > Settings > Data into rows. The same food always gets the same id, so importing twice adds nothing
async function readOldFood(text,who){
  const d=JSON.parse(text);if(!d||typeof d.logs!=="object"||!d.logs)throw new Error("Not a food log");
  const int=v=>Math.max(0,Math.round(+v)||0),entries=[],days=[],saved=[];
  const item=e=>{const name=String(e.name||"").trim().slice(0,160),unit=["g","ml"].includes(e.unit)?e.unit:"",amount=+e.amount>0?Math.max(.1,Math.round(e.amount*10)/10):1;
    return name?{name,amount,unit,kcal:int(e.kcal),protein:int(e.protein),carbs:int(e.carbs),fat:int(e.fat),confidence:["high","medium","low"].includes(e.confidence)?e.confidence:"medium",note:String(e.note||"").slice(0,300)}:null};
  for(const [day,rec] of Object.entries(d.logs)){
    if(!/^\d{4}-\d\d-\d\d$/.test(day)||!rec||!Array.isArray(rec.entries)||!rec.entries.length)continue;
    for(const [n,e] of rec.entries.entries()){
      const i=item(e);if(!i)continue;
      const h=[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode([who,day,e.id||n].join("|"))))].slice(0,16);h[6]=h[6]&15|64;h[8]=h[8]&63|128;
      const x=h.map(b=>b.toString(16).padStart(2,"0")).join(""),b=e.base&&+e.base.amount>0?e.base:i;
      entries.push({id:[x.slice(0,8),x.slice(8,12),x.slice(12,16),x.slice(16,20),x.slice(20)].join("-"),day,at:/^[0-2]\d:[0-5]\d$/.test(e.ts)?e.ts:null,...i,check_note:"",phrase:"",source:"",source_url:"",base:{amount:+b.amount,kcal:int(b.kcal),protein:int(b.protein),carbs:int(b.carbs),fat:int(b.fat)}});
    }
    days.push({day,kind:DAY_KINDS[rec.dayType]?rec.dayType:null,done:null});
  }
  const phrases=new Set();
  for(const [k,items] of Object.entries(d.library||{})){const phrase=phraseOf(k),list=(Array.isArray(items)?items:[]).map(item).filter(Boolean);if(phrase&&!relative(phrase)&&list.length&&!phrases.has(phrase)){phrases.add(phrase);saved.push({phrase,items:list})}}
  return {entries,days,saved};
}
$("fd-old-go").addEventListener("click",async()=>{
  const b=$("fd-old-go"),m=$("fd-old-msg"),who=athlete.id;let got;
  try{got=await readOldFood($("fd-old-text").value,who)}catch(e){m.textContent="That isn't the text from Food Log. In Food Log, open Settings, then Data, and copy all of it.";return}
  if(!got.entries.length&&!got.saved.length){m.textContent="There's no food in that.";return}
  let moved=0;b.disabled=true;m.textContent="Moving "+got.entries.length+" entries and "+got.saved.length+" saved foods…";
  try{
    for(let i=0;i<got.entries.length;i+=200){const some=got.entries.slice(i,i+200);await Data.saveFood(who,some);moved+=some.length}
    // Days and saved foods already in here stay as they are
    const have=new Set((await Data.foodDays(who,"2000-01-01")).map(d=>d.day)),kept=new Set((await Data.foodSaved(who)).map(s=>s.phrase));
    const days=got.days.filter(d=>!have.has(d.day)),saved=got.saved.filter(s=>!kept.has(s.phrase));
    if(saved.length)await Data.rememberFood(who,saved);if(days.length)await Data.saveFoodDay(who,days);
    $("fd-old-text").value="";await loadFood();foodSay("Moved "+got.entries.length+" entries from "+got.days.length+" days, and "+got.saved.length+" saved foods.");
  }catch(e){console.error("Moving over",e.message);m.textContent=(moved?moved+" of "+got.entries.length+" entries moved, then it stopped.":"Nothing moved.")+" It's safe to try again: nothing is added twice."+(e.message?" The reason given was: "+String(e.message).slice(0,200):"")}
  b.disabled=false;
});

/* ---------- Buttons ---------- */

$("fd-prev").addEventListener("click",()=>goFoodDay(addDays(fdDay,-1)));
$("fd-next").addEventListener("click",()=>{if(fdDay<isoDay(today))goFoodDay(addDays(fdDay,1))});
$("fd-text").addEventListener("input",()=>{keepFoodDraft();showFresh()});
$("fd-go").addEventListener("click",()=>logTyped());
$("fd-fresh").addEventListener("click",()=>logTyped(true));
$("fd-photo").addEventListener("change",e=>{const f=e.target.files[0];e.target.value="";if(f)logPhoto(f)});
$("fd-same").addEventListener("click",()=>logCopies(foodOf(addDays(fdDay,-1)).filter(e=>!e.check_note)));
$("fd-undo").addEventListener("click",()=>{const ids=fdLast;foodJob(async()=>{ids.forEach(id=>{clearTimeout(fdTimers[id]);delete fdTimers[id]});await Data.deleteFood(ids);fd.entries=fd.entries.filter(e=>!ids.includes(e.id));fdLast=[];foodSay("Undone.")})});
$("fd-done").addEventListener("click",()=>{const r=dayRec(fdDay);setDay(fdDay,{done:r&&r.done?null:true})});
$("fd-y-yes").addEventListener("click",()=>setDay(addDays(isoDay(today),-1),{done:true}));
$("fd-y-no").addEventListener("click",()=>setDay(addDays(isoDay(today),-1),{done:false}));
$("fd-y-add").addEventListener("click",()=>goFoodDay(addDays(isoDay(today),-1)));
$("fd-find").addEventListener("input",()=>{fdFind=$("fd-find").value;drawSaved()});
$("fd-yes").addEventListener("click",async()=>{
  const b=$("fd-yes");b.disabled=true;$("fd-ask-msg").textContent="Saving…";
  try{food.agreed=await Data.foodConsent(true);$("fd-ask-msg").textContent="";await loadFood()}catch(e){$("fd-ask-msg").textContent="That didn't save, so nothing has changed. Check your connection and try again."}
  b.disabled=false;
});
$("fd-stop-go").addEventListener("click",async()=>{
  const b=$("fd-stop-go"),m=$("fd-stop-msg");
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent="Tap again to delete it all";m.textContent="This deletes every food, day and saved food in the app. It can't be undone.";return}
  b.disabled=true;
  try{Object.keys(fdTimers).forEach(id=>{clearTimeout(fdTimers[id]);delete fdTimers[id]});await Data.foodConsent(false);localStorage.removeItem(foodDraftKey());food.agreed=null;fd={of:null};m.textContent="";await loadFood()}catch(e){m.textContent="Nothing has changed. Check your connection and try again."}
  delete b.dataset.sure;b.textContent="Stop and delete my food log";b.disabled=false;
});
document.addEventListener("visibilitychange",()=>{if(document.hidden)flushFood()});

/* ---------- The coach dashboard ---------- */

let fdFor=null;
// Loads who has Food on, then the last 7 days for those who do. Kept on each entry in team as t.food
async function teamFood(){
  const mine=team;let all;
  try{all=await Data.allFoodSettings()}catch(e){mine.forEach(t=>t.food={lost:true});if(team===mine)drawTeamFood();return}
  mine.forEach(t=>t.food={set:all.find(s=>s.athlete_id===t.p.id)||null});
  if(team===mine)drawTeamFood();
  const from=addDays(isoDay(today),-6);
  await Promise.all(mine.filter(t=>t.food.set&&t.food.set.on&&t.food.set.agreed).map(async t=>{
    try{const [e,d]=await Promise.all([Data.foodEntries(t.p.id,from),Data.foodDays(t.p.id,from)]);t.food.entries=e;t.food.days=d}catch(e){t.food.lost=true}
    if(team===mine)drawTeamFood()}));
}
function drawTeamFood(){
  const t=team.find(x=>x.p.id===coAt),old=$("co-food");if(!t)return;
  const b=$("co-food-btn");if(b)b.textContent=foodWord(t);
  if(old)old.replaceWith(foodPanel(t));
}
const foodWord=t=>!t.food||t.food.lost?"Food":t.food.set&&t.food.set.on?"Food: on":"Food: off";
function foodButton(t){const b=button("btn2",foodWord(t),()=>openFoodBox(t));b.id="co-food-btn";return b}
function foodPanel(t){
  const f=t.food,box=el("section","copanel");box.id="co-food";
  if(!f||(!f.lost&&!(f.set&&f.set.on))){box.hidden=true;return box}
  box.append(el("h2","","Food, last 7 days"));
  if(f.lost)return add(box,el("p","sub","Couldn't load this. Press Refresh to try again."));
  if(!f.set.agreed)return add(box,el("p","sub","Waiting for "+t.p.name+" to agree in the Food tab."));
  if(!f.entries)return add(box,el("p","sub","Loading…"));
  standIn(t);const w=foodWeek(f.entries,f.days,f.set),tb=el("table"),head=el("tr"),body=el("tbody"),cell=(tag,scope,text,cls)=>{const c=el(tag,cls||"",text);if(scope)c.scope=scope;return c};
  head.append(cell("th","col",""),...w.rows.map(r=>cell("th","col",DN[(parseDay(r.day).getDay()+6)%7]+" "+parseDay(r.day).getDate())),cell("th","col","Average"));
  const row=(name,show,last)=>body.append(add(el("tr"),cell("th","row",name),...w.rows.map(r=>cell("td","",r.n?show(r):"–",!r.n?"none":r.done?"":"fdpart")),cell("td","",last)));
  row("Type of day",r=>DAY_KINDS[r.kind].name,"");
  row("Calories",r=>r.sum.kcal+(r.goal.kcal!=null?" of "+r.goal.kcal:""),w.avg?String(w.avg.kcal):"–");
  ["protein","carbs","fat"].forEach(k=>row(k[0].toUpperCase()+k.slice(1),r=>r.sum[k]+(r.goal[k]!=null?" of "+r.goal[k]:"")+"g",w.avg?w.avg[k]+"g":"–"));
  row("Finished",r=>r.done?"Yes":r.done===false?"No":"Not said","");
  return add(box,el("p","sub",w.avg?"Averages come from "+finished(w.full.length)+(w.gap==null?".":": "+gapText(w.gap)+".")+(w.hardGap==null?"":" Hard days: "+gapText(w.hardGap)+"."):"No finished days yet, so there are no averages. Grey days may have food missing."),add(el("div","coscroll"),add(tb,add(el("thead"),head),body)));
}
function openFoodBox(t){
  fdFor=t;const s=t.food&&t.food.set,known=t.food&&!t.food.lost;
  $("fdb-h").textContent=t.p.name+"'s food log";$("fdb-on").checked=!!(s&&s.on);$("fdb-save").disabled=!known;
  MACROS.forEach(k=>$("fdb-"+k).value=s&&s[k]!=null?s[k]:"");
  $("fdb-state").textContent=!known?"This couldn't load. Check your connection and refresh.":!s||!s.on?"It's off, so "+t.p.name+" doesn't see a Food tab.":s.agreed?"On. They agreed on "+dayName(new Date(s.agreed))+".":"On. They haven't agreed yet, so nothing is stored.";
  $("fdb-msg").textContent="";$("fd-box").showModal();
}
$("fdb-form").addEventListener("submit",async e=>{
  e.preventDefault();const t=fdFor,m=$("fdb-msg"),b=$("fdb-save"),LIMITS={kcal:[1000,8000],protein:[20,500],carbs:[20,1500],fat:[10,400]},v={};
  for(const k of MACROS){const x=$("fdb-"+k).value.trim();v[k]=x?Math.round(+x):null;if(x&&!(v[k]>=LIMITS[k][0]&&v[k]<=LIMITS[k][1])){m.textContent=(k==="kcal"?"Calories":k[0].toUpperCase()+k.slice(1))+" should be between "+LIMITS[k].join(" and ")+", or empty.";$("fdb-"+k).focus();return}}
  b.disabled=true;m.textContent="Saving…";
  try{await Data.setFood(t.p.id,$("fdb-on").checked,v);$("fd-box").close();$("coachlist-msg").textContent="Saved. Food is "+($("fdb-on").checked?"on":"off")+" for "+t.p.name+".";await teamFood()}
  catch(x){m.textContent="That didn't save. Check your connection and try again."}
  b.disabled=false;
});
document.querySelector("[data-fdb-close]").addEventListener("click",()=>$("fd-box").close());
