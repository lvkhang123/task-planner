// Task planner app: syncs through Supabase and sends its own reminders.
(()=>{
"use strict";
const CFG=window.TP_CONFIG||{};
const READY=/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(CFG.url||"")&&typeof CFG.key==="string"&&CFG.key.length>20&&!/PASTE/.test(CFG.key);
const FN=String(CFG.url||"").replace(/\/$/,"")+"/functions/v1/reminders";
const HZ=[["1d","1 day"],["3d","3 days"],["1w","1 week"]];
const QD={1:["Do first","Urgent · Important"],2:["Schedule","Important"],3:["Quick / delegate","Urgent"],4:["Later","Neither"]};
const OFFS=[[0,"On the day"],[1,"1 day before"],[2,"2 days before"],[3,"3 days before"],[7,"1 week before"]];
const DEF_REMIND={offsets:[1,0],time:"08:00"};
const DIGEST_ID="d1d1d1d1-0000-4000-8000-000000000001";
const DEF_ASSIST={hours:2.5,digest:true,dtime:"08:00"};
const PLAY='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
const STOP='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/></svg>';
const SPARK='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7zM19 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" fill="currentColor"/></svg>';
const TRASH='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const BELL='<span class="bell" title="Reminder on" aria-label="Reminder on"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg></span>';
const PAL=["#3b82f6","#8b5cf6","#14b8a6","#f59e0b","#ec4899","#22c55e","#f97316","#06b6d4","#ef4444","#84cc16"];
const DEF_LABELS=["Study","Research","Work","Admin","Personal","Health","Creative"];
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const pad=n=>String(n).padStart(2,"0");
const dstr=d=>d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const parseD=s=>{const [y,m,d]=s.split("-").map(Number);return new Date(y,m-1,d)};
const daysLeft=s=>Math.round((parseD(s)-parseD(dstr(new Date())))/864e5);
const quad=t=>t.urgent&&t.important?1:t.important?2:t.urgent?3:4;
const plural=(n,w)=>n+" "+w+(n===1?"":"s");
const hash=s=>{let h=0;for(const c of s)h=(h*31+c.charCodeAt(0))|0;return h>>>0};
const newId=()=>crypto.randomUUID();
const unb64u=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),c=>c.charCodeAt(0))};
const isIOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
const standalone=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;

let sb=null,user=null,channel=null,loaded=false,pendingRender=false,openId=null,undoFn=null,toastT=0,dragId=null,lastFocus=null,setT=0;
let labels=DEF_LABELS.map((n,i)=>({n,c:PAL[i]})),remind={...DEF_REMIND},assist={...DEF_ASSIST},tasks=[];
let nState="",actx=null;const lastRem={};
const inDb=new Set(),timers={},busy={},again={},failed=new Set();
const U={term:"short",hz:"",lab:"",open:[]};
const labelsAll=()=>{const l=labels.slice();for(const t of tasks)if(t.label&&!l.some(x=>x.n===t.label))l.push({n:t.label,c:PAL[hash(t.label)%PAL.length]});return l};
const labColor=n=>{const l=labelsAll().find(x=>x.n===n);return l?l.c:"#9ca3af"};
const cleanLabels=list=>Array.isArray(list)?list.filter(x=>x&&typeof x.n==="string"&&x.n.trim()).map((x,i)=>({n:x.n.trim().slice(0,24),c:/^#[0-9a-f]{6}$/i.test(x.c||"")?x.c:PAL[i%PAL.length]})):[];
const posInt=v=>{const n=Math.round(+v);return n>0&&n<100000?n:null};
const cleanAssist=a=>{a=a&&typeof a==="object"?a:{};const h=+a.hours;return {hours:h>=0.5&&h<=16?Math.round(h*2)/2:DEF_ASSIST.hours,digest:a.digest!==false,dtime:/^\d{2}:\d{2}$/.test(a.dtime||"")?a.dtime:DEF_ASSIST.dtime}};
const cleanRemind=r=>{if(!r||typeof r!=="object")return null;const o=Array.isArray(r.offsets)?[...new Set(r.offsets.map(Number).filter(n=>OFFS.some(x=>x[0]===n)))].sort((a,b)=>b-a):[];return {offsets:o,time:/^\d{2}:\d{2}$/.test(r.time||"")?r.time:"08:00"}};

function norm(id,d){
  d=d||{};
  return {id,title:String(d.title||"").slice(0,300),term:d.term==="long"?"long":"short",horizon:["1d","3d","1w"].includes(d.horizon)?d.horizon:"1d",
    urgent:!!d.urgent,important:!!d.important,label:String(d.label||"").slice(0,24),due:/^\d{4}-\d{2}-\d{2}$/.test(d.due||"")?d.due:"",notes:String(d.notes||""),
    milestones:Array.isArray(d.milestones)?d.milestones.map(m=>({t:String(m&&m.t||""),d:!!(m&&m.d),tgt:posInt(m&&m.tgt),sp:Math.max(0,Math.floor(+(m&&m.sp)||0)),run:m&&typeof m.run==="number"&&m.run>0?m.run:null})):[],done:!!d.done,doneAt:typeof d.doneAt==="number"?d.doneAt:null,
    created:+d.created||0,est:posInt(d.est),remind:d.remind==="off"?"off":cleanRemind(d.remind)};
}
const byCreated=(a,b)=>a.created-b.created;
const effRemind=t=>t.remind==="off"?null:(t.remind||remind);
function remindersFor(t){
  const r=effRemind(t);
  if(!t||t.done||!t.due||!t.title.trim()||!r)return [];
  const [hh,mm]=r.time.split(":").map(Number),[y,m,d]=t.due.split("-").map(Number),now=Date.now();
  return r.offsets.map(off=>{const f=new Date(y,m-1,d-off,hh,mm,0,0);
    const when=off===0?"Due today":off===1?"Due tomorrow":off===7?"Due in a week":`Due in ${off} days`;
    return {at:f,row:{task_id:t.id,fire_at:f.toISOString(),title:t.title,body:`${when} (${parseD(t.due).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"})})`}}}).filter(x=>x.at.getTime()>now);
}
const fmtWhen=d=>d.toLocaleString(undefined,{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const fmtTime=s=>{const [h,m]=s.split(":").map(Number);return new Date(2000,0,1,h,m).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})};
const describe=r=>r&&r.offsets.length?OFFS.filter(o=>r.offsets.includes(o[0])).map(o=>o[1].toLowerCase()).join(", ")+" at "+fmtTime(r.time):"none";

const fmtDur=m=>{m=Math.max(0,Math.round(m));if(m<60)return m+"m";const h=Math.floor(m/60),r=m%60;return r?`${h}h ${r}m`:`${h}h`};
function parseDur(v){const s=String(v||"").trim().toLowerCase().replace(",",".");if(!s)return null;let m;
  if((m=s.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:(\d+)\s*(?:m|min|mins|minutes?)?)?$/)))return posInt(parseFloat(m[1])*60+(+m[2]||0));
  if((m=s.match(/^(\d+)\s*(?:m|min|mins|minutes?)$/)))return posInt(+m[1]);
  if((m=s.match(/^(\d+):(\d{2})$/)))return posInt(+m[1]*60+ +m[2]);
  if((m=s.match(/^(\d+(?:\.\d+)?)$/))){const n=parseFloat(m[1]);return posInt(n<=10?n*60:n)}
  return null}
const spentSec=m=>m.sp+(m.run?Math.max(0,(Date.now()-m.run)/1000):0);
const clock=x=>{x=Math.floor(x);const h=Math.floor(x/3600),m=Math.floor(x/60)%60,r=x%60;return (h?h+":"+pad(m):m)+":"+pad(r)};
function msTime(m){const x=spentSec(m),got=m.run?clock(x):fmtDur(Math.floor(x/60));return m.tgt?`${got} / ${fmtDur(m.tgt)}`:m.run||x>=60?got:"No time yet"}
const msOver=m=>!!m.tgt&&spentSec(m)/60>m.tgt;
const tmrBtn=(t,i)=>{const m=t.milestones[i];return `<button class="tmr${m.run?" on":""}" data-act="tmr" data-id="${esc(t.id)}" data-i="${i}" aria-pressed="${!!m.run}" aria-label="${m.run?"Stop":"Start"} timer for “${esc(m.t)}”" title="${m.run?"Stop timer":"Start timer"}">${m.run?STOP:PLAY}</button>`};
const fmtDay=s=>parseD(s).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"});
function dueWords(t){const d=daysLeft(t.due);return d<0?`${plural(-d,"day")} late`:d===0?"Due today":d===1?"Due tomorrow":d<7?"Due "+parseD(t.due).toLocaleDateString(undefined,{weekday:"short"}):"Due "+parseD(t.due).toLocaleDateString(undefined,{month:"short",day:"numeric"})}

function dueTxt(t){
  if(!t.due)return "";
  const d=daysLeft(t.due);
  const s=d<0?`${plural(-d,"day")} late`:d===0?"Due today":d===1?"Due tomorrow":d<7?"Due "+parseD(t.due).toLocaleDateString(undefined,{weekday:"short"}):"Due "+parseD(t.due).toLocaleDateString(undefined,{month:"short",day:"numeric"});
  return `<span class="due${d<0||d===0?" late":""}">${esc(s)}</span>`;
}
const labChip=n=>`<span class="lab" style="--c:${labColor(n)}">${esc(n)}</span>`;
function card(t){
  const id=esc(t.id);
  let body=`<button class="tt" data-act="open" data-id="${id}">${esc(t.title)}</button><div class="meta">${labChip(t.label)}${t.term==="short"?`<span class="hzb">${HZ.find(h=>h[0]===t.horizon)[1]}</span>`:""}${dueTxt(t)}${t.due&&!t.done&&effRemind(t)&&effRemind(t).offsets.length?BELL:""}</div>`;
  if(t.term==="long"){
    const n=t.milestones.length,d=t.milestones.filter(m=>m.d).length,next=t.milestones.find(m=>!m.d),open=U.open.includes(t.id);
    const sp=t.milestones.reduce((a,m)=>a+spentSec(m),0),tg=t.milestones.reduce((a,m)=>a+(m.tgt||0),0);
    body+=n?`<div class="prog" role="progressbar" aria-label="Milestones done" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${d}"><i style="width:${d/n*100}%"></i></div><p class="pm">${d} of ${n} milestones${next?` · Next: ${esc(next.t)}`:" · all done"}</p>${sp>=60||tg?`<p class="pm">${fmtDur(Math.floor(sp/60))} spent${tg?` of ${fmtDur(tg)} planned`:""}</p>`:""}`:`<p class="pm">No milestones yet</p>`;
    body+=`<button class="exp" data-act="exp" data-id="${id}" aria-expanded="${open}">${open?"Hide milestones":n?"Show milestones":"Add milestones"}</button>`;
    if(open)body+=`<ul class="ms">${t.milestones.map((m,i)=>`<li><label><input type="checkbox" data-act="ms" data-id="${id}" data-i="${i}"${m.d?" checked":""}><span><span class="${m.d?"d":""}">${esc(m.t)}</span><span class="mt${msOver(m)?" over":""}${m.run?" on":""}" data-tick="${id}:${i}">${msTime(m)}</span></span></label>${m.d?"":tmrBtn(t,i)}</li>`).join("")}</ul><input class="msadd" data-msadd="${id}" type="text" placeholder="+ Add a milestone, then press Enter" aria-label="Add a milestone" autocomplete="off">`;
  }
  return `<article class="card" draggable="true" data-drag="${id}"><button class="chk" data-act="done" data-id="${id}" aria-label="Mark “${esc(t.title)}” done"></button><div>${body}</div><button class="rm" data-act="rm" data-id="${id}" aria-label="Delete “${esc(t.title)}”" title="Delete task">${TRASH}</button></article>`;
}
const order=(a,b)=>(a.due||"9999").localeCompare(b.due||"9999")||HZ.findIndex(h=>h[0]===a.horizon)-HZ.findIndex(h=>h[0]===b.horizon);
function visible(){
  return tasks.filter(t=>!t.done&&t.term===U.term&&(!U.lab||t.label===U.lab)&&(U.term==="long"||!U.hz||t.horizon===U.hz));
}
function render(){
  const a=document.activeElement,key=a&&a.dataset&&a.dataset.act&&!a.closest("#ov")?[a.dataset.act,a.dataset.id||"",a.dataset.v||"",a.dataset.q||""]:null;
  const open=tasks.filter(t=>!t.done),sh=open.filter(t=>t.term==="short"),lo=open.filter(t=>t.term==="long");
  $("#n-short").textContent=sh.length;$("#n-long").textContent=lo.length;
  $("#tab-short").setAttribute("aria-selected",U.term==="short");$("#tab-long").setAttribute("aria-selected",U.term==="long");
  const today=sh.filter(t=>t.horizon==="1d").length,first=open.filter(t=>quad(t)===1).length;
  $("#sum").textContent=new Date().toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"})+` · ${first} in Do first · ${plural(today,"one-day task")}`;
  $("#hint").textContent=!loaded?"Loading your tasks…":tasks.some(t=>t.title.trim())?"":"No tasks yet. Tap + Add task, or + Add task inside a box to drop it straight into that priority.";
  const hzEl=$("#hz");hzEl.hidden=U.term!=="short";
  hzEl.innerHTML=`<span class="lbl">Finish within</span>`+[["","All"],...HZ].map(([v,l])=>`<button class="chip" data-act="hz" data-v="${v}" aria-pressed="${U.hz===v}">${l} <small>${v?sh.filter(t=>t.horizon===v).length:sh.length}</small></button>`).join("");
  const pool=U.term==="short"?sh:lo;
  $("#labs").innerHTML=`<span class="lbl">Label</span><button class="chip" data-act="lab" data-v="" aria-pressed="${!U.lab}">All</button>`+labelsAll().map(l=>`<button class="chip" data-act="lab" data-v="${esc(l.n)}" aria-pressed="${U.lab===l.n}" style="--c:${l.c}"><span class="dot"></span>${esc(l.n)} <small>${pool.filter(t=>t.label===l.n).length}</small></button>`).join("");
  const v=visible();
  $("#mx").innerHTML=[1,2,3,4].map(q=>{const l=v.filter(t=>quad(t)===q).sort(order);
    return `<section class="quad q${q}" data-q="${q}" aria-label="${QD[q][0]}"><header><h2>${QD[q][0]}</h2><span class="hint">${QD[q][1]}</span><span class="cnt">${l.length}</span></header><div class="list">${l.map(card).join("")||`<p class="none">Nothing here${U.hz||U.lab?" with this filter":""}. Drag a task here or add one.</p>`}</div><button class="qadd" data-act="add" data-q="${q}">+ Add task</button></section>`}).join("");
  const done=tasks.filter(t=>t.done&&t.term===U.term).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
  $("#donebox").hidden=!done.length;
  $("#donesum").textContent=`Completed (${done.length})`;
  $("#donelist").innerHTML=done.map(t=>`<li><button class="chk" data-act="undone" data-id="${esc(t.id)}" aria-label="Mark “${esc(t.title)}” not done"></button><button class="tt" data-act="open" data-id="${esc(t.id)}">${esc(t.title)}</button><button class="rm" data-act="rm" data-id="${esc(t.id)}" aria-label="Delete “${esc(t.title)}”" title="Delete task">${TRASH}</button></li>`).join("");
  if(key){const el=[...document.querySelectorAll(`[data-act="${key[0]}"]`)].find(x=>(x.dataset.id||"")===key[1]&&(x.dataset.v||"")===key[2]&&(x.dataset.q||"")===key[3]);if(el)el.focus()}
  renderToday();nUi();
}
const segBtns={
  term:t=>[["short","Short term"],["long","Long term"]].map(([v,l])=>`<button type="button" data-act="eset" data-k="term" data-v="${v}" aria-pressed="${t.term===v}">${l}</button>`).join(""),
  horizon:t=>HZ.map(([v,l])=>`<button type="button" data-act="eset" data-k="horizon" data-v="${v}" aria-pressed="${t.horizon===v}">${l}</button>`).join(""),
  est:t=>[["","Not sure"],["15","15m"],["30","30m"],["60","1h"],["120","2h"],["180","3h"]].map(([v,l])=>`<button type="button" data-act="eset" data-k="est" data-v="${v}" aria-pressed="${String(t.est||"")===v}">${l}</button>`).join(""),
  flags:t=>`<button type="button" data-act="eset" data-k="urgent" aria-pressed="${t.urgent}">Urgent</button><button type="button" data-act="eset" data-k="important" aria-pressed="${t.important}">Important</button>`,
  label:t=>labelsAll().map(l=>`<button type="button" class="lb" data-act="eset" data-k="label" data-v="${esc(l.n)}" aria-pressed="${t.label===l.n}" style="--c:${l.c}">${esc(l.n)}</button>`).join("")
};
function edSync(){remSync();
  const t=get(openId);if(!t)return;
  document.querySelectorAll("#ov .seg[data-g]").forEach(s=>s.innerHTML=segBtns[s.dataset.g](t));
  $("#e-hzw").hidden=t.term!=="short";$("#e-estw").hidden=t.term!=="short";$("#e-msw").hidden=t.term!=="long";
  const q=quad(t);$("#e-q").innerHTML=`Goes to <b style="background:var(--q${q});color:var(--q${q}t)">${QD[q][0]}</b>`;
}
function toast(m,fn){$("#toast-t").textContent=m;undoFn=fn||null;$("#toast-u").hidden=!fn;$("#toast").hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{$("#toast").hidden=true;undoFn=null},6000)}
function note(m){const n=$("#note");n.textContent=m||"";n.hidden=!m}
const get=id=>tasks.find(t=>t.id===id);
const dirty=id=>!!timers[id]||!!busy[id];

// ---- local cache (instant start, works offline) ----
const ckey=()=>"tp-cache-"+(user?user.id:"");
function saveCache(){if(!user)return;try{localStorage.setItem(ckey(),JSON.stringify({tasks:tasks.filter(t=>t.title.trim()&&inDb.has(t.id)),labels,remind,assist}))}catch(e){}}
function loadCache(){try{const d=JSON.parse(localStorage.getItem(ckey())||"null");if(!d)return;
  if(Array.isArray(d.tasks)){tasks=d.tasks.map(t=>norm(String(t.id),t)).filter(t=>t.title.trim()).sort(byCreated);for(const t of tasks)inDb.add(t.id)}
  const l=cleanLabels(d.labels);if(l.length)labels=l;remind=cleanRemind(d.remind)||{...DEF_REMIND};assist=cleanAssist(d.assist);}catch(e){}}

// ---- saving ----
function queueSave(id){clearTimeout(timers[id]);timers[id]=setTimeout(()=>{delete timers[id];flush(id)},450);syncDigestSoon()}
const remQ={};
function syncReminders(t){
  // One reminder update at a time per task, so overlapping edits never duplicate reminders.
  const run=async()=>{const cur=get(t.id)||t;
    const d=await sb.from("reminders").delete().eq("task_id",t.id).is("sent_at",null);if(d.error)throw d.error;
    if(!get(t.id))return;
    const rows=remindersFor(cur).map(x=>x.row);
    if(rows.length){const i=await sb.from("reminders").insert(rows);if(i.error)throw i.error}};
  const p=(remQ[t.id]||Promise.resolve()).catch(()=>{}).then(run);
  remQ[t.id]=p;return p;
}
async function flush(id){
  if(!sb||!user)return;
  if(busy[id]){again[id]=true;return}
  const t=get(id);
  if(t&&!t.title.trim())return;
  if(!t&&!inDb.has(id))return;
  busy[id]=true;
  try{
    if(t){const {id:_,...data}=t;const r=await sb.from("tasks").upsert({id,data,updated_at:new Date().toISOString()});if(r.error)throw r.error;inDb.add(id);await syncReminders(t)}
    else{const r=await sb.from("tasks").delete().eq("id",id);if(r.error)throw r.error;await sb.from("reminders").delete().eq("task_id",id).is("sent_at",null);inDb.delete(id)}
    failed.delete(id);if(!failed.size)note("");
  }catch(e){failed.add(id);note("Some changes aren't saved yet. They'll be saved when you're back online.")}
  busy[id]=false;saveCache();
  if(again[id]){again[id]=false;flush(id)}
}
function retryFailed(){for(const id of [...failed])flush(id)}
function saveSettings(){clearTimeout(setT);setT=setTimeout(async()=>{if(!sb||!user)return;const r=await sb.from("settings").upsert({user_id:user.id,data:{labels,remind,assist},updated_at:new Date().toISOString()});if(r.error)note("Settings couldn't be saved. Check your connection.");saveCache()},400)}
let resT=0;
function applySettings(d){if(!d)return;const l=cleanLabels(d.labels);if(l.length)labels=l;const r=cleanRemind(d.remind);if(r)remind=r;if(d.assist)assist=cleanAssist(d.assist)}
function patch(id,ch){const t=get(id);if(!t)return;Object.assign(t,ch);queueSave(id);render();if(openId===id)edSync()}
function touch(id){queueSave(id);render()}
function saveLabels(){saveSettings()}

// ---- editor ----
function remSync(){
  const t=get(openId);if(!t)return;
  const on=t.remind!=="off",r=effRemind(t)||remind;
  $("#e-remmode").innerHTML=[["on","On"],["off","Off"]].map(([v,l])=>`<button type="button" data-act="rmode" data-v="${v}" aria-pressed="${(v==="on")===on}">${l}</button>`).join("");
  $("#e-remc").hidden=!on;
  if(on){
    $("#e-remoffs").innerHTML=OFFS.map(([n,l])=>`<button type="button" data-act="roff" data-v="${n}" aria-pressed="${r.offsets.includes(n)}">${l}</button>`).join("");
    if(document.activeElement!==$("#e-remtime"))$("#e-remtime").value=r.time;
  }
  const next=remindersFor(t).sort((a,b)=>a.at-b.at)[0];
  $("#e-remnext").textContent=!on?"No reminders for this task.":!t.due?"Add a due date to get reminders.":t.done?"Task is done, so no reminders.":
    !r.offsets.length?"Pick when you'd like to be reminded.":next?`Next reminder: ${fmtWhen(next.at)}.`:"Those reminder times have already passed.";
  nUi();
}
function edMs(){const t=get(openId);if(!t)return;const id=esc(t.id);$("#e-ms").innerHTML=t.milestones.map((m,i)=>`<li><input type="checkbox" data-emc="${i}" aria-label="Milestone ${i+1} done"${m.d?" checked":""}><input type="text" data-emt="${i}" value="${esc(m.t)}" aria-label="Milestone ${i+1}" autocomplete="off"><button class="x" data-act="emdel" data-i="${i}" aria-label="Delete milestone ${i+1}">×</button><div class="emx"><label>Target <input type="text" class="tg" data-emtg="${i}" value="${m.tgt?fmtDur(m.tgt):""}" placeholder="e.g. 2h" autocomplete="off" aria-label="Target time for milestone ${i+1}"></label><span class="mt${msOver(m)?" over":""}${m.run?" on":""}" data-tick="${id}:${i}">${msTime(m)}</span>${m.d?"":tmrBtn(t,i)}</div></li>`).join("")}
function openEd(id,fresh){
  const t=get(id);if(!t)return;openId=id;lastFocus=document.activeElement;
  $("#e-h").textContent=fresh?"New task":"Edit task";
  $("#e-title").value=t.title;$("#e-due").value=t.due;$("#e-notes").value=t.notes;$("#e-newlab").value="";$("#e-msnew").value="";
  edSync();edMs();$("#ov").hidden=false;document.body.style.overflow="hidden";
  (fresh?$("#e-title"):$("#ov .x")).focus();
}
function hideEd(){openId=null;$("#ov").hidden=true;document.body.style.overflow=""}
function closeEd(){
  if(!openId)return;const id=openId,t=get(id);
  if(t&&!t.title.trim()){if(inDb.has(id)){delTask(id);return}tasks=tasks.filter(x=>x!==t)}
  hideEd();render();
  if(lastFocus&&document.contains(lastFocus))lastFocus.focus();
}
function addTask(q){
  const t=norm(newId(),{term:U.term,horizon:U.hz||"1d",urgent:q?q===1||q===3:false,important:q?q===1||q===2:true,label:U.lab||(labels[0]&&labels[0].n)||"",created:Date.now(),remind:{offsets:remind.offsets.slice(),time:remind.time}});
  tasks.push(t);openEd(t.id,true);
}
function addMs(id,text){const t=get(id);const v=text.trim();if(!t||!v)return false;t.milestones.push({t:v,d:false,tgt:null,sp:0,run:null});queueSave(id);return true}
function delTask(id){
  const t=get(id);if(!t)return;
  tasks=tasks.filter(x=>x!==t);U.open=U.open.filter(x=>x!==id);
  if(openId===id)hideEd();
  queueSave(id);render();
  if(t.title.trim())toast(`Deleted: ${t.title}`,()=>{if(!get(id)){tasks.push(t);tasks.sort(byCreated);queueSave(id);render()}});
}
function clearDone(){
  const gone=tasks.filter(t=>t.done&&t.term===U.term);if(!gone.length)return;
  tasks=tasks.filter(t=>!gone.includes(t));for(const t of gone)queueSave(t.id);render();
  toast(`Cleared ${plural(gone.length,"completed task")}`,()=>{for(const t of gone)if(!get(t.id)){tasks.push(t);queueSave(t.id)}tasks.sort(byCreated);render()});
}

// ---- notifications ----
const hasUpcoming=()=>tasks.some(t=>remindersFor(t).length);
async function refreshPush(){
  const can="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
  if(isIOS&&!standalone)nState="ios";
  else if(!can)nState="unsupported";
  else if(Notification.permission==="denied")nState="denied";
  else{let sub=null;try{const reg=await navigator.serviceWorker.ready;sub=await reg.pushManager.getSubscription()}catch(e){}
    nState=sub&&Notification.permission==="granted"?"on":"off"}
  nUi();
}
const N_TXT={
  off:"Notifications are off on this device, so you won't hear your reminders here.",
  ios:"To get reminders on iPhone, open this page in Safari, tap Share, then Add to Home Screen. Open Tasks from your home screen and turn on notifications there.",
  denied:"Notifications are blocked for this app on this device. Allow them in your device or browser settings to get reminders.",
  unsupported:"This browser can't show notifications. Use the installed app on your phone or laptop to get reminders."};
function nUi(){
  const show=!!nState&&nState!=="on";
  let later=0;try{later=+localStorage.getItem("tp-nlater")||0}catch(e){}
  const bar=$("#nbar");
  bar.hidden=!(user&&loaded&&show&&hasUpcoming()&&Date.now()-later>3*864e5);
  if(!bar.hidden){$("#nb-t").textContent=nState==="off"?"Turn on notifications so your reminders reach this device.":N_TXT[nState];$("#nb-on").hidden=nState!=="off"}
  const t=openId&&get(openId),w=$("#e-nw");
  w.hidden=!(t&&show&&t.remind!=="off"&&t.due&&!t.done);
  if(!w.hidden){$("#e-nwt").textContent=N_TXT[nState];$("#e-non").hidden=nState!=="off"}
}
async function enablePush(){
  try{
    const perm=await Notification.requestPermission();
    if(perm!=="granted"){await refreshPush();return}
    const reg=await navigator.serviceWorker.ready;
    const k=await (await fetch(FN)).json();
    if(!k.publicKey)throw new Error("the reminder service isn't set up yet");
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:unb64u(k.publicKey)});
    const j=sub.toJSON();
    const r=await sb.from("push_subs").upsert({endpoint:j.endpoint,subscription:j},{onConflict:"endpoint"});
    if(r.error)throw r.error;
    await refreshPush();
    sendTest();
  }catch(e){note("Couldn't turn on notifications: "+(e&&e.message||e));refreshPush()}
}
async function sendTest(){
  try{
    const r=await sb.from("reminders").insert({task_id:newId(),fire_at:new Date().toISOString(),title:"Notifications are on",body:"Your reminders will arrive like this."});
    if(r.error)throw r.error;
    await fetch(FN,{method:"POST"});
    toast("Notifications are on. A test is on its way.");
  }catch(e){toast("Notifications are on for this device")}
}
// A soft, short bell for reminders that arrive while the app is open.
function unlockAudio(){try{if(!actx){const C=window.AudioContext||window.webkitAudioContext;if(!C)return;actx=new C()}if(actx.state==="suspended")actx.resume()}catch(e){}}
function ting(){
  try{unlockAudio();if(!actx)return;const t0=actx.currentTime+0.03;
    for(const [f,g,d] of [[1318.5,0.12,1.3],[2637,0.035,0.8],[3955.5,0.012,0.45]]){
      const o=actx.createOscillator(),v=actx.createGain();o.type="sine";o.frequency.value=f;
      v.gain.setValueAtTime(0.0001,t0);v.gain.exponentialRampToValueAtTime(g,t0+0.006);v.gain.exponentialRampToValueAtTime(0.0001,t0+d);
      o.connect(v);v.connect(actx.destination);o.start(t0);o.stop(t0+d+0.05)}
  }catch(e){}
}
addEventListener("pointerdown",unlockAudio,{passive:true});
addEventListener("keydown",unlockAudio);
if("serviceWorker" in navigator)navigator.serviceWorker.addEventListener("message",e=>{
  const d=e.data||{};if(d.type!=="reminder"||document.visibilityState!=="visible")return;
  ting();toast(d.body?`${d.title}: ${d.body}`:d.title||"Reminder");
});

// ---- milestone timers ----
function stopTimers(except){
  for(const t of tasks){let ch=false;
    t.milestones.forEach((m,i)=>{if(m.run&&t.id+":"+i!==except){m.sp=Math.floor(spentSec(m));m.run=null;ch=true}});
    if(ch)queueSave(t.id)}
}
function toggleTimer(id,i){
  const t=get(id),m=t&&t.milestones[i];if(!m)return;
  if(m.run){m.sp=Math.floor(spentSec(m));m.run=null;queueSave(id);toast(`Timer stopped: ${fmtDur(Math.floor(m.sp/60))} on “${m.t}” so far`)}
  else{stopTimers(id+":"+i);m.run=Date.now();queueSave(id)}
  render();if(openId)edMs();
  const nb=document.querySelector(`${openId?"#ov ":""}[data-act="tmr"][data-id="${CSS.escape(id)}"][data-i="${i}"]`);if(nb)nb.focus();
}
function msDone(id,i,v){
  const t=get(id),m=t&&t.milestones[i];if(!m)return;
  if(v&&m.run){m.sp=Math.floor(spentSec(m));m.run=null}
  m.d=v;touch(id);if(openId===id)edMs();
}
setInterval(()=>{document.querySelectorAll("[data-tick]").forEach(el=>{const k=el.dataset.tick,c=k.lastIndexOf(":"),t=get(k.slice(0,c)),m=t&&t.milestones[+k.slice(c+1)];if(m&&m.run)el.textContent=msTime(m)})},1000);

// ---- daily planner ----
const QW={1:50,2:35,3:25,4:5};
const dayGap=(from,to)=>Math.round((parseD(to)-parseD(from))/864e5);
function planItems(day){
  const out=[];
  for(const t of tasks){
    if(t.done||!t.title.trim())continue;
    const dl=t.due?dayGap(day,t.due):null,q=quad(t),why=[];
    let s=QW[q];
    if(dl!==null){s+=dl<0?100:dl===0?80:dl===1?50:dl<=3?30:dl<=7?15:3;
      why.push(dl<0?`${plural(-dl,"day")} late`:dl===0?"Due today":dl===1?"Due tomorrow":"Due "+fmtDay(t.due))}
    if(q<=2)why.push(QD[q][0]);
    const must=dl!==null&&dl<=0;
    if(t.term==="long"){
      const i=t.milestones.findIndex(m=>!m.d);
      if(i>=0){const m=t.milestones[i],left=m.tgt?m.tgt-Math.floor(spentSec(m)/60):45;
        out.push({t,i,m,name:m.t,sub:t.title,est:Math.min(90,Math.max(15,left)),s:s+10+(m.sp>0?5:0)+(m.run?300:0),must,why});continue}
      out.push({t,i:-1,name:t.title,est:t.est||60,s:s+5,must,why});continue;
    }
    s+=t.horizon==="1d"?20:t.horizon==="3d"?8:0;
    out.push({t,i:-1,name:t.title,est:t.est||(t.horizon==="1d"?30:60),s,must,why});
  }
  return out.sort((a,b)=>b.s-a.s||a.t.created-b.t.created);
}
function planFor(day,budget){
  const all=planItems(day),items=[];let used=0;
  for(let x of all){if(items.length>=6)break;
    // long-term work can be done in chunks, so it gets whatever time is left (at least 25 minutes)
    if(!x.must&&items.length&&used+x.est>budget&&x.t.term==="long"&&budget-used>=25)x={...x,est:Math.floor((budget-used)/5)*5,part:true};
    if(x.must||!items.length||used+x.est<=budget){items.push(x);used+=x.est}}
  return {items,used,rest:all.length-items.length};
}
const whyTxt=x=>[...(x.i>=0?["Step of "+x.sub]:[]),...x.why,(x.part?"Work ":"≈")+fmtDur(x.est)].map(esc).join(" · ");
function renderToday(){
  const el=$("#today");if(!el)return;
  const today=dstr(new Date()),p=planFor(today,assist.hours*60);
  const doneToday=tasks.filter(t=>t.done&&t.doneAt&&dstr(new Date(t.doneAt))===today).length;
  $("#td-sub").textContent=p.items.length?`${fmtDur(p.used)} planned of your ${fmtDur(assist.hours*60)}`+(doneToday?` · ${doneToday} done today`:""):doneToday?`${plural(doneToday,"task")} done today. Nice work.`:loaded?"Nothing planned yet.":"Loading…";
  let run=null;for(const t of tasks)t.milestones.forEach((m,i)=>{if(m.run&&!run)run={t,m,i}});
  if(run&&p.items.some(x=>x.t===run.t&&x.i===run.i))run=null;
  $("#td-run").innerHTML=run?`<div class="run"><span class="rdot" aria-hidden="true"></span><div class="rtx"><b>${esc(run.m.t)}</b><small>${esc(run.t.title)}</small></div><span class="mt on" data-tick="${esc(run.t.id)}:${run.i}">${msTime(run.m)}</span>${tmrBtn(run.t,run.i)}</div>`:"";
  $("#td-list").innerHTML=p.items.map(x=>{const id=esc(x.t.id);
    return `<li class="td${x.must?" must":""}"><button class="chk" data-act="${x.i>=0?"tdms":"done"}" data-id="${id}" data-i="${x.i}" aria-label="Mark “${esc(x.name)}” done"></button><div class="tdx"><button class="tt" data-act="open" data-id="${id}">${esc(x.name)}</button><p class="why">${whyTxt(x)}</p>${x.i>=0&&x.m.run?`<span class="mt on" data-tick="${id}:${x.i}">${msTime(x.m)}</span>`:""}</div>${x.i>=0?tmrBtn(x.t,x.i):""}</li>`}).join("")
    ||(loaded?`<li class="tdnone">${tasks.some(t=>!t.done&&t.title.trim())?"Nothing fits today. Ask the assistant to replan.":"Add a task, or tell the assistant what you need to do."}</li>`:"");
}

// ---- reading a task typed in plain English ----
const NUMW={a:1,an:1,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10};
const MONS="jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WDAYS=["sun","mon","tue","wed","thu","fri","sat"];
const LABEL_KEYS=[
  ["Study",/\b(learn|stud(?:y|ying)|french|spanish|chinese|language|exam|quiz|midterm|final|homework|assignment|lecture|class|course|chapter|notes|textbook|revise|lab report|essay|flashcards?|vocab|grammar|lesson|tutorial)\b/g],
  ["Research",/\b(research|paper|literature|experiment|dataset|data|analy[sz]e|analysis|hypothesis|thesis|manuscript|publication|journal|simulation|fmri)\b/g],
  ["Work",/\b(work|shift|meeting|client|boss|manager|office|job|colleague|coworker|interview)\b/g],
  ["Admin",/\b(email|e-mail|call|form|forms|apply|application|submit|fafsa|bank|bill|bills|pay|payment|tax|taxes|cancel|subscription|renew|appointment|register|registration|documents?|cv|resume|letter|recommendation|upload|insurance|passport|visa|loan)\b/g],
  ["Health",/\b(gym|workout|exercise|run|running|doctor|dentist|clinic|sleep|meditat(?:e|ion)|yoga|walk|health|medicine|vitamins?|stretch)\b/g],
  ["Creative",/\b(draw|drawing|design|paint|painting|video|youtube|tiktok|instagram|post|blog|music|photos?|edit|editing|manga|art|vision board|sketch|coloring book)\b/g],
  ["Personal",/\b(grocer(?:y|ies)|clean|cleaning|laundry|cook|cooking|buy|shop|shopping|family|friend|birthday|gift|room|wardrobe|haircut|travel|trip|declutter|phone|computer|usb)\b/g]];
function guessLabel(text){
  const low=text.toLowerCase();let best=null,n=0;
  for(const [name,re] of LABEL_KEYS){const c=(low.match(re)||[]).length;if(c>n){n=c;best=name}}
  const all=labelsAll(),find=x=>all.find(l=>l.n.toLowerCase()===x.toLowerCase());
  return (best&&find(best)||find("Personal")||all[0]||{n:""}).n;
}
function parseTask(text,now){
  now=now||new Date();
  let s=" "+String(text).replace(/\s+/g," ").trim()+" ",m;
  const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const addD=n=>{const d=new Date(today);d.setDate(d.getDate()+n);return d};
  const cut=re=>{const r=new RegExp(re.source,re.flags.replace("g",""));const x=r.exec(s);if(!x)return null;s=s.slice(0,x.index)+" "+s.slice(x.index+x[0].length);return x};
  let due=null,time=null,est=null,termHint=null,label=null,urgent=false,important=true;
  cut(/^\s*(?:please\s+)?(?:remind me to|remember to|i need to|i have to|i've got to|i must|i should|need to|have to|gotta|todo:?|to-do:?|task:?|add(?: a)?(?: new)? task(?: to)?:?)\s+/i);
  if(cut(/\s(?:as\s+)?(?:a\s+)?long[- ]term(?:\s+task)?(?=\W)/i))termHint="long";
  else if(cut(/\s(?:as\s+)?(?:a\s+)?short[- ]term(?:\s+task)?(?=\W)/i))termHint="short";
  if((m=cut(/\s#([\p{L}\d][\p{L}\d-]*)/u))){const all=labelsAll(),f=all.find(l=>l.n.toLowerCase()===m[1].toLowerCase());label=f?f.n:m[1].charAt(0).toUpperCase()+m[1].slice(1)}
  if(cut(/\s(?:it'?s\s+)?(?:super\s+|very\s+)?(?:urgent(?:ly)?|asap|right away|immediately)(?=\W)|\s!{2,}/i))urgent=true;
  if(cut(/\s(?:low priority|not important|maybe|someday|optional|if (?:i have )?time|eventually)(?=\W)/i))important=false;
  else cut(/\s(?:very |really |super )?(?:important|high priority|crucial|essential|top priority)(?=\W)/i);
  // time of day
  if((m=cut(/\s(?:at|@|by|around)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\W)/i))||(m=cut(/\s(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\W)/i))||(m=cut(/\s(?:at|@)\s*(\d{1,2})(?::(\d{2}))?(?=[\s,.!?]|$)/i))){
    let h=+m[1];const mi=+(m[2]||0),ap=(m[3]||"").toLowerCase();
    if(ap.startsWith("p")&&h<12)h+=12;else if(ap.startsWith("a")&&h===12)h=0;else if(!ap&&h>=1&&h<=7)h+=12;
    if(h<24&&mi<60)time=pad(h)+":"+pad(mi)}
  else if(cut(/\s(?:at\s+)?noon(?=\W)/i))time="12:00";
  // how long it takes
  if((m=cut(/\s(?:for|takes?|about|around|approx\.?|~)?\s*(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)(?:\s*(?:and\s*)?(\d+)\s*(?:m|min|mins|minutes?))?(?=\W)/i)))est=posInt(parseFloat(m[1])*60+(+m[2]||0));
  else if((m=cut(/\s(?:for|takes?|about|around|~)?\s*(\d+)\s*(?:m|min|mins|minutes?)(?=\W)/i)))est=posInt(+m[1]);
  // the date
  const P="(?:by |on |due |before |until |for )?";
  const ok=d=>d&&!isNaN(d)?d:null;
  const md=(mo,day,yr)=>{const y=yr?(+yr<100?2000+ +yr:+yr):today.getFullYear();let d=new Date(y,mo,day);if(d.getMonth()!==mo)return null;if(!yr&&d<today)d=new Date(y+1,mo,day);return d};
  const monIdx=w=>["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(w.slice(0,3).toLowerCase());
  const nextMon=addD(((8-today.getDay())%7)||7);
  if(cut(new RegExp("\\s"+P+"(?:the )?day after tomorrow(?=\\W)","i")))due=addD(2);
  else if(cut(new RegExp("\\s"+P+"(?:tomorrow|tomorow|tmrw?|tmr)(?=\\W)","i")))due=addD(1);
  else if(cut(new RegExp("\\s"+P+"tonight(?=\\W)","i"))){due=today;if(!time)time="20:00"}
  else if(cut(new RegExp("\\s"+P+"(?:today|this (?:morning|afternoon|evening))(?=\\W)","i")))due=today;
  else if((m=cut(new RegExp("\\s"+P+"(this |next |coming )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?=\\W)","i")))||(m=cut(/\s(?:by |on |due |before |until )(this |next |coming )?(mon|tues?|wed|thu|thur|thurs|fri|sat|sun)\.?(?=\W)/i))||(m=cut(/\s(next |this )(mon|tues?|wed|thu|thur|thurs|fri|sat|sun)\.?(?=\W)/i))){
    const idx=WDAYS.indexOf(m[2].slice(0,3).toLowerCase());
    if((m[1]||"").trim().toLowerCase()==="next"){const d=new Date(nextMon);d.setDate(d.getDate()+(idx+6)%7);due=d}
    else due=addD((idx-today.getDay()+7)%7)}
  else if((m=cut(/\s(?:by |before |until )?(?:the )?(?:end of (?:the |this )?week|this week)(?=\W)/i)))due=addD((7-today.getDay())%7);
  else if(cut(/\s(?:by |on |until )?(?:this )?weekend(?=\W)/i))due=addD((7-today.getDay())%7);
  else if(cut(/\s(?:by |before |until )?next weekend(?=\W)/i)){const d=new Date(nextMon);d.setDate(d.getDate()+5);due=d}
  else if(cut(/\s(?:by |before |until |due )?next week(?=\W)/i)){const d=new Date(nextMon);d.setDate(d.getDate()+4);due=d}
  else if(cut(/\s(?:by |before |until )?(?:the )?end of (?:the |this )?month(?=\W)/i))due=new Date(today.getFullYear(),today.getMonth()+1,0);
  else if(cut(/\s(?:by |before |until )?next month(?=\W)/i))due=new Date(today.getFullYear(),today.getMonth()+1,today.getDate());
  else if((m=cut(/\s(?:by |before |until |due )?in (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (days?|weeks?|months?)(?=\W)/i))){
    const n=NUMW[m[1].toLowerCase()]||+m[1],u=m[2].toLowerCase();
    due=u.startsWith("d")?addD(n):u.startsWith("w")?addD(7*n):new Date(today.getFullYear(),today.getMonth()+n,today.getDate())}
  else if((m=cut(new RegExp("\\s"+P+"("+MONS+")\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\W)","i"))))due=md(monIdx(m[1]),+m[2],m[3]);
  else if((m=cut(new RegExp("\\s"+P+"(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?("+MONS+")\\.?(?:,?\\s+(\\d{4}))?(?=\\W)","i"))))due=md(monIdx(m[2]),+m[1],m[3]);
  else if((m=cut(/\s(?:by |on |due |before |until )?(\d{4})-(\d{1,2})-(\d{1,2})(?=\W)/i)))due=md(+m[2]-1,+m[3],m[1]);
  else if((m=cut(/\s(?:by |on |due |before |until )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\W)/i)))due=md(+m[1]-1,+m[2],m[3]);
  else if((m=cut(/\s(?:by |on |due |before |until )?the (\d{1,2})(?:st|nd|rd|th)(?=\W)/i))){let d=new Date(today.getFullYear(),today.getMonth(),+m[1]);if(d<today)d=new Date(today.getFullYear(),today.getMonth()+1,+m[1]);due=d.getDate()===+m[1]?d:null}
  due=ok(due);
  if(time&&!due){const [h,mi]=time.split(":").map(Number);due=now.getHours()*60+now.getMinutes()<h*60+mi?today:addD(1)}
  let title=s.replace(/\s+/g," ").trim();
  for(let k=0;k<3;k++)title=title.replace(/^[\s,;:\-–—]+|[\s,;:\-–—.!]+$/g,"").replace(/\s+(?:by|on|at|due|before|until|for|this|next|the|and|in|to)$/i,"").replace(/^(?:to|and)\s+/i,"").trim();
  if(!title)title=String(text).trim();
  title=title.charAt(0).toUpperCase()+title.slice(1);
  const dl=due?Math.round((due-today)/864e5):null;
  // Short/Long term is about how long the work takes, not when it's due.
  const term=termHint||(est&&est>7*24*60?"long":/\b(learn|master|build|project|semester|research|thesis|long[- ]term)\b/i.test(text)&&!est?"long":"short");
  if(dl!==null&&dl<=1)urgent=true;
  const horizon=!est||est<=240?"1d":est<=720?"3d":"1w";
  const rem=time?{offsets:dl!==null&&dl>=1?[1,0]:[0],time}:{offsets:remind.offsets.slice(),time:remind.time};
  return {title:title.slice(0,300),term,horizon,urgent,important,label:label||guessLabel(text),due:due?dstr(due):"",est:term==="short"?est:null,remind:rem,notes:"",milestones:[]};
}

// ---- assistant ----
let alog=[],aOpen=false;const drafts={},sugg={};
const greet=()=>{const h=new Date().getHours();return h<5?"Hi":h<12?"Good morning":h<18?"Good afternoon":"Good evening"};
function aSay(x,who){alog.push(typeof x==="string"?{who:who||"ai",html:x}:{who:who||"ai",f:x});aRender(true)}
function aRender(scroll){const L=$("#alog");if(!L)return;const keep=L.scrollTop;
  L.innerHTML=alog.map(m=>`<div class="msg ${m.who}">${m.f?m.f():m.html}</div>`).join("");
  L.scrollTop=scroll?L.scrollHeight:keep}
const aList=items=>`<ul class="alist">${items.join("")}</ul>`;
const aRow=(t,title,small)=>`<li><button class="tt" data-act="aot" data-id="${esc(t.id)}">${esc(title)}</button><small>${small}</small></li>`;
function planMsg(){
  const p=planFor(dstr(new Date()),assist.hours*60);
  const hrs=`<p class="amute">Different amount of time today?</p><div class="achips">${[1,2,2.5,3,4,5].map(h=>`<button class="chip" data-act="ahrs" data-v="${h}" aria-pressed="${assist.hours===h}">${fmtDur(h*60)}</button>`).join("")}</div>`;
  if(!p.items.length)return `<p>${tasks.some(t=>!t.done&&t.title.trim())?"Nothing needs your time today.":"You don't have any tasks yet. Tell me one, like <i>update CV by Friday</i>."}</p>`;
  return `<p>Here's today, about <b>${fmtDur(p.used)}</b> of your ${fmtDur(assist.hours*60)}. Start at the top:</p><ol class="alist">${p.items.map(x=>`<li><button class="tt" data-act="aot" data-id="${esc(x.t.id)}">${esc(x.name)}</button><small>${whyTxt(x)}</small></li>`).join("")}</ol>${p.rest?`<p class="amute">${plural(p.rest,"other task")} can wait.</p>`:""}${hrs}`;
}
function helpHtml(){return `<p>I can help you with:</p><ul class="atips"><li><b>Today's plan</b>: what to work on first, sized to your time.</li><li><b>Adding tasks</b>: type it like you'd say it, e.g. <i>email Prof. Lee about the reference by Friday 3pm</i>. I'll pick the term, priority, label, due date and reminder.</li><li><b>Tidying up</b>: late tasks, crowded boxes, goals without milestones.</li><li><b>What's coming</b>: overdue or due this week.</li><li><b>Time</b>: how long you've spent on long-term goals.</li><li><b>Morning summary</b>: today's plan as a notification each morning.</li></ul>`}
function listMsg(kind){
  const open=tasks.filter(t=>!t.done&&t.title.trim()&&t.due);
  const l=(kind==="late"?open.filter(t=>daysLeft(t.due)<0):open.filter(t=>{const d=daysLeft(t.due);return d>=0&&d<=7})).sort((a,b)=>a.due.localeCompare(b.due));
  if(!l.length)return `<p>${kind==="late"?"Nothing is overdue. Nice.":"Nothing is due in the next 7 days."}</p>`;
  return `<p>${kind==="late"?`${plural(l.length,"task")} overdue:`:`Due in the next 7 days (${l.length}):`}</p>`+aList(l.map(t=>aRow(t,t.title,`${dueWords(t)} · ${QD[quad(t)][0]}`)))+(kind==="late"?`<div class="abtns"><button class="ghost" data-act="alate">Move all to today</button></div>`:"");
}
function timeMsg(){
  const rows=tasks.filter(t=>t.title.trim()).map(t=>({t,s:t.milestones.reduce((a,m)=>a+spentSec(m),0),g:t.milestones.reduce((a,m)=>a+(m.tgt||0),0)})).filter(r=>r.s>=60||r.g);
  if(!rows.length)return `<p>No time tracked yet. Open a long-term task, give a milestone a target time, and press ▶ when you start working on it.</p>`;
  return `<p>Time on your long-term goals:</p>`+aList(rows.map(r=>aRow(r.t,r.t.title,`${fmtDur(Math.floor(r.s/60))} spent${r.g?` of ${fmtDur(r.g)} planned`:""}${r.t.done?" · done":""}`)));
}
function digestMsg(){return `<p>${assist.digest?`Your morning summary is on: each day at <b>${fmtTime(assist.dtime)}</b>, today's plan comes as a notification on devices where notifications are on.`:"Your morning summary is off."}</p><div class="achips">${["06:30","07:00","07:30","08:00","09:00"].map(v=>`<button class="chip" data-act="adig" data-v="${v}" aria-pressed="${assist.digest&&assist.dtime===v}">${fmtTime(v)}</button>`).join("")}<button class="chip" data-act="adig" data-v="off" aria-pressed="${!assist.digest}">Off</button></div>`}
function makeSugg(){
  const S=[],today=dstr(new Date()),open=tasks.filter(t=>!t.done&&t.title.trim());
  for(const t of open){const dl=t.due?daysLeft(t.due):null,q=`“${esc(t.title)}”`;
    if(dl!==null&&dl<0)S.push({k:"late:"+t.id,p:100,txt:`${q} is ${plural(-dl,"day")} late.`,act:"Move to today",fn:()=>patch(t.id,{due:today,urgent:true})});
    else if(dl!==null&&dl<=1&&!t.urgent)S.push({k:"urg:"+t.id,p:80,txt:`${q} is due ${dl===0?"today":"tomorrow"} but isn't marked urgent.`,act:"Move to Do first",fn:()=>patch(t.id,{urgent:true})});
    if(t.term==="long"&&!t.milestones.length)S.push({k:"ms:"+t.id,p:50,txt:`Break ${q} into small milestones, so it can show up in your daily plan.`,act:"Add milestones",open:t.id});
    else if(t.term==="long"&&t.milestones.some(m=>!m.d&&!m.tgt))S.push({k:"tg:"+t.id,p:30,txt:`Some milestones of ${q} have no target time. Adding one helps me size your day.`,act:"Add target times",open:t.id});
    if(t.term==="long"&&!t.due)S.push({k:"dd:"+t.id,p:25,txt:`${q} has no target date yet.`,act:"Set a date",open:t.id});
    if(!t.due&&t.created>1.5e12&&Date.now()-t.created>21*864e5)S.push({k:"old:"+t.id,p:20,txt:`${q} has been waiting ${Math.floor((Date.now()-t.created)/864e5)} days with no date. Still needed?`,act:"Open",open:t.id});
  }
  const q1=open.filter(t=>quad(t)===1);
  if(q1.length>5)for(const t of q1.filter(t=>!t.due))S.push({k:"q1:"+t.id,p:60,txt:`Do first is crowded (${q1.length}). “${esc(t.title)}” has no deadline, so it can move to Schedule.`,act:"Move to Schedule",fn:()=>patch(t.id,{urgent:false})});
  return S.sort((a,b)=>b.p-a.p).slice(0,6);
}
function tidyMsg(keys){return ()=>{
  if(!keys.length)return `<p>Your list looks well organized. Nothing to fix right now.</p>`;
  return `<p>A few things I'd tidy up:</p><ul class="asugg">${keys.map(k=>{const x=sugg[k];return `<li><p>${x.txt}</p>${x.state?`<span class="amute">${x.state}</span>`:`<button class="ghost" data-act="aapp" data-v="${esc(k)}">${x.act}</button>`}</li>`}).join("")}</ul>`}}
function draftMsg(id){return ()=>{const x=drafts[id];if(!x)return "";const d=x.d;
  const bits=[d.term==="long"?"Long term":"Short term · "+HZ.find(h=>h[0]===d.horizon)[1],QD[quad(d)][0],d.label,d.due?"Due "+fmtDay(d.due):"No due date",d.due&&d.remind&&d.remind.offsets.length?"Reminder "+describe(d.remind):null,d.est?"≈"+fmtDur(d.est):null].filter(Boolean);
  return `<div class="adraft"><p class="amute">${x.state==="added"?"Added to your list":x.state==="no"?"Not added":"New task. Add it?"}</p><b>${esc(d.title)}</b><p class="ameta">${bits.map(esc).join(" · ")}</p>${x.state==="added"?`<div class="abtns"><button class="ghost" data-act="aot" data-id="${esc(x.tid)}">Open</button></div>`:x.state==="no"?"":`<div class="abtns"><button class="pill" data-act="aadd" data-v="${id}">Add task</button><button class="ghost" data-act="aedit" data-v="${id}">Edit first</button><button class="link" data-act="ano" data-v="${id}">Cancel</button></div>`}</div>`}}
function findTask(q){
  const words=q.toLowerCase().match(/[\p{L}\d]{3,}/gu)||[];let best=null,n=0;
  for(const t of tasks){if(!t.title.trim())continue;const tt=t.title.toLowerCase();const c=words.filter(w=>tt.includes(w)).length;if(c>n){n=c;best=t}}
  return best;
}
function setHours(h){assist={...assist,hours:Math.min(16,Math.max(0.5,Math.round(h*2)/2))};saveSettings();syncDigestSoon();render();aRender()}
function aAsk(raw){
  const text=String(raw||"").trim();if(!text)return;
  aSay(`<p>${esc(text)}</p>`,"me");
  const q=text.toLowerCase().replace(/[’']/g,"'"),isQ=/\?$/.test(q)||/^(what|how|why|when|which|who|where|can|could|should|is|are|do|does|did|will|show|list|any|tell|give)\b/.test(q);
  let m;
  if(/^(help|hi|hello|hey)\b|^\?$/.test(q)||/what can you do|how do(?:es)? (?:this|you) work/.test(q))return aSay(helpHtml());
  if((m=q.match(/\b(?:i have|i've got|i got|i only have|only have|i can do|i can spend|i can work)\s*(?:about|around|like|just)?\s*(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)\b/))||(m=q.match(/^(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)(?:\s+(?:today|a day|per day|daily))?$/))){
    setHours(+m[1]);aSay(`<p>Got it: ${fmtDur(assist.hours*60)} a day. Here's the new plan.</p>`);return aSay(planMsg)}
  if(/\bmorning (?:summary|notification|plan|digest|reminder)s?\b|\bdigest\b|\bdaily summary\b/.test(q)){
    if(/\b(off|stop|disable|cancel|no more|don't|turn it off)\b/.test(q)){assist={...assist,digest:false};saveSettings();syncDigestSoon()}
    else if((m=q.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/))){let h=+m[1];const mi=+(m[2]||0);if(m[3]==="pm"&&h<12)h+=12;if(m[3]==="am"&&h===12)h=0;if(h<24&&mi<60){assist={...assist,digest:true,dtime:pad(h)+":"+pad(mi)};saveSettings();syncDigestSoon()}}
    else if(/\b(on|start|enable|turn it on)\b/.test(q)){assist={...assist,digest:true};saveSettings();syncDigestSoon()}
    return aSay(digestMsg)}
  if(/^(?:tidy|organi[sz]e|clean up|sort out|review|declutter)(?: up)?(?: my)?(?: (?:tasks|list|board|to-?dos?))?$/.test(q)||(isQ&&/tidy|organi[sz]e|clean up|reorgani[sz]e/.test(q))){
    const S=makeSugg();for(const x of S)sugg[x.k]={...x,state:""};return aSay(tidyMsg(S.map(x=>x.k)))}
  if(q==="overdue"||(isQ&&/overdue|\blate\b|missed|behind/.test(q)))return aSay(listMsg("late"));
  if(q==="this week"||(isQ&&/this week|next 7 days|due soon|coming up|upcoming|due next/.test(q)))return aSay(listMsg("week"));
  if(isQ&&/\b(time|spent|hours?|long)\b/.test(q)&&/\b(spent|spend|tracked|on my|so far|how long)\b/.test(q))return aSay(timeMsg());
  if(/^(?:plan|plan my (?:day|today)|my plan|today|today's (?:plan|list|tasks)|what's next|next|focus)$/.test(q)||(isQ&&/\b(plan|today|next|first|start|focus|work on|priorit)/.test(q)))return aSay(planMsg);
  if((m=q.match(/^(?:i\s+)?(?:finished|completed|i did|did|done with)\s+(.+)$/))||(m=q.match(/^mark\s+(.+?)\s+(?:as\s+)?(?:done|complete|finished)$/))){
    const t=findTask(m[1]);
    if(t&&!t.done){patch(t.id,{done:true,doneAt:Date.now()});return aSay(`<p>Nice! I marked “${esc(t.title)}” done.</p><div class="abtns"><button class="ghost" data-act="aundo" data-id="${esc(t.id)}">Undo</button></div>`)}
    return aSay(`<p>I couldn't find an open task like “${esc(m[1])}”.</p>`)}
  if(isQ)return aSay(`<p>I'm not sure about that one.</p>`+helpHtml());
  const id=newId();drafts[id]={d:parseTask(text),state:""};aSay(draftMsg(id));
}
function addDraft(id,edit){
  const x=drafts[id];if(!x||x.state)return;
  const t=norm(newId(),{...x.d,created:Date.now()});tasks.push(t);queueSave(t.id);x.state="added";x.tid=t.id;render();aRender();
  if(edit){closeAsst();openEd(t.id)}
}
function openAsst(){
  aOpen=true;lastFocus=document.activeElement;$("#as").hidden=false;document.body.style.overflow="hidden";
  if(!alog.length){aSay(`<p>${greet()}! I'm your planning assistant. Tell me a task in your own words, or ask me what to do today.</p>`);aSay(planMsg)}
  aRender(true);(matchMedia("(pointer:fine)").matches?$("#ain"):$("#as .x")).focus();
}
function closeAsst(){if(!aOpen)return;aOpen=false;$("#as").hidden=true;document.body.style.overflow="";if(lastFocus&&document.contains(lastFocus)&&!openId)lastFocus.focus()}

// ---- morning summary ----
let digT=0,digP=Promise.resolve();
function syncDigestSoon(){clearTimeout(digT);digT=setTimeout(syncDigest,2500)}
function syncDigest(){
  if(!sb||!user||!loaded)return digP;
  const rows=[];
  if(assist.digest){const [hh,mm]=assist.dtime.split(":").map(Number),now=Date.now();
    for(let k=0;k<7;k++){const d=new Date();d.setDate(d.getDate()+k);d.setHours(hh,mm,0,0);if(d.getTime()<=now)continue;
      const p=planFor(dstr(d),assist.hours*60);if(!p.items.length)continue;
      const names=p.items.map(x=>x.name);
      rows.push({task_id:DIGEST_ID,fire_at:d.toISOString(),title:`Today's plan · ${fmtDur(p.used)}`,body:(names.slice(0,4).map((n,i)=>`${i+1}. ${n}`).join("\n")+(names.length>4?`\n+${names.length-4} more`:"")).slice(0,240)})}}
  digP=digP.catch(()=>{}).then(async()=>{
    const del=await sb.from("reminders").delete().eq("task_id",DIGEST_ID).is("sent_at",null);if(del.error)throw del.error;
    if(rows.length){const i=await sb.from("reminders").insert(rows);if(i.error)throw i.error}});
  return digP;
}

// ---- events ----
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-act]");if(!b||b.type==="checkbox")return;
  const a=b.dataset.act,id=b.dataset.id;
  if(a==="term"){U.term=b.dataset.v;render()}
  else if(a==="hz"){U.hz=b.dataset.v;render()}
  else if(a==="lab"){U.lab=b.dataset.v;render()}
  else if(a==="add")addTask(b.dataset.q?+b.dataset.q:0);
  else if(a==="open")openEd(id);
  else if(a==="done"){const t=get(id);if(!t)return;patch(id,{done:true,doneAt:Date.now()});toast(`Done: ${t.title}`,()=>patch(id,{done:false,doneAt:null}))}
  else if(a==="undone")patch(id,{done:false,doneAt:null});
  else if(a==="exp"){U.open=U.open.includes(id)?U.open.filter(x=>x!==id):[...U.open,id];render();const inp=document.querySelector(`[data-msadd="${CSS.escape(id)}"]`);if(inp&&U.open.includes(id))inp.focus()}
  else if(a==="close")closeEd();
  else if(a==="eset"){const t=get(openId),k=b.dataset.k;if(!t)return;
    if(k==="urgent"||k==="important")patch(openId,{[k]:!t[k]});else if(k==="est")patch(openId,{est:posInt(b.dataset.v)});else patch(openId,{[k]:b.dataset.v});
    const nb=document.querySelector(`#ov [data-k="${k}"]${b.dataset.v?`[data-v="${CSS.escape(b.dataset.v)}"]`:""}`);if(nb)nb.focus()}
  else if(a==="rmode"){const t=get(openId);if(!t)return;const v=b.dataset.v;if((v==="on")===(t.remind!=="off"))return;
    if(v==="off")lastRem[openId]=effRemind(t)||remind;const cur=v==="on"?(lastRem[openId]||remind):null;
    patch(openId,{remind:v==="off"?"off":{offsets:cur.offsets.slice(),time:cur.time}});const nb=document.querySelector(`#e-remmode [data-v="${v}"]`);if(nb)nb.focus()}
  else if(a==="roff"){const t=get(openId);if(!t||t.remind==="off")return;const n=+b.dataset.v,cur=effRemind(t)||remind,o=cur.offsets;
    patch(openId,{remind:{time:cur.time,offsets:(o.includes(n)?o.filter(x=>x!==n):[...o,n]).sort((x,y)=>y-x)}});const nb=document.querySelector(`#e-remoffs [data-v="${n}"]`);if(nb)nb.focus()}
  else if(a==="newlab"){const inp=$("#e-newlab"),n=inp.value.trim().slice(0,24);if(!n||!openId)return;let l=labels.find(x=>x.n.toLowerCase()===n.toLowerCase());if(!l){l={n,c:PAL[labels.length%PAL.length]};labels.push(l);saveLabels()}inp.value="";patch(openId,{label:l.n})}
  else if(a==="msadd"){if(addMs(openId,$("#e-msnew").value)){$("#e-msnew").value="";edMs();render()}$("#e-msnew").focus()}
  else if(a==="emdel"){const t=get(openId);if(!t)return;t.milestones.splice(+b.dataset.i,1);edMs();touch(openId)}
  else if(a==="del")delTask(openId);
  else if(a==="rm")delTask(id);
  else if(a==="clearDone")clearDone();
  else if(a==="tmr")toggleTimer(id,+b.dataset.i);
  else if(a==="tdms"){const t=get(id),i=+b.dataset.i;if(!t||!t.milestones[i])return;msDone(id,i,true);toast(`Done: ${t.milestones[i].t}`,()=>msDone(id,i,false))}
  else if(a==="aopen")openAsst();
  else if(a==="aclose")closeAsst();
  else if(a==="achip")aAsk(b.dataset.v);
  else if(a==="aadd")addDraft(b.dataset.v,false);
  else if(a==="aedit")addDraft(b.dataset.v,true);
  else if(a==="ano"){const x=drafts[b.dataset.v];if(x&&!x.state){x.state="no";aRender()}}
  else if(a==="aot"){if(get(id)){closeAsst();openEd(id)}}
  else if(a==="ahrs")setHours(+b.dataset.v);
  else if(a==="adig"){const v=b.dataset.v;assist=v==="off"?{...assist,digest:false}:{...assist,digest:true,dtime:v};saveSettings();syncDigestSoon();aRender()}
  else if(a==="aapp"){const x=sugg[b.dataset.v];if(!x||x.state)return;if(x.open){x.state="Opened";closeAsst();openEd(x.open)}else{x.fn();x.state="Done ✓";aRender()}}
  else if(a==="alate"){const td=dstr(new Date());const l=tasks.filter(t=>!t.done&&t.due&&daysLeft(t.due)<0);for(const t of l)patch(t.id,{due:td,urgent:true});b.replaceWith(Object.assign(document.createElement("span"),{className:"amute",textContent:`Moved ${plural(l.length,"task")} to today.`}))}
  else if(a==="aundo"){if(get(id))patch(id,{done:false,doneAt:null});b.replaceWith(Object.assign(document.createElement("span"),{className:"amute",textContent:"Undone."}))}
  else if(a==="nOn")enablePush();
  else if(a==="nLater"){try{localStorage.setItem("tp-nlater",String(Date.now()))}catch(e){}nUi()}
  else if(a==="signout")sb.auth.signOut();
  else if(a==="amode"){const up=$("#a-go").dataset.mode!=="up";$("#a-go").dataset.mode=up?"up":"in";$("#a-h").textContent=up?"Create your account":"Sign in";$("#a-go").textContent=up?"Create account":"Sign in";$("#a-mode").textContent=up?"Have an account? Sign in":"New here? Create an account";$("#a-pw").autocomplete=up?"new-password":"current-password";$("#a-msg").textContent=""}
  else if(a==="undo"){const f=undoFn;undoFn=null;$("#toast").hidden=true;if(f)f()}
});
document.addEventListener("change",e=>{
  const el=e.target;
  if(el.dataset.act==="ms")msDone(el.dataset.id,+el.dataset.i,el.checked);
  else if(el.dataset.emc!==undefined)msDone(openId,+el.dataset.emc,el.checked);
  else if(el.dataset.emtg!==undefined){const t=get(openId),m=t&&t.milestones[+el.dataset.emtg];if(!m)return;const v=el.value.trim(),n=parseDur(v);
    if(v&&!n){toast("Try a time like 2h, 45m or 1h 30m");el.value=m.tgt?fmtDur(m.tgt):"";return}
    m.tgt=n;touch(openId);edMs()}
  else if(el.id==="e-due")patch(openId,{due:/^\d{4}-\d{2}-\d{2}$/.test(el.value)?el.value:""});
  else if(el.id==="e-remtime"){const t=get(openId);if(t&&t.remind!=="off"&&/^\d{2}:\d{2}$/.test(el.value)){const cur=effRemind(t)||remind;patch(openId,{remind:{offsets:cur.offsets.slice(),time:el.value}})}}
});
document.addEventListener("input",e=>{
  const el=e.target;
  if(el.id==="e-title")patch(openId,{title:el.value});
  else if(el.id==="e-notes")patch(openId,{notes:el.value});
  else if(el.dataset.emt!==undefined){const t=get(openId);if(t&&t.milestones[+el.dataset.emt]){t.milestones[+el.dataset.emt].t=el.value;touch(openId)}}
});
document.addEventListener("keydown",e=>{
  const el=e.target;
  if(e.key==="Escape"){if(openId)closeEd();else if(aOpen)closeAsst()}
  else if(e.key==="Enter"&&el.dataset&&el.dataset.msadd){e.preventDefault();const id=el.dataset.msadd;if(addMs(id,el.value)){render();const n=document.querySelector(`[data-msadd="${CSS.escape(id)}"]`);if(n)n.focus()}}
  else if(e.key==="Enter"&&el.id==="e-msnew"){e.preventDefault();if(addMs(openId,el.value)){el.value="";edMs();render()}}
  else if(e.key==="Enter"&&el.id==="e-newlab"){e.preventDefault();$('[data-act="newlab"]').click()}
  else if(e.key==="Enter"&&el.id==="e-title"){e.preventDefault();closeEd()}
});
document.addEventListener("focusout",e=>{if(pendingRender&&e.target.classList&&e.target.classList.contains("msadd")){pendingRender=false;setTimeout(render,0)}});
document.addEventListener("dragstart",e=>{const c=e.target.closest&&e.target.closest("[data-drag]");if(!c)return;dragId=c.dataset.drag;c.classList.add("drag");e.dataTransfer.effectAllowed="move";try{e.dataTransfer.setData("text/plain",dragId)}catch(_){}});
document.addEventListener("dragend",()=>{dragId=null;document.querySelectorAll(".drag,.over").forEach(x=>x.classList.remove("drag","over"))});
document.addEventListener("dragover",e=>{const q=dragId&&e.target.closest&&e.target.closest(".quad");if(!q)return;e.preventDefault();document.querySelectorAll(".quad.over").forEach(x=>x!==q&&x.classList.remove("over"));q.classList.add("over")});
document.addEventListener("drop",e=>{const q=dragId&&e.target.closest&&e.target.closest(".quad");if(!q)return;e.preventDefault();const n=+q.dataset.q,t=get(dragId);dragId=null;if(t&&quad(t)!==n){patch(t.id,{urgent:n===1||n===3,important:n===1||n===2});toast(`Moved to ${QD[n][0]}`)}else render()});
$("#aform").addEventListener("submit",e=>{e.preventDefault();const i=$("#ain"),v=i.value;i.value="";aAsk(v)});
$("#a-form").addEventListener("submit",async e=>{
  e.preventDefault();if(!sb)return;
  const email=$("#a-email").value.trim(),password=$("#a-pw").value,up=$("#a-go").dataset.mode==="up",msg=$("#a-msg");
  $("#a-go").disabled=true;msg.textContent=up?"Creating your account…":"Signing in…";
  const r=up?await sb.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}}):await sb.auth.signInWithPassword({email,password});
  $("#a-go").disabled=false;
  if(r.error){msg.textContent=r.error.message;return}
  if(up&&!r.data.session){msg.textContent="Check your email and tap the confirmation link, then sign in here.";$('[data-act="amode"]').click();msg.textContent="Check your email and tap the confirmation link, then sign in here.";return}
  $("#a-pw").value="";msg.textContent="";
});

// ---- sync ----
function onTaskChange(p){
  if(p.eventType==="DELETE"){const id=p.old&&p.old.id;if(id&&!dirty(id)){tasks=tasks.filter(t=>t.id!==id);inDb.delete(id);if(openId===id)hideEd()}}
  else if(p.new&&p.new.id){const id=p.new.id;inDb.add(id);if(!dirty(id)){const n=norm(id,p.new.data),i=tasks.findIndex(t=>t.id===id);if(i>=0)tasks[i]=n;else{tasks.push(n);tasks.sort(byCreated)}}}
  saveCache();
  const ae=document.activeElement;if(ae&&ae.classList&&ae.classList.contains("msadd"))pendingRender=true;else render();
  if(openId)edSync();
}
async function refetch(){
  if(!sb||!user)return;
  const [t,s]=await Promise.all([sb.from("tasks").select("id,data"),sb.from("settings").select("data").eq("user_id",user.id).maybeSingle()]);
  if(t.error){loaded=true;note("Couldn't reach your saved tasks. Showing what's on this device.");render();return}
  const next=[],seen=new Set();
  for(const r of t.data){seen.add(r.id);const cur=get(r.id);if(dirty(r.id)){if(cur)next.push(cur);continue}inDb.add(r.id);next.push(norm(r.id,r.data))}
  for(const x of tasks)if(!seen.has(x.id)){if(!inDb.has(x.id)||dirty(x.id))next.push(x);else inDb.delete(x.id)}
  tasks=next.sort(byCreated);
  if(s.data&&s.data.data)applySettings(s.data.data);
  loaded=true;if(!failed.size)note("");saveCache();
  const ae=document.activeElement;if(ae&&ae.classList&&ae.classList.contains("msadd"))pendingRender=true;else render();
  if(openId){if(!get(openId))hideEd();else edSync()}
}
function show(w){
  $("#setup").hidden=w!=="setup";$("#auth").hidden=w!=="auth";$("#appui").hidden=w!=="app";$("#hbtns").hidden=w!=="app";
  if(w==="auth")$("#sum").textContent=new Date().toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"});
}
async function startData(){
  show("app");loaded=false;$("#acct").textContent="Signed in as "+user.email;loadCache();render();
  await refetch();
  refreshPush();
  syncDigest();
  if(channel)sb.removeChannel(channel);
  channel=sb.channel("tp-"+user.id)
    .on("postgres_changes",{event:"*",schema:"public",table:"tasks",filter:"user_id=eq."+user.id},onTaskChange)
    .on("postgres_changes",{event:"DELETE",schema:"public",table:"tasks"},onTaskChange)
    .on("postgres_changes",{event:"*",schema:"public",table:"settings",filter:"user_id=eq."+user.id},p=>{if(p.new&&p.new.data){applySettings(p.new.data);saveCache();render()}})
    .subscribe();
}
function stopData(){if(channel){sb.removeChannel(channel);channel=null}tasks=[];inDb.clear();loaded=false;hideEd();nState="";closeAsst();alog=[]}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&user){retryFailed();refetch();render();refreshPush();syncDigestSoon()}});
addEventListener("online",()=>{if(user){retryFailed();refetch()}});
addEventListener("claude:export",e=>e.detail.setRows("#view",tasks.filter(t=>t.title.trim()).map(t=>({Task:t.title,Term:t.term==="short"?"Short term":"Long term","Finish within":t.term==="short"?HZ.find(h=>h[0]===t.horizon)[1]:"More than a week",Priority:QD[quad(t)][0],Label:t.label,"Due date":t.due,Done:t.done?"Yes":"",Milestones:t.milestones.map(m=>(m.d?"[x] ":"[ ] ")+m.t).join("; "),Notes:t.notes}))));

window.__tp={parseTask,planFor,parseDur,fmtDur,makeSugg};
async function boot(){
  if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js").catch(()=>{});
  if(!READY||!window.supabase){show("setup");return}
  sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  sb.auth.onAuthStateChange((ev,s)=>{const u=s&&s.user;
    if(u&&(!user||user.id!==u.id)){user=u;setTimeout(startData,0)}
    else if(u)user=u;
    else if(!u&&user){user=null;setTimeout(()=>{stopData();show("auth")},0)}});
  const {data}=await sb.auth.getSession();
  if(data&&data.session&&data.session.user){if(!user){user=data.session.user;startData()}}else if(!user)show("auth");
}
boot();
})();
