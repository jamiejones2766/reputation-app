/* Coaching agreements. JJ pastes one in for an athlete, and the athlete reads and agrees to it in the app.
   Once it's agreed, nobody can change it: the database only allows new ones. */

let deals=[];                             // the logged-in athlete's own agreements, newest first
const waitingDeal=()=>deals.find(d=>!d.agreed_at);
const fullDate=t=>new Date(t).toLocaleString("en-GB",{day:"numeric",month:"long",year:"numeric",hour:"2-digit",minute:"2-digit"});

/* ---------- Showing the wording ---------- */

// Turns headings (#), lists (-), tables (|) and **bold** into a page. Everything is escaped first.
function dealHTML(text){
  const bold=t=>esc(t).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>"),out=[],lines=text.replace(/\r/g,"").split("\n");
  let para=[];const flush=()=>{if(para.length)out.push("<p>"+bold(para.join(" "))+"</p>");para=[]};
  for(let i=0;i<lines.length;i++){
    const l=lines[i],t=l.trim(),h=t.match(/^(#{1,4})\s+(.*)/);
    if(!t){flush();continue}
    if(h){flush();out.push(h[1].length<3?"<h2>"+bold(h[2])+"</h2>":"<h3>"+bold(h[2])+"</h3>");continue}
    if(/^[-*] /.test(t)){flush();out.push("<ul>");let deep=false;
      for(;i<lines.length&&/^\s*[-*] /.test(lines[i]);i++){const sub=/^\s{2,}/.test(lines[i]);if(sub!==deep){out.push(sub?"<ul>":"</ul>");deep=sub}out.push("<li>"+bold(lines[i].trim().slice(2))+"</li>")}
      out.push(deep?"</ul></ul>":"</ul>");i--;continue}
    if(t[0]==="|"){flush();const rows=[];for(;i<lines.length&&lines[i].trim()[0]==="|";i++)rows.push(lines[i].trim().replace(/^\||\|$/g,"").split("|").map(c=>c.trim()));i--;
      const body=rows.filter(r=>!r.every(c=>/^:?-+:?$/.test(c)));out.push("<table><thead><tr>"+body[0].map(c=>"<th>"+bold(c)+"</th>").join("")+"</tr></thead><tbody>"+body.slice(1).map(r=>"<tr>"+r.map(c=>"<td>"+bold(c)+"</td>").join("")+"</tr>").join("")+"</tbody></table>");continue}
    para.push(t);
  }
  flush();return out.join("");
}
const signedLine=d=>"Agreed in the app by "+d.agreed_name+" on "+fullDate(d.agreed_at)+"."+(d.asked_early?" Asked for coaching to start within the 14 days.":"");

// A copy to keep: one file that opens in any browser and can be printed
function saveDeal(d){
  const page='<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+esc(d.title)+'</title><style>body{max-width:720px;margin:40px auto;padding:0 20px;font:16px/1.55 sans-serif;color:#161616}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid #ccc}.signed{margin-top:32px;padding:16px;border:2px solid #161616}</style></head><body><h1>'+esc(d.title)+"</h1>"+dealHTML(d.body)+
    '<div class="signed"><p>Sent by REPutation Hybrid Coaching on '+esc(fullDate(d.sent_at))+".</p><p><b>"+esc(d.agreed_at?signedLine(d):"Not agreed yet.")+"</b></p><p>Reference: "+esc(d.id)+"</p></div></body></html>";
  const a=el("a");a.href=URL.createObjectURL(new Blob([page],{type:"text/html"}));a.download=d.title.replace(/[^\w ]+/g,"").trim().replace(/ +/g,"-").toLowerCase()+".html";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

/* ---------- The athlete ---------- */

async function getDeals(){try{deals=await Data.agreements(me.id)}catch(e){deals=[]}}   // never stops them training
// After logging in: the health check first if JJ has asked for one, and it can't be skipped.
// Then the agreement if one is waiting, unless they've said later on this visit
async function enter(){
  await getChecks();if(waitingCheck()){showCheck();return}
  await getDeals();const d=waitingDeal();
  if(d&&sessionStorage.getItem("rep-deal-later")!==d.id)showDeal();else await openAthlete(me);
}
function dealLinks(){
  const mine=me.role!=="coach";
  $("deal-open").hidden=!mine||!deals.length;$("deal-wait").hidden=!mine||!waitingDeal()||!me.consent_at;
  $("ck-open").hidden=!mine||!checks.length;
}
function showDeal(){
  const w=waitingDeal(),d=w||deals[0];if(!d)return;
  $("deal-h").textContent=d.title;$("deal-intro").hidden=!w;$("deal-body").innerHTML=dealHTML(d.body);
  $("deal-form").hidden=!w;$("deal-done").hidden=!!w;$("deal-msg").textContent="";
  $("deal-later").textContent=w?"Not now, just show my plan":"Back to my training";
  if(w){
    $("deal-yes").checked=$("deal-early").checked=false;$("deal-name").value="";$("deal-early-row").hidden=!d.starts_soon;
    $("deal-yes-say").textContent="I've read this agreement and I agree to it"+(d.pays?", including the payments.":".");
    $("deal-go").textContent=d.pays?"Agree and commit to pay":"I agree";
  }else $("deal-signed").textContent=signedLine(d);
  show("deal");
}
$("deal-form").addEventListener("submit",async e=>{
  e.preventDefault();const d=waitingDeal(),m=$("deal-msg"),b=$("deal-go"),name=$("deal-name").value.trim();if(!d||b.disabled)return;
  if(!$("deal-yes").checked){m.textContent="Tick the box to say you agree.";return}
  if(d.starts_soon&&!$("deal-early").checked){m.textContent="Tick the second box so your coaching can start on time. If you'd rather wait, talk to JJ first.";return}
  if(name.length<2){m.textContent="Type your full name.";$("deal-name").focus();return}
  b.disabled=true;m.textContent="Saving…";
  try{await Data.agree(d.id,name,d.starts_soon);await getDeals();if(deals.length)showDeal();else await openAthlete(me)}
  catch(x){
    if(x.kind==="denied"){await getDeals();if(waitingDeal()){showDeal();$("deal-msg").textContent="JJ has updated this agreement. Please read it again, then agree."}else if(deals.length)showDeal();else m.textContent="JJ has taken this agreement back. Check with JJ."}
    else m.textContent="That didn't save, so nothing has been agreed. Check your connection and try again.";
  }
  b.disabled=false;
});
$("deal-later").addEventListener("click",()=>{const w=waitingDeal();if(w)sessionStorage.setItem("rep-deal-later",w.id);openAthlete(me).catch(boot)});
$("deal-save").addEventListener("click",()=>saveDeal(deals[0]));
$("deal-open").addEventListener("click",showDeal);$("deal-read").addEventListener("click",showDeal);

/* ---------- JJ ---------- */

let dealFor=null,dealList=[],dealSure=false;
const dealState=t=>{const w=t.deals.find(d=>!d.agreed_at),a=t.deals.find(d=>d.agreed_at);return w?"waiting":a?"agreed "+dayName(new Date(a.agreed_at)):"none"};
function openDeals(t){
  dealFor=t;dealList=t.deals;dealSure=false;const w=dealList.find(d=>!d.agreed_at);
  $("dl-h").textContent=t.p.name+"'s agreement";$("dl-msg").textContent="";$("dl-text").value="";$("dl-pays").checked=$("dl-soon").checked=true;
  $("dl-new").textContent=dealList.length?"Send a new one":"Send an agreement";
  $("dl-now").replaceChildren(...dealList.map(d=>{const box=el("details","dlone"),s=el("summary"),body=el("div","deal"),row=el("div","imbtns");
    s.append(el("b","",d.title),el("span","",d.agreed_at?signedLine(d):"Sent "+fullDate(d.sent_at)+". Not agreed yet."));body.innerHTML=dealHTML(d.body);
    row.append(button("btn2",d.agreed_at?"Download signed copy":"Download",()=>saveDeal(d)));
    if(d===w){const x=button("btn2","Take it back",async()=>{if(!x.dataset.sure){x.dataset.sure=1;x.textContent="Tap again to take it back";return}x.disabled=true;
      try{const gone=await Data.withdrawAgreement(d.id);await dealsAgain();$("dl-msg").textContent=gone?"Taken back.":t.p.name+" has already agreed to it, so it stays."}catch(e){x.disabled=false;$("dl-msg").textContent="Nothing has changed. Check your connection and try again."}});row.append(x)}
    box.append(s,row,body);return box}));
  previewDeal();if(!$("dl-box").open)$("dl-box").showModal();
}
async function dealsAgain(){const t=dealFor;t.deals=await Data.agreements(t.p.id);drawCoach();openDeals(t)}
// The first heading is the title. The rest is the agreement.
const readDeal=()=>{const text=$("dl-text").value.trim(),m=text.match(/^#\s+(.+)\n?/);return {title:(m?m[1]:"Coaching agreement").trim().slice(0,150),body:(m?text.slice(m[0].length):text).trim()}};
function previewDeal(){const d=readDeal(),ok=d.body.length>=50;dealSure=false;$("dl-pre").hidden=!ok;$("dl-pre-h").textContent=d.title;$("dl-pre-body").innerHTML=ok?dealHTML(d.body):"";$("dl-send").disabled=!ok;$("dl-send").textContent="Send to "+dealFor.p.name}
$("dl-text").addEventListener("input",previewDeal);
$("dl-send").addEventListener("click",async()=>{
  const b=$("dl-send"),m=$("dl-msg"),d=readDeal(),others=team.filter(t=>t!==dealFor&&new RegExp("\\b"+t.p.name.replace(/[^\w ]/g,".")+"\\b","i").test(d.title+" "+d.body)&&t.p.name.length>2).map(t=>t.p.name);
  if(!dealSure){dealSure=true;b.textContent="Tap again to send";m.textContent=others.length?"Check this is the right one: it mentions "+others.join(" and ")+".":dealFor.p.name+" will see it next time they open the app."+(dealList.some(x=>!x.agreed_at)?" It replaces the one that's waiting.":"");return}
  b.disabled=true;m.textContent="Sending…";
  try{await Data.sendAgreement(dealFor.p.id,d.title,d.body,$("dl-pays").checked,$("dl-soon").checked);await dealsAgain();$("dl-msg").textContent="Sent."}
  catch(e){dealSure=false;b.disabled=false;b.textContent="Send to "+dealFor.p.name;m.textContent="It wasn't sent. Check your connection and try again."}
});
document.querySelector("[data-dl-close]").addEventListener("click",()=>$("dl-box").close());
