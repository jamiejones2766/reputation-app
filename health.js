/* Health checks. JJ asks an athlete for one, and it opens before anything else in the app until they've sent it.
   Short: the health questions, an emergency contact and a signature. Full: JJ's onboarding questions as well.
   To change a question, edit it here. Answers already sent keep the wording they were given to. */

const FLAGGED=11;                         // a yes to health questions 1 to 11 means "speak to JJ"
const HEALTH=[
  "Do you have a heart condition or high blood pressure, or have you had either in the past?",
  "Do you ever get pain, tightness or pressure in your chest, at rest or when you exercise?",
  "Have you fainted, or felt dizzy enough to lose your balance, in the last 12 months?",
  "Do you ever get unusually out of breath, or feel your heart racing or skipping, without a clear reason?",
  "Has a parent, brother or sister had a serious heart problem, or died suddenly, before the age of 50?",
  "Do you have any other ongoing health condition, such as asthma, diabetes or epilepsy?",
  "Do you take any regular medication?",
  "Do you have an injury, or a bone, joint or back problem, that exercise could make worse?",
  "Have you had surgery, a hospital stay or a serious illness in the last 12 months?",
  "Are you pregnant, or have you had a baby in the last 6 months?",
  "Has a doctor, physio or other health professional told you to limit exercise, or avoid any type of it?",
  "Is there anything else I should know before you train?"
];
// kind: yn, line, text, pick, rate. must: it can't be skipped. Everything in the health check must be answered.
const ask=(id,q,kind,more={})=>({id,q,kind,...more});
const goal=(id,name,what,sub)=>[ask(id+"-what",name+": "+what,"text"),ask(id+"-how",name+": how will we measure it, and where are you with that right now?","text",{sub}),ask(id+"-sure",name+": how confident are you that you'll hit it?","rate",{top:10,ends:["Not confident","Certain"]})];
const CK_HEALTH={h:"Health check",intro:"Before you start training, I need to know about anything that could affect how safely you exercise. Answer yes or no, and add a few details to any yes. Only you and JJ can see your answers.",
  qs:HEALTH.map((q,i)=>ask("health-"+(i+1),q,"yn",{must:true,flag:i<FLAGGED,sub:i===6?"If yes, say what it is, and whether it affects your heart rate.":""}))};
const CK_END={h:"Emergency contact",intro:"Someone I can call if something happens while we're training. Please check they're happy for me to have their number.",
  qs:[ask("contact-name","Their name","line",{must:true}),ask("contact-who","How do they know you?","line",{must:true}),ask("contact-phone","Their phone number","line",{must:true,type:"tel"})]};
const CK_FULL=[
  {h:"About you",intro:"Thanks for joining. Please fill this in as honestly as you can. There are no wrong answers, and the more detail you give me, the better I can tailor your programme.",
    qs:[ask("age","Age","line",{mode:"numeric"}),ask("place","Location","line"),ask("job","Occupation","pick",{of:["Desk based","Physical","Shifts"],other:true})]},
  {h:"Training availability",qs:[ask("days","How many days per week can you realistically train?","pick",{of:["1-2","2-3","3-4","4-5","5-6"]}),ask("mins","How long can your sessions be (minutes)?","pick",{of:["30","45","60","75","90"]}),
    ask("times","What days/times work best for you?","text"),ask("away","Do you have any upcoming events, holidays or commitments in the next 12 weeks that will affect training?","text")]},
  {h:"Running",qs:[ask("pace","What is your current comfortable running pace per km?","line"),ask("five","What is your most recent 5k time, and roughly when did you run it?","line"),ask("longest","What is the longest run you've done in the last 3 months?","text"),
    ask("running","How would you describe your running? Are you confident, comfortable, or does it feel like your biggest limiter?","text")]},
  {h:"Station self-assessment",intro:"Rate yourself 1 to 5 on each station. 1 = very weak or no experience, 5 = strong and confident.",
    qs:["SkiErg","Sled Push","Sled Pull","Burpee Broad Jumps","Rower","Farmers Carry","Sandbag Lunges","Wall Balls"].map(n=>ask("st-"+n.replace(/\W/g,"").toLowerCase(),n,"rate",{top:5}))},
  {h:"Your goals",intro:"I plan everything backwards from your goals, so we'll make them SMART: specific, measurable, achievable, relevant and time-bound. Rough answers are fine here, we'll sharpen them together on our call.",
    qs:[ask("race","Which race are you training for, and what date is it?","line",{sub:"If you haven't booked one yet, just say so."}),
      ...goal("short","Short term","what do you want to have achieved by the end of your first 4 weeks?","A time, a distance, a weight, a number of sessions."),
      ...goal("medium","Medium term","what do you want to have achieved by the end of 12 weeks?"),...goal("long","Long term","what does a great result at your race look like to you?"),
      ask("improve","What is the single biggest thing you want to improve before race day?","text"),ask("why","Why do these goals matter to you?","text"),ask("block","What is most likely to get in the way, and what would help?","text")]},
  {h:"Lifestyle",qs:[ask("sleep","How is your sleep generally?","pick",{of:["Poor","Ok","Good","Great"]}),ask("food","How would you rate your nutrition?","pick",{of:["Poor","Ok","Good","Great"]}),ask("stress","Stress levels day to day?","pick",{of:["Low","Manageable","High","Very high"]})]},
  {h:"Coaching",qs:[ask("feedback","How do you prefer to receive feedback?","pick",{of:["Voice note","Video call","Video message","Written"]}),ask("pushed","How do you respond to being pushed?","pick",{of:["Love it","Hate it","Somewhere in-between"]}),
    ask("watch","Which smartwatch or fitness tracker do you use?","pick",{of:["Garmin","Apple Watch","COROS","WHOOP","Polar","Fitbit","I don't use one"],other:true})]}
];
const ckSteps=kind=>kind==="full"?[...CK_FULL,CK_HEALTH,CK_END]:[CK_HEALTH,CK_END];
const ckTitle=kind=>kind==="full"?"Getting started questionnaire":"Health check";

/* ---------- The athlete ---------- */

let checks=[],ckAt=0,ckSaid={};           // their own checks (newest first), the page they're on, and what they've typed
const waitingCheck=()=>checks.find(c=>!c.done_at);
const ckKey=()=>"rep-drafts:check:"+me.id;   // kept on this phone until it's sent
const ckKeep=()=>{try{localStorage.setItem(ckKey(),JSON.stringify({at:ckAt,said:ckSaid}))}catch(e){}};
// If this fails, the app says it can't connect. It never lets someone past a check it couldn't look for.
async function getChecks(){checks=await Data.healthChecks(me.id)}
// Coming back to the app without closing it: open a check JJ has asked for since. What they've typed in a log is kept.
async function checkAgain(){
  if(me.role==="coach"||!me.consent_at||Object.keys(busy).length)return;
  await getChecks();if(waitingCheck()&&!$("screen-app").hidden&&!Object.keys(busy).length)showCheck();
}
function showCheck(){
  const c=waitingCheck(),d=stored(localStorage,ckKey());
  ckSaid=d.said||{};ckAt=c?Math.min(d.at||0,ckSteps(c.kind).length-1):0;
  $("ck-form").hidden=!c;$("ck-done").hidden=!!c;
  if(c)ckDraw();else ckSent();
  show("check");
}
function ckDraw(){
  const steps=ckSteps(waitingCheck().kind),s=steps[ckAt],last=ckAt===steps.length-1;
  $("ck-h").textContent=s.h;$("ck-step").textContent="Part "+(ckAt+1)+" of "+steps.length;$("ck-intro").textContent=s.intro||"";$("ck-intro").hidden=!s.intro;
  $("ck-qs").replaceChildren(...s.qs.map(ckQuestion));
  $("ck-sign").hidden=!last;$("ck-yes").checked=false;$("ck-back").hidden=!ckAt;$("ck-go").textContent=last?"Sign and send":"Next";$("ck-msg").textContent="";
}
function ckQuestion(q){
  const got=()=>ckSaid[q.id]||(ckSaid[q.id]={}),now=ckSaid[q.id]||{},id="ck-q-"+q.id;
  const field=(tag,key,label,extra={})=>{const l=el("label","field",label),i=el(tag);i.id=id+"-"+key;l.htmlFor=i.id;i.maxLength=tag==="input"?200:2000;Object.assign(i,extra);i.value=now[key]||"";
    i.addEventListener("input",()=>{got()[key]=i.value;box.classList.remove("miss");ckKeep()});return [l,i]};
  let box;
  if(q.kind==="line"||q.kind==="text"){
    box=el("div","ckq");const [l,i]=field(q.kind==="line"?"input":"textarea","a",q.q,q.kind==="line"?{type:q.type||"text",inputMode:q.mode||"",autocomplete:"off"}:{});
    box.append(l);if(q.sub)box.append(el("p","sub",q.sub));box.append(i);
  }else{
    box=el("fieldset","ckq");box.append(el("legend","",q.q));if(q.sub)box.append(el("p","sub",q.sub));
    const of=q.kind==="yn"?["Yes","No"]:q.kind==="rate"?Array.from({length:q.top},(_,i)=>String(i+1)):q.of.concat(q.other?["Other"]:[]);
    const row=el("div","ckopts"+(q.kind==="rate"?" rate":q.kind==="yn"?" yn":"")),more=q.kind==="yn"||q.other?el("div","ckmore"):null;
    of.forEach(o=>{const l=el("label"),i=el("input");i.type="radio";i.name=id;i.value=o;i.checked=now.a===o;l.append(i,el("span","",o));row.append(l);
      i.addEventListener("change",()=>{got().a=o;box.classList.remove("miss");if(more)more.hidden=o!=="Yes"&&o!=="Other";ckKeep()})});
    box.append(row);
    if(q.ends){const e=el("p","ckends");e.append(el("span","","1 = "+q.ends[0]),el("span","",q.top+" = "+q.ends[1]));box.append(e)}
    if(more){more.hidden=now.a!=="Yes"&&now.a!=="Other";more.append(...field(q.kind==="yn"?"textarea":"input","d",q.kind==="yn"?"A few details":"What is it?"));box.append(more)}
  }
  box.dataset.q=q.id;return box;
}
// What's missing from one answer, or "" if it's fine
function ckMissing(q){
  const x=ckSaid[q.id]||{},a=(x.a||"").trim(),d=(x.d||"").trim();
  if(!a)return q.must?(q.kind==="yn"?"Answer yes or no to each question.":"Fill in all three boxes."):"";
  if(q.kind==="yn"&&a==="Yes"&&!d)return "Add a few details to each yes.";
  if(q.type==="tel"&&(a.match(/\d/g)||[]).length<7)return "Check the phone number.";
  return "";
}
function ckStuck(){
  const s=ckSteps(waitingCheck().kind)[ckAt],bad=s.qs.map(q=>[q,ckMissing(q)]).filter(x=>x[1]);
  document.querySelectorAll("#ck-qs .miss").forEach(e=>e.classList.remove("miss"));
  if(!bad.length)return false;
  bad.forEach(([q])=>document.querySelector('[data-q="'+q.id+'"]').classList.add("miss"));
  $("ck-msg").textContent=bad[0][1];
  const first=document.querySelector("#ck-qs .miss");first.scrollIntoView({block:"center"});
  const x=[...first.querySelectorAll("input,textarea")].find(i=>i.offsetParent&&(i.type!=="radio"||!ckSaid[bad[0][0].id]?.a)&&!i.value.trim()||i.type==="radio"&&!ckSaid[bad[0][0].id]?.a);if(x)x.focus({preventScroll:true});
  return true;
}
// The answers as they're stored: each question's own words, so they still make sense if the questions change later
const ckAnswers=kind=>ckSteps(kind).flatMap(s=>s.qs.map(q=>{const x=ckSaid[q.id]||{},a=(x.a||"").trim(),d=(x.d||"").trim(),more=d&&(a==="Yes"||a==="Other");
  return {s:s.h,id:q.id,q:q.q,a,...(more?{d}:{}),...(q.flag&&a==="Yes"?{flag:true}:{})}}));
$("ck-form").addEventListener("submit",async e=>{
  e.preventDefault();const c=waitingCheck(),m=$("ck-msg"),b=$("ck-go"),name=$("ck-name").value.trim();if(!c||b.disabled||ckStuck())return;
  const steps=ckSteps(c.kind);
  if(ckAt<steps.length-1){ckAt++;ckKeep();ckDraw();scrollTo(0,0);$("ck-h").focus({preventScroll:true});return}
  const gap=steps.findIndex(s=>s.qs.some(ckMissing));if(gap>=0){ckAt=gap;ckDraw();ckStuck();return}   // something on an earlier page
  if(!$("ck-yes").checked){m.textContent="Tick the box to say your answers are true.";return}
  if(name.length<2){m.textContent="Type your full name.";$("ck-name").focus();return}
  b.disabled=true;m.textContent="Sending…";
  try{await Data.sendHealthCheck(c.id,name,ckAnswers(c.kind));localStorage.removeItem(ckKey());ckSaid={};
    // It's in. If the list won't load now, carry on with what was just sent
    await getChecks().catch(()=>{});if(waitingCheck()&&waitingCheck().id===c.id)await enter();else showCheck()}
  catch(x){
    if(x.kind==="denied"){try{await getChecks();if(!waitingCheck()){localStorage.removeItem(ckKey());if(checks.length)showCheck();else await enter()}else{showCheck();$("ck-msg").textContent="JJ has just sent this again. Your answers are still here. Check them, then send."}}catch(y){m.textContent="It wasn't sent. Your answers are kept on this phone. Check your connection and try again."}}
    else m.textContent="It wasn't sent. Your answers are kept on this phone. Check your connection and try again.";
  }
  b.disabled=false;
});
$("ck-back").addEventListener("click",()=>{ckAt--;ckKeep();ckDraw();scrollTo(0,0)});
function ckSent(){
  const c=checks.find(x=>x.done_at),yes=ckFlags(c).length;
  $("ck-h").textContent=yes?"Speak to JJ first":"Thanks, that's everything";
  $("ck-say").textContent=yes?"You've answered yes to something, so please speak to JJ before your next session. JJ may ask you to check with your doctor first. If you get chest pain, or feel faint, stop and get medical help. In an emergency, call 999."
    :"Stop and tell JJ if anything changes or doesn't feel right.";
  $("ck-signed").textContent=ckSigned(c);$("ck-mine").replaceChildren(...ckList(c));
}
$("ck-on").addEventListener("click",()=>enter().catch(boot));
$("ck-open").addEventListener("click",showCheck);

/* ---------- Showing one that's been sent ---------- */

const ckFlags=c=>(c.answers||[]).filter(x=>x.flag);
const ckSigned=c=>"Signed by "+c.signed_name+" on "+fullDate(c.done_at)+".";
function ckList(c){
  const out=[];let part="";
  c.answers.forEach(x=>{if(x.s!==part){part=x.s;out.push(el("h3","",part))}
    const p=el("div","cka"+(x.flag?" yes":""));p.append(el("p","sub",x.q),el("p","",(x.a||"No answer")+(x.d?": "+x.d:"")));out.push(p)});
  return out;
}

/* ---------- JJ ---------- */

let ckFor=null;
const ckCount=n=>n===1?"1 yes answer":n+" yes answers";
function checkState(t){
  if(!t.checks)return "couldn't load";
  const w=t.checks.find(c=>!c.done_at),d=t.checks.find(c=>c.done_at);
  if(w)return "waiting for them";
  return d?"done "+dayName(new Date(d.done_at))+(ckFlags(d).length?", "+ckCount(ckFlags(d).length):""):"not asked";
}
// On the dashboard until JJ marks each one as dealt with
function checksPanel(){
  const list=team.filter(t=>!isHidden(t)).flatMap(t=>(t.checks||[]).filter(c=>c.done_at&&!c.seen_at).map(c=>({t,c})));if(!list.length)return null;
  const box=add(el("section","copanel"),el("h2","","Health checks to read"));box.id="co-checks";
  list.forEach(({t,c})=>{const n=ckFlags(c).length,b=button("ckrow",null,()=>openChecks(t));add(b,el("b","",t.p.name),el("span",n?"flag":"sub",n?ckCount(n)+". Speak to them before they train":"All clear"),el("span","sub","Sent "+dayName(new Date(c.done_at))));box.append(b)});
  return box;
}
function openChecks(t){
  ckFor=t;const list=t.checks||[],w=list.find(c=>!c.done_at),m=$("cb-msg");m.textContent=t.checks?"":"This couldn't load. Check your connection and refresh.";
  $("cb-h").textContent=t.p.name+"'s health check";
  $("cb-now").replaceChildren(...list.map((c,i)=>{const box=el("details","dlone"),s=el("summary");
    s.append(el("b","",ckTitle(c.kind)),el("span","",c.done_at?ckSigned(c):"Asked "+fullDate(c.asked_at)+". Not filled in yet."));box.append(s);
    if(!c.done_at){box.open=true;const x=button("btn2","Take it back",async()=>{if(!x.dataset.sure){x.dataset.sure=1;x.textContent="Tap again to take it back";return}x.disabled=true;
      try{const gone=await Data.withdrawHealthCheck(c.id);await checksAgain();m.textContent=gone?"Taken back. "+t.p.name+" can go straight into the app.":t.p.name+" has already sent it."}catch(e){x.disabled=false;m.textContent="Nothing has changed. Check your connection and try again."}});box.append(x);return box}
    box.open=i===(w?1:0);const n=ckFlags(c);
    if(n.length){const f=el("div","ckflags");f.append(el("b","flag",ckCount(n.length)),...n.map(x=>el("p","",x.q+" "+x.d)));box.append(f)}
    const who=k=>(c.answers.find(x=>x.id==="contact-"+k)||{}).a||"";box.append(el("p","ckcall","Emergency contact: "+who("name")+" ("+who("who")+"), "+who("phone")));
    if(c.seen_at)box.append(el("p","sub","You marked this as dealt with on "+fullDate(c.seen_at)+"."));
    else{const x=button("btn2",n.length?"I've dealt with this":"I've read this",async()=>{x.disabled=true;try{await Data.seenHealthCheck(c.id);await checksAgain();m.textContent="Marked as done."}catch(e){x.disabled=false;m.textContent="That didn't save. Check your connection and try again."}});box.append(x)}
    box.append(...ckList(c));return box}));
  ["short","full"].forEach(k=>{const b=$("cb-"+k);delete b.dataset.sure;b.disabled=!t.checks;b.textContent=k==="full"?"Ask for the full one":"Ask for the short one"});
  if(!$("cb-box").open)$("cb-box").showModal();
}
async function checksAgain(){const t=ckFor;t.checks=await Data.healthChecks(t.p.id);drawCoach();openChecks(t)}
["short","full"].forEach(k=>$("cb-"+k).addEventListener("click",async()=>{
  const b=$("cb-"+k),m=$("cb-msg"),t=ckFor;
  if(!b.dataset.sure){b.dataset.sure=1;b.textContent="Tap again to ask "+t.p.name;m.textContent=t.p.name+" won't see their plan until they've sent it."+(t.checks.some(c=>!c.done_at)?" It replaces the one that's waiting.":"");return}
  b.disabled=true;m.textContent="Sending…";
  try{await Data.askHealthCheck(t.p.id,k);await checksAgain();$("cb-msg").textContent="Asked. It opens the next time "+t.p.name+" uses the app."}
  catch(e){delete b.dataset.sure;b.disabled=false;b.textContent=k==="full"?"Ask for the full one":"Ask for the short one";m.textContent="It wasn't sent. Check your connection and try again."}
}));
document.querySelector("[data-cb-close]").addEventListener("click",()=>$("cb-box").close());
