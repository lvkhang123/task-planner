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

let sb=null,user=null,channel=null,loaded=false,pendingRender=false,openId=null,setOpen=false,undoFn=null,toastT=0,dragId=null,lastFocus=null,setT=0;
let labels=DEF_LABELS.map((n,i)=>({n,c:PAL[i]})),remind={...DEF_REMIND},tasks=[];
const inDb=new Set(),timers={},busy={},again={},failed=new Set();
const U={term:"short",hz:"",lab:"",open:[]};
const labelsAll=()=>{const l=labels.slice();for(const t of tasks)if(t.label&&!l.some(x=>x.n===t.label))l.push({n:t.label,c:PAL[hash(t.label)%PAL.length]});return l};
const labColor=n=>{const l=labelsAll().find(x=>x.n===n);return l?l.c:"#9ca3af"};
const cleanLabels=list=>Array.isArray(list)?list.filter(x=>x&&typeof x.n==="string"&&x.n.trim()).map((x,i)=>({n:x.n.trim().slice(0,24),c:/^#[0-9a-f]{6}$/i.test(x.c||"")?x.c:PAL[i%PAL.length]})):[];
const cleanRemind=r=>{if(!r||typeof r!=="object")return null;const o=Array.isArray(r.offsets)?[...new Set(r.offsets.map(Number).filter(n=>OFFS.some(x=>x[0]===n)))].sort((a,b)=>b-a):[];return {offsets:o,time:/^\d{2}:\d{2}$/.test(r.time||"")?r.time:"08:00"}};

function norm(id,d){
  d=d||{};
  return {id,title:String(d.title||"").slice(0,300),term:d.term==="long"?"long":"short",horizon:["1d","3d","1w"].includes(d.horizon)?d.horizon:"1d",
    urgent:!!d.urgent,important:!!d.important,label:String(d.label||"").slice(0,24),due:/^\d{4}-\d{2}-\d{2}$/.test(d.due||"")?d.due:"",notes:String(d.notes||""),
    milestones:Array.isArray(d.milestones)?d.milestones.map(m=>({t:String(m&&m.t||""),d:!!(m&&m.d)})):[],done:!!d.done,doneAt:typeof d.doneAt==="number"?d.doneAt:null,
    created:+d.created||0,remind:d.remind==="off"?"off":cleanRemind(d.remind)};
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
    body+=n?`<div class="prog" role="progressbar" aria-label="Milestones done" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${d}"><i style="width:${d/n*100}%"></i></div><p class="pm">${d} of ${n} milestones${next?` · Next: ${esc(next.t)}`:" · all done"}</p>`:`<p class="pm">No milestones yet</p>`;
    body+=`<button class="exp" data-act="exp" data-id="${id}" aria-expanded="${open}">${open?"Hide milestones":n?"Show milestones":"Add milestones"}</button>`;
    if(open)body+=`<ul class="ms">${t.milestones.map((m,i)=>`<li><label><input type="checkbox" data-act="ms" data-id="${id}" data-i="${i}"${m.d?" checked":""}><span class="${m.d?"d":""}">${esc(m.t)}</span></label></li>`).join("")}</ul><input class="msadd" data-msadd="${id}" type="text" placeholder="+ Add a milestone, then press Enter" aria-label="Add a milestone" autocomplete="off">`;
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
}
const segBtns={
  term:t=>[["short","Short term"],["long","Long term"]].map(([v,l])=>`<button type="button" data-act="eset" data-k="term" data-v="${v}" aria-pressed="${t.term===v}">${l}</button>`).join(""),
  horizon:t=>HZ.map(([v,l])=>`<button type="button" data-act="eset" data-k="horizon" data-v="${v}" aria-pressed="${t.horizon===v}">${l}</button>`).join(""),
  flags:t=>`<button type="button" data-act="eset" data-k="urgent" aria-pressed="${t.urgent}">Urgent</button><button type="button" data-act="eset" data-k="important" aria-pressed="${t.important}">Important</button>`,
  label:t=>labelsAll().map(l=>`<button type="button" class="lb" data-act="eset" data-k="label" data-v="${esc(l.n)}" aria-pressed="${t.label===l.n}" style="--c:${l.c}">${esc(l.n)}</button>`).join("")
};
function edSync(){remSync();
  const t=get(openId);if(!t)return;
  document.querySelectorAll("#ov .seg[data-g]").forEach(s=>s.innerHTML=segBtns[s.dataset.g](t));
  $("#e-hzw").hidden=t.term!=="short";$("#e-msw").hidden=t.term!=="long";
  const q=quad(t);$("#e-q").innerHTML=`Goes to <b style="background:var(--q${q});color:var(--q${q}t)">${QD[q][0]}</b>`;
}
function toast(m,fn){$("#toast-t").textContent=m;undoFn=fn||null;$("#toast-u").hidden=!fn;$("#toast").hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{$("#toast").hidden=true;undoFn=null},6000)}
function note(m){const n=$("#note");n.textContent=m||"";n.hidden=!m}
const get=id=>tasks.find(t=>t.id===id);
const dirty=id=>!!timers[id]||!!busy[id];

// ---- local cache (instant start, works offline) ----
const ckey=()=>"tp-cache-"+(user?user.id:"");
function saveCache(){if(!user)return;try{localStorage.setItem(ckey(),JSON.stringify({tasks:tasks.filter(t=>t.title.trim()&&inDb.has(t.id)),labels,remind}))}catch(e){}}
function loadCache(){try{const d=JSON.parse(localStorage.getItem(ckey())||"null");if(!d)return;
  if(Array.isArray(d.tasks)){tasks=d.tasks.map(t=>norm(String(t.id),t)).filter(t=>t.title.trim()).sort(byCreated);for(const t of tasks)inDb.add(t.id)}
  const l=cleanLabels(d.labels);if(l.length)labels=l;remind=cleanRemind(d.remind)||{...DEF_REMIND};}catch(e){}}

// ---- saving ----
function queueSave(id){clearTimeout(timers[id]);timers[id]=setTimeout(()=>{delete timers[id];flush(id)},450)}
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
function saveSettings(){clearTimeout(setT);setT=setTimeout(async()=>{if(!sb||!user)return;const r=await sb.from("settings").upsert({user_id:user.id,data:{labels,remind},updated_at:new Date().toISOString()});if(r.error)note("Settings couldn't be saved. Check your connection.");saveCache()},400)}
let resT=0;
function resyncDefaults(){clearTimeout(resT);resT=setTimeout(async()=>{for(const t of tasks)if(t.remind===null&&inDb.has(t.id)&&!dirty(t.id)){try{await syncReminders(t)}catch(e){failed.add(t.id)}}},500)}
function applySettings(d){if(!d)return;const l=cleanLabels(d.labels);if(l.length)labels=l;const r=cleanRemind(d.remind);if(r)remind=r}
function patch(id,ch){const t=get(id);if(!t)return;Object.assign(t,ch);queueSave(id);render();if(openId===id)edSync()}
function touch(id){queueSave(id);render()}
function saveLabels(){saveSettings()}

// ---- editor ----
function remSync(){
  const t=get(openId);if(!t)return;
  const mode=t.remind==="off"?"off":t.remind?"custom":"default";
  $("#e-remmode").innerHTML=[["default","Default"],["custom","Custom"],["off","Off"]].map(([v,l])=>`<button type="button" data-act="rmode" data-v="${v}" aria-pressed="${mode===v}">${l}</button>`).join("");
  $("#e-remc").hidden=mode!=="custom";
  if(mode==="custom"){
    $("#e-remoffs").innerHTML=OFFS.map(([n,l])=>`<button type="button" data-act="roff" data-v="${n}" aria-pressed="${t.remind.offsets.includes(n)}">${l}</button>`).join("");
    if(document.activeElement!==$("#e-remtime"))$("#e-remtime").value=t.remind.time;
  }
  const next=remindersFor(t).sort((a,b)=>a.at-b.at)[0];
  $("#e-remnext").textContent=mode==="off"?"No reminders for this task.":!t.due?"Add a due date to get reminders.":t.done?"Task is done, so no reminders.":
    (mode==="default"?`Default: ${describe(remind)}. `:"")+(next?`Next reminder: ${fmtWhen(next.at)}.`:"No upcoming reminders.");
}
function edMs(){const t=get(openId);if(!t)return;$("#e-ms").innerHTML=t.milestones.map((m,i)=>`<li><input type="checkbox" data-emc="${i}" aria-label="Milestone ${i+1} done"${m.d?" checked":""}><input type="text" data-emt="${i}" value="${esc(m.t)}" aria-label="Milestone ${i+1}" autocomplete="off"><button class="x" data-act="emdel" data-i="${i}" aria-label="Delete milestone ${i+1}">×</button></li>`).join("")}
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
  const t=norm(newId(),{term:U.term,horizon:U.hz||"1d",urgent:q?q===1||q===3:false,important:q?q===1||q===2:true,label:U.lab||(labels[0]&&labels[0].n)||"",created:Date.now()});
  tasks.push(t);openEd(t.id,true);
}
function addMs(id,text){const t=get(id);const v=text.trim();if(!t||!v)return false;t.milestones.push({t:v,d:false});queueSave(id);return true}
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

// ---- settings & notifications ----
function setSync(){
  $("#s-offs").innerHTML=OFFS.map(([n,l])=>`<button type="button" data-act="soff" data-v="${n}" aria-pressed="${remind.offsets.includes(n)}">${l}</button>`).join("");
  if(document.activeElement!==$("#s-time"))$("#s-time").value=remind.time;
  $("#s-desc").textContent=`Tasks with a due date remind you ${describe(remind)}, unless you set them differently.`;
  $("#s-acct").textContent=user?`Signed in as ${user.email}`:"";
  nstat();
}
async function nstat(){
  const st=$("#s-nstat"),on=$("#s-non"),test=$("#s-ntest"),ios=$("#s-ios");
  ios.hidden=!(isIOS&&!standalone);
  const can="serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window;
  if(!can){st.textContent=isIOS&&!standalone?"Add the app to your home screen first (see below).":"This browser can't show notifications.";on.hidden=true;test.hidden=true;return}
  if(Notification.permission==="denied"){st.textContent="Notifications are blocked for this app. Allow them in your device or browser settings.";on.hidden=true;test.hidden=true;return}
  let sub=null;try{const reg=await navigator.serviceWorker.ready;sub=await reg.pushManager.getSubscription()}catch(e){}
  st.textContent=sub&&Notification.permission==="granted"?"On for this device.":"Off for this device.";
  on.hidden=!!(sub&&Notification.permission==="granted");test.hidden=!on.hidden;
}
async function enablePush(){
  try{
    const perm=await Notification.requestPermission();
    if(perm!=="granted"){nstat();return}
    const reg=await navigator.serviceWorker.ready;
    const k=await (await fetch(FN)).json();
    if(!k.publicKey)throw new Error("the reminder service isn't set up yet");
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:unb64u(k.publicKey)});
    const j=sub.toJSON();
    const r=await sb.from("push_subs").upsert({endpoint:j.endpoint,subscription:j},{onConflict:"endpoint"});
    if(r.error)throw r.error;
    toast("Notifications are on for this device");
  }catch(e){note("Couldn't turn on notifications: "+(e&&e.message||e))}
  nstat();
}
async function sendTest(){
  try{
    const r=await sb.from("reminders").insert({task_id:newId(),fire_at:new Date().toISOString(),title:"Task planner",body:"Test: your reminders are working."});
    if(r.error)throw r.error;
    await fetch(FN,{method:"POST"});
    toast("Test sent. It should arrive in a few seconds.");
  }catch(e){note("Couldn't send a test: "+(e&&e.message||e))}
}
function openSet(){setOpen=true;lastFocus=document.activeElement;setSync();$("#set").hidden=false;document.body.style.overflow="hidden";$("#set .x").focus()}
function closeSet(){setOpen=false;$("#set").hidden=true;document.body.style.overflow="";if(lastFocus&&document.contains(lastFocus))lastFocus.focus()}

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
    if(k==="urgent"||k==="important")patch(openId,{[k]:!t[k]});else patch(openId,{[k]:b.dataset.v});
    const nb=document.querySelector(`#ov [data-k="${k}"]${b.dataset.v?`[data-v="${CSS.escape(b.dataset.v)}"]`:""}`);if(nb)nb.focus()}
  else if(a==="rmode"){const t=get(openId);if(!t)return;const v=b.dataset.v,cur=effRemind(t)||remind;
    patch(openId,{remind:v==="off"?"off":v==="custom"?{offsets:cur.offsets.slice(),time:cur.time}:null});const nb=document.querySelector(`#e-remmode [data-v="${v}"]`);if(nb)nb.focus()}
  else if(a==="roff"){const t=get(openId);if(!t||!t.remind||t.remind==="off")return;const n=+b.dataset.v,o=t.remind.offsets;
    patch(openId,{remind:{...t.remind,offsets:(o.includes(n)?o.filter(x=>x!==n):[...o,n]).sort((x,y)=>y-x)}});const nb=document.querySelector(`#e-remoffs [data-v="${n}"]`);if(nb)nb.focus()}
  else if(a==="newlab"){const inp=$("#e-newlab"),n=inp.value.trim().slice(0,24);if(!n||!openId)return;let l=labels.find(x=>x.n.toLowerCase()===n.toLowerCase());if(!l){l={n,c:PAL[labels.length%PAL.length]};labels.push(l);saveLabels()}inp.value="";patch(openId,{label:l.n})}
  else if(a==="msadd"){if(addMs(openId,$("#e-msnew").value)){$("#e-msnew").value="";edMs();render()}$("#e-msnew").focus()}
  else if(a==="emdel"){const t=get(openId);if(!t)return;t.milestones.splice(+b.dataset.i,1);edMs();touch(openId)}
  else if(a==="del")delTask(openId);
  else if(a==="rm")delTask(id);
  else if(a==="clearDone")clearDone();
  else if(a==="sopen")openSet();
  else if(a==="sclose")closeSet();
  else if(a==="soff"){const n=+b.dataset.v,o=remind.offsets;remind={...remind,offsets:(o.includes(n)?o.filter(x=>x!==n):[...o,n]).sort((x,y)=>y-x)};setSync();saveSettings();resyncDefaults();render();const nb=document.querySelector(`#s-offs [data-v="${n}"]`);if(nb)nb.focus()}
  else if(a==="nOn")enablePush();
  else if(a==="nTest")sendTest();
  else if(a==="signout"){closeSet();sb.auth.signOut()}
  else if(a==="amode"){const up=$("#a-go").dataset.mode!=="up";$("#a-go").dataset.mode=up?"up":"in";$("#a-h").textContent=up?"Create your account":"Sign in";$("#a-go").textContent=up?"Create account":"Sign in";$("#a-mode").textContent=up?"Have an account? Sign in":"New here? Create an account";$("#a-pw").autocomplete=up?"new-password":"current-password";$("#a-msg").textContent=""}
  else if(a==="undo"){const f=undoFn;undoFn=null;$("#toast").hidden=true;if(f)f()}
});
document.addEventListener("change",e=>{
  const el=e.target;
  if(el.dataset.act==="ms"){const t=get(el.dataset.id);if(t&&t.milestones[+el.dataset.i]){t.milestones[+el.dataset.i].d=el.checked;touch(t.id)}}
  else if(el.dataset.emc!==undefined){const t=get(openId);if(t&&t.milestones[+el.dataset.emc]){t.milestones[+el.dataset.emc].d=el.checked;touch(openId)}}
  else if(el.id==="e-due")patch(openId,{due:/^\d{4}-\d{2}-\d{2}$/.test(el.value)?el.value:""});
  else if(el.id==="e-remtime"){const t=get(openId);if(t&&t.remind&&t.remind!=="off"&&/^\d{2}:\d{2}$/.test(el.value))patch(openId,{remind:{...t.remind,time:el.value}})}
  else if(el.id==="s-time"){if(/^\d{2}:\d{2}$/.test(el.value)){remind={...remind,time:el.value};setSync();saveSettings();resyncDefaults();render()}}
});
document.addEventListener("input",e=>{
  const el=e.target;
  if(el.id==="e-title")patch(openId,{title:el.value});
  else if(el.id==="e-notes")patch(openId,{notes:el.value});
  else if(el.dataset.emt!==undefined){const t=get(openId);if(t&&t.milestones[+el.dataset.emt]){t.milestones[+el.dataset.emt].t=el.value;touch(openId)}}
});
document.addEventListener("keydown",e=>{
  const el=e.target;
  if(e.key==="Escape"){if(openId)closeEd();else if(setOpen)closeSet()}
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
  if(setOpen)setSync();
}
function show(w){
  $("#setup").hidden=w!=="setup";$("#auth").hidden=w!=="auth";$("#appui").hidden=w!=="app";$("#hbtns").hidden=w!=="app";
  if(w==="auth")$("#sum").textContent=new Date().toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric"});
}
async function startData(){
  show("app");loaded=false;loadCache();render();
  await refetch();
  if(channel)sb.removeChannel(channel);
  channel=sb.channel("tp-"+user.id)
    .on("postgres_changes",{event:"*",schema:"public",table:"tasks",filter:"user_id=eq."+user.id},onTaskChange)
    .on("postgres_changes",{event:"DELETE",schema:"public",table:"tasks"},onTaskChange)
    .on("postgres_changes",{event:"*",schema:"public",table:"settings",filter:"user_id=eq."+user.id},p=>{if(p.new&&p.new.data){applySettings(p.new.data);saveCache();render();if(setOpen)setSync()}})
    .subscribe();
}
function stopData(){if(channel){sb.removeChannel(channel);channel=null}tasks=[];inDb.clear();loaded=false;hideEd();if(setOpen)closeSet()}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&user){retryFailed();refetch();render()}});
addEventListener("online",()=>{if(user){retryFailed();refetch()}});
addEventListener("claude:export",e=>e.detail.setRows("#view",tasks.filter(t=>t.title.trim()).map(t=>({Task:t.title,Term:t.term==="short"?"Short term":"Long term","Finish within":t.term==="short"?HZ.find(h=>h[0]===t.horizon)[1]:"More than a week",Priority:QD[quad(t)][0],Label:t.label,"Due date":t.due,Done:t.done?"Yes":"",Milestones:t.milestones.map(m=>(m.d?"[x] ":"[ ] ")+m.t).join("; "),Notes:t.notes}))));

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
