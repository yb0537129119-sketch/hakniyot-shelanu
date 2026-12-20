"use strict";
const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const SLOT_LABEL={morning:"בוקר",evening:"ערב",late:"ערב מאוחר",off:"חופש"};
const DAY_LABEL=["יום ראשון","יום שני","יום שלישי","יום רביעי","יום חמישי","יום שישי","שבת"];
const state={user:null,branches:[],employees:[],assignments:[],availability:[],confirmations:[],dayNotes:[],defaults:[],audit:[],branch:"",weekStart:"",workerToken:"",currentEmployee:null,currentLink:null,beitarSeedRequested:false,employeeSearch:"",leaveRequests:[],attendance:[],workerAttendance:[],workerBranches:[],workerLeaveRequests:[]};
function localDate(d){const x=new Date(d);return String(x.getFullYear()).padStart(4,"0")+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0")}
function parseDate(s){const p=String(s).split("-").map(Number);return new Date(p[0],p[1]-1,p[2],12,0,0)}
function addDays(s,n){const x=parseDate(s);x.setDate(x.getDate()+n);return localDate(x)}
function sunday(s){const x=parseDate(s);x.setDate(x.getDate()-x.getDay());return localDate(x)}
function niceDate(s,opts={weekday:"short",day:"numeric",month:"numeric"}){return parseDate(s).toLocaleDateString("he-IL",opts)}
function hoursBetween(a,b){if(!a||!b)return 0;const p=a.split(":").map(Number),q=b.split(":").map(Number);return Math.max(0,(q[0]*60+q[1]-p[0]*60-p[1])/60)}
function timeText(a,b){return '<bdi dir="ltr">'+esc(a)+' - '+esc(b)+'</bdi>'}
function actualMinutes(record){
  if(!record?.clock_in||!record?.clock_out||record.status!=="approved")return 0;
  const start=Date.parse(String(record.clock_in).replace(" ","T")+"Z"),end=Date.parse(String(record.clock_out).replace(" ","T")+"Z");
  return Number.isFinite(start)&&Number.isFinite(end)?Math.max(0,Math.round((end-start)/60000)):0;
}
async function request(url,body){const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify(body)});const data=await r.json().catch(()=>({error:"השרת החזיר תשובה לא תקינה"}));if(!r.ok)throw new Error(data.error||"הפעולה נכשלה");return data}
const api=body=>request("/api/shifts",body);
const auth=body=>request("/api/auth",body);
let autoRefreshTimer=null,autoRefreshInFlight=false;
function startAutoRefresh(){
  if(autoRefreshTimer)clearInterval(autoRefreshTimer);
  autoRefreshTimer=setInterval(async()=>{
    if(!state.user||$("appShell").hidden||document.visibilityState!=="visible"||autoRefreshInFlight)return;
    const active=document.activeElement;
    if(active&&(/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)||active.isContentEditable))return;
    autoRefreshInFlight=true;
    try{await loadData()}catch(error){console.warn("רענון אוטומטי נכשל:",error)}
    finally{autoRefreshInFlight=false}
  },30000);
}
function showOnly(id){["authShell","passwordShell","appShell","workerShell"].forEach(x=>$(x).hidden=x!==id)}
function setError(id,text){$(id).textContent=text||""}
function fillBranches(){const owner=state.user?.role==="owner";const current=state.branch;let html='<option value="">'+(owner?"כל הסניפים":"כל הסניפים שלי")+'</option>';html+=state.branches.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join("");$("branchSelect").innerHTML=html;$("branchSelect").value=current||""}
function selectedBranchIds(){return state.branch? [state.branch] : state.branches.map(b=>b.id)}
function currentBranch(){return state.branches.find(b=>b.id===state.branch)||state.branches[0]||null}
function shiftDateRange(){return {from:addDays(state.weekStart,-13),to:addDays(state.weekStart,6)}}
async function loadData(){
  if(!state.weekStart)state.weekStart=sunday(localDate(new Date()));
  const range=shiftDateRange();
  const seedBeitarEmployees=state.user?.role==="owner"&&!state.beitarSeedRequested;
  const data=await api({action:"load",branch:state.branch,from:range.from,to:range.to,seedBeitarEmployees});
  if(seedBeitarEmployees)state.beitarSeedRequested=true;
  state.branches=data.branches||[];state.assignments=data.assignments||[];state.employees=data.employees||[];
  state.availability=data.availability||[];state.confirmations=data.confirmations||[];state.dayNotes=data.dayNotes||[];
  state.defaults=data.defaults||[];state.audit=data.audit||[];state.leaveRequests=data.leaveRequests||[];state.attendance=data.attendance||[];
  if(state.user.role!=="owner"&&state.branches.length===1)state.branch=state.branches[0].id;
  if(state.branch&&!state.branches.some(b=>b.id===state.branch))state.branch=state.branches[0]?.id||"";
  fillBranches();renderApp();
}
function weekAssignments(){return state.assignments.filter(a=>a.shift_date>=state.weekStart&&a.shift_date<=addDays(state.weekStart,6)&&a.slot!=="off"&&(state.branch===""||a.branch_id===state.branch))}
function branchLabel(id){return state.branches.find(b=>b.id===id)?.name||"סניף"}
function defaultFor(date,slot,branchId){const weekday=parseDate(date).getDay();return state.defaults.find(x=>x.branch_id===branchId&&Number(x.weekday)===weekday&&x.slot===slot)}
function timeDefaults(date,slot,branchId){const d=defaultFor(date,slot,branchId);return d?{start:d.start_time,end:d.end_time}:{start:"09:00",end:"17:00"}}
function renderApp(){
  $("userChip").textContent=(state.user.role==="owner"?"בעל הרשת":"מנהל סניף")+" · "+state.user.name;
  $("userChip").hidden=false;$("logoutBtn").hidden=false;refreshPushButton();
  $("weekDate").value=state.weekStart;
  const weekEnd=addDays(state.weekStart,6);
  $("weekRange").textContent=niceDate(state.weekStart,{day:"numeric",month:"2-digit"})+"–"+niceDate(weekEnd,{day:"numeric",month:"2-digit",year:"numeric"});
  $("managerPanel").hidden=state.user.role!=="owner";
  const all=state.user.role==="owner";
  $("branchSelect").disabled=state.user.role!=="owner"&&state.branches.length<=1;
  $("copyWeekBtn").disabled=!state.branch;
  renderBranchTabs();renderBranchChoices();renderEmployees();renderEmployeeSelects();renderSchedule();renderWarnings();renderConfirmations();renderDashboard();renderLeaveRequests();renderAudit();
  if(all)loadManagers().catch(()=>{});
}
function selectManagerBranch(branchId){
  if(branchId!==""&&!state.branches.some(b=>b.id===branchId))return;
  state.branch=branchId;
  $("branchSelect").value=branchId;
  loadData().catch(e=>alert(e.message));
}
function branchEmployees(branchId){
  const linked=state.employees.filter(e=>e.active!==false&&(e.branches||[]).some(b=>b.id===branchId));
  if(linked.length)return linked;
  const assigned=new Set(state.assignments.filter(a=>a.branch_id===branchId).map(a=>a.employee_id));
  return state.employees.filter(e=>e.active!==false&&assigned.has(e.id));
}
function renderBranchPicker(){
  const weekEnd=addDays(state.weekStart,6);
  const cards=state.branches.map(branch=>{
    const employees=branchEmployees(branch.id);
    const shifts=state.assignments.filter(a=>a.branch_id===branch.id&&a.shift_date>=state.weekStart&&a.shift_date<=weekEnd);
    const hours=shifts.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
    return '<button type="button" class="branch-picker-card" data-open-branch="'+esc(branch.id)+'"><span class="branch-picker-top"><strong>'+esc(branch.name)+'</strong><span class="branch-picker-arrow">←</span></span><span class="branch-picker-stats"><b>'+employees.length+'</b> עובדים <i>·</i> <b>'+shifts.length+'</b> שיבוצים <i>·</i> <b>'+hours.toFixed(1)+'</b> שעות</span><span class="branch-picker-hint">לחיצה לפתיחת סידור הסניף</span></button>';
  }).join("");
  return '<section class="branch-picker"><div class="branch-picker-heading"><p class="kicker">ניהול לפי סניף</p><h3>באיזה סניף תרצה לצפות?</h3><p>כל טבלת משמרות מציגה את עובדי הסניף הנבחר בלבד.</p></div><div class="branch-picker-grid">'+(cards||'<div class="empty-state">לא הוגדרו סניפים במערכת.</div>')+'</div></section>';
}
function renderBranchTabs(){
  const options=state.user?.role==="owner"?state.branches:[{id:"",name:"כל הסניפים שלי"},...state.branches];
  $("branchTabs").innerHTML=options.map(b=>'<button type="button" class="branch-tab '+(state.branch===b.id?"active":"")+'" data-branch="'+esc(b.id)+'">'+esc(b.name)+'</button>').join("");
  document.querySelectorAll(".branch-tab").forEach(btn=>btn.onclick=()=>{
    if(state.branch===btn.dataset.branch)return;
    selectManagerBranch(btn.dataset.branch);
  });
}
function setScheduleView(mode){
  const table=mode!=="day";
  $("weeklyMatrix").hidden=!table;$("schedule").hidden=table;
  $("matrixViewBtn").classList.toggle("btn-soft",table);
  $("matrixViewBtn").classList.toggle("btn-ghost",!table);
  $("dayViewBtn").classList.toggle("btn-soft",!table);
  $("dayViewBtn").classList.toggle("btn-ghost",table);
}
function renderWeeklyMatrix(){
  if(state.user?.role==="owner"&&!state.branch){
    $("weeklyMatrix").innerHTML=renderBranchPicker();
    $("weeklyMatrix").querySelectorAll("[data-open-branch]").forEach(btn=>btn.onclick=()=>selectManagerBranch(btn.dataset.openBranch));
    $("weeklyMatrix").hidden=false;$("schedule").hidden=true;
    return;
  }
  const days=Array.from({length:7},(_,i)=>addDays(state.weekStart,i));
  const weekEnd=days[6],employees=state.branch?branchEmployees(state.branch):state.employees.filter(e=>e.active!==false);
  const visibleBranchIds=state.branch?[state.branch]:state.branches.map(b=>b.id);
  const visibleBranches=new Set(visibleBranchIds);
  if(!employees.length){$("weeklyMatrix").innerHTML='<div class="empty-state">עדיין לא הוגדרו עובדים בסניף הזה.</div>';return}
  // Build the employee/day index once instead of filtering the full shift list in every cell.
  const shiftsByEmployee=new Map();
  for(const a of state.assignments){
    if(a.shift_date<state.weekStart||a.shift_date>weekEnd||!visibleBranches.has(a.branch_id))continue;
    let entry=shiftsByEmployee.get(a.employee_id);
    if(!entry){entry={byDay:new Map(),hours:0};shiftsByEmployee.set(a.employee_id,entry)}
    if(!entry.byDay.has(a.shift_date))entry.byDay.set(a.shift_date,[]);
    entry.byDay.get(a.shift_date).push(a);
    if(a.slot!=="off")entry.hours+=hoursBetween(a.start_time,a.end_time);
  }
  let html='<div class="roster-matrix"><div class="roster-cell roster-head roster-employee-head">עובד</div>';
  days.forEach(date=>{const d=parseDate(date);html+='<div class="roster-cell roster-head"><strong>'+esc(DAY_LABEL[d.getDay()].replace("יום ",""))+'</strong><small>'+esc(niceDate(date,{day:"numeric",month:"numeric"}))+'</small></div>'});
  html+='<div class="roster-cell roster-head roster-hours-head">שעות</div>';
  employees.forEach(employee=>{
    const entry=shiftsByEmployee.get(employee.id)||{byDay:new Map(),hours:0};
    html+='<div class="roster-cell roster-employee"><strong>'+esc(employee.name)+'</strong><small>'+esc((employee.branches||[]).filter(b=>visibleBranches.has(b.id)).map(b=>b.name).join(" · "))+'</small></div>';
    days.forEach(date=>{
      const rows=entry.byDay.get(date)||[];
      const chips=rows.map(a=>{
        const label=SLOT_LABEL[a.slot]||a.slot;
        const time=a.slot==="off"?"חופש":a.start_time+"-"+a.end_time;
        return '<button type="button" class="roster-shift roster-'+esc(a.slot)+'" data-edit="'+esc(a.id)+'" title="עריכת משמרת">'+(state.branch===""?'<b class="roster-branch">'+esc(a.branch_name)+'</b>':"")+'<strong>'+esc(label)+'</strong>'+(a.slot==="off"?"":'<bdi dir="ltr">'+esc(time)+'</bdi>')+'</button>';
      }).join("");
      html+='<div class="roster-cell roster-day-cell"><div class="roster-day-shifts">'+(chips||'<span class="roster-empty">＋</span>')+'</div><button type="button" class="roster-add" data-employee="'+esc(employee.id)+'" data-date="'+date+'" aria-label="הוספת משמרת">＋</button></div>';
    });
    html+='<div class="roster-cell roster-hours">'+entry.hours.toFixed(1)+'</div>';
  });
  html+='</div>';
  $("weeklyMatrix").innerHTML=html;
  document.querySelectorAll(".roster-shift").forEach(btn=>btn.onclick=()=>openEdit(btn.dataset.edit));
  document.querySelectorAll(".roster-add").forEach(btn=>btn.onclick=()=>{
    const employee=state.employees.find(e=>e.id===btn.dataset.employee);if(!employee)return;
    $("assignmentEmployee").value=employee.id;$("assignmentDate").value=btn.dataset.date;
    const preferred=state.branch||employee.branches?.[0]?.id||state.branches[0]?.id;
    if(preferred)$("assignmentBranch").value=preferred;
    $("assignmentSlot").value="morning";updateAssignmentDefaults();
    $("assignmentForm").scrollIntoView({behavior:"smooth",block:"center"});
  });
  setScheduleView(state.scheduleView||(window.matchMedia&&window.matchMedia("(max-width: 760px)").matches?"day":"table"));
}
function renderBranchChoices(){
  const owner=state.user.role==="owner";
  const currentIds=selectedBranchIds();
  $("employeeBranchChoices").innerHTML=owner?state.branches.map(b=>'<label class="check-choice"><input type="checkbox" name="employeeBranch" value="'+esc(b.id)+'" '+(currentIds.includes(b.id)?"checked":"")+'><span>'+esc(b.name)+'</span></label>').join(""):state.branches.map(b=>'<span class="branch-tag">'+esc(b.name)+'</span>').join("");
  $("managerBranchChoices").innerHTML=state.branches.map(b=>'<label class="check-choice"><input type="checkbox" name="managerBranch" value="'+esc(b.id)+'"><span>'+esc(b.name)+'</span></label>').join("");
  const options=state.branches.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join("");
  const preferred=state.branch||state.branches[0]?.id||"";
  ["assignmentBranch","noteBranch","editBranch"].forEach(id=>{const el=$(id);const previous=el.value;el.innerHTML=options;el.value=id==="editBranch"&&state.branches.some(b=>b.id===previous)?previous:preferred});
}
function renderEmployeeSelects(){
  const list=state.employees.filter(e=>e.active!==false);
  const options=list.map(e=>'<option value="'+esc(e.id)+'">'+esc(e.name)+'</option>').join("");
  $("assignmentEmployee").innerHTML='<option value="">בחירת עובד...</option>'+options;
  $("editEmployee").innerHTML=options;
}
function renderEmployees(){
  const active=state.employees.filter(e=>e.active!==false);
  const query=String(state.employeeSearch||"").trim().toLocaleLowerCase("he");
  const list=query?active.filter(e=>[e.name,e.phone,(e.branches||[]).map(b=>b.name).join(" ")].join(" ").toLocaleLowerCase("he").includes(query)):active;
  $("employeeListSummary").textContent=query?"מציג "+list.length+" מתוך "+active.length+" עובדים":active.length+" עובדים במערכת";
  $("employeeList").innerHTML=list.length?list.map(e=>{
    const branchNames=(e.branches||[]).map(b=>b.name).join(" · "),activeLink=!!e.linkCreatedAt;
    const branchRemoval=(e.branches||[]).map(b=>'<button class="mini-btn danger removeEmployeeBranch" data-id="'+esc(e.id)+'" data-branch="'+esc(b.id)+'">הסרה מ'+esc(b.name)+'</button>').join("");
    const shifts=state.assignments.filter(a=>a.employee_id===e.id&&a.shift_date>=addDays(state.weekStart,-13)&&a.shift_date<=addDays(state.weekStart,6));
    const hours=shifts.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
    const pendingLeave=state.leaveRequests.filter(r=>r.employee_id===e.id&&r.status==="pending").length;
    
    const recent=shifts.slice().sort((a,b)=>b.shift_date.localeCompare(a.shift_date)).slice(0,4);
    const profile='<details class="employee-profile"><summary>תיק עובד · '+shifts.length+' שיבוצים בתקופה</summary><div class="employee-profile-grid"><span><small>שעות מתוכננות</small><b>'+hours.toFixed(1)+'</b></span><span><small>בקשות חופשה פתוחות</small><b>'+pendingLeave+'</b></span></div><div class="employee-profile-contact"><span>טלפון: '+(e.phone?'<bdi dir="ltr">'+esc(e.phone)+'</bdi>':"לא הוגדר")+'</span><span>קישור אישי: '+(activeLink?"פעיל":"לא נוצר")+'</span></div><div class="employee-recent"><strong>שיבוצים אחרונים</strong>'+(recent.length?recent.map(a=>'<div><span>'+esc(niceDate(a.shift_date,{weekday:"short",day:"numeric",month:"short"}))+' · '+esc(branchLabel(a.branch_id))+'</span><b>'+(a.slot==="off"?"חופש":esc(SLOT_LABEL[a.slot])+" · "+esc(a.start_time)+"–"+esc(a.end_time))+'</b></div>').join(""):'<small>אין שיבוצים בתקופה האחרונה.</small>')+'</div></details>';
    return '<article class="employee-card employee-card-edit"><div class="employee-card-main"><strong>'+esc(e.name)+'</strong><span class="employee-branches">'+esc(branchNames)+'</span><div class="employee-phone-edit"><label>טלפון נייד<input type="tel" inputmode="tel" autocomplete="tel" placeholder="050-0000000" data-employee-phone="'+esc(e.id)+'" value="'+esc(e.phone||"")+'"></label><button type="button" class="mini-btn saveEmployeePhone" data-id="'+esc(e.id)+'">שמירת טלפון</button></div>'+profile+'</div><div class="employee-actions"><button type="button" class="mini-btn linkEmployee" data-id="'+esc(e.id)+'">קישור עובד</button>'+(activeLink?'<button type="button" class="mini-btn danger revokeEmployee" data-id="'+esc(e.id)+'">ביטול קישור</button>':"")+branchRemoval+(state.user.role==="owner"?'<button type="button" class="mini-btn danger deleteEmployee" data-id="'+esc(e.id)+'">מחיקה מלאה מהרשת</button>':"")+'</div></article>';
  }).join(""):query?'<div class="empty-state">לא נמצאו עובדים שתואמים לחיפוש.</div>':'<div class="empty-state">עדיין לא נוספו עובדים לסניף הזה.</div>';
  document.querySelectorAll(".linkEmployee").forEach(b=>b.onclick=()=>makeEmployeeLink(b.dataset.id));
  document.querySelectorAll(".revokeEmployee").forEach(b=>b.onclick=()=>revokeEmployeeLink(b.dataset.id));
  document.querySelectorAll(".saveEmployeePhone").forEach(b=>b.onclick=()=>updateEmployeePhone(b.dataset.id));
  document.querySelectorAll(".removeEmployeeBranch").forEach(b=>b.onclick=()=>removeEmployeeFromBranch(b.dataset.id,b.dataset.branch));
  document.querySelectorAll(".deleteEmployee").forEach(b=>b.onclick=()=>deactivateEmployee(b.dataset.id));
}

function renderSchedule(){
  renderWeeklyMatrix();
  if(state.user?.role==="owner"&&!state.branch){
    $("schedule").innerHTML=renderBranchPicker();
    $("schedule").querySelectorAll("[data-open-branch]").forEach(btn=>btn.onclick=()=>selectManagerBranch(btn.dataset.openBranch));
    return;
  }
  const days=Array.from({length:7},(_,i)=>addDays(state.weekStart,i));
  const branches=state.branch?[state.branch]:state.branches.map(b=>b.id);
  $("schedule").innerHTML=days.map(date=>{
    const dayAssignments=state.assignments.filter(a=>a.shift_date===date&&branches.includes(a.branch_id));
    const noteRows=state.dayNotes.filter(n=>n.note_date===date&&branches.includes(n.branch_id));
    const cards=dayAssignments.map(a=>{
      const time=a.slot==="off"?"יום חופש":timeText(a.start_time,a.end_time);
      return '<article class="shift-card shift-'+esc(a.slot)+'"><div class="shift-card-top"><span class="slot-label">'+esc(SLOT_LABEL[a.slot]||a.slot)+'</span><span class="shift-time">'+time+'</span></div><strong>'+esc(a.employee_name)+'</strong>'+(branches.length>1?'<small>'+esc(a.branch_name)+'</small>':"")+(a.notes?'<p>'+esc(a.notes)+'</p>':"")+'<div class="shift-card-actions"><button class="mini-btn editAssignment" data-id="'+esc(a.id)+'">עריכה</button><button class="mini-btn danger deleteAssignment" data-id="'+esc(a.id)+'" data-version="'+esc(a.version)+'">מחיקה</button></div></article>';
    }).join("");
    const notes=noteRows.map(n=>'<div class="day-note-line"><b>'+esc(branchLabel(n.branch_id))+':</b> '+esc(n.text)+'</div>').join("");
    return '<details class="day-card"><summary class="day-card-heading"><div><strong>'+esc(DAY_LABEL[parseDate(date).getDay()])+'</strong><span>'+esc(niceDate(date,{day:"numeric",month:"long"}))+'</span></div><span class="day-card-meta"><span class="day-count">'+dayAssignments.length+' משמרות</span><span class="day-toggle" aria-hidden="true">＋</span></span></summary>'+(notes?'<div class="day-note">'+notes+'</div>':"")+'<div class="day-shifts">'+(cards||'<div class="empty-day">אין שיבוצים ליום זה</div>')+'</div></details>';
  }).join("");
  document.querySelectorAll(".editAssignment").forEach(b=>b.onclick=()=>openEdit(b.dataset.id));
  document.querySelectorAll(".deleteAssignment").forEach(b=>b.onclick=()=>deleteAssignment(b.dataset.id,Number(b.dataset.version)));
  const targetBranch=$("assignmentBranch").value||currentBranch()?.id;
  $("assignmentDate").value=state.weekStart;
  $("noteDate").value=state.weekStart;
  if(targetBranch){const def=timeDefaults(state.weekStart,$("assignmentSlot").value,targetBranch);$("assignmentStart").value=def.start;$("assignmentEnd").value=def.end}
}
function computeWarnings(){
  const warnings=[],current=state.assignments.filter(a=>a.shift_date>=state.weekStart&&a.shift_date<=addDays(state.weekStart,6)&&a.slot!=="off"),weekEnd=addDays(state.weekStart,6);
  const byEmployee={};
  current.forEach(a=>{if(!byEmployee[a.employee_id])byEmployee[a.employee_id]=[];byEmployee[a.employee_id].push(a)});
  Object.keys(byEmployee).forEach(id=>{
    const rows=byEmployee[id],name=rows[0].employee_name;
    const total=rows.reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
    if(total>48)warnings.push({kind:"hours",text:name+" שובץ/ה ל-"+total.toFixed(1)+" שעות השבוע (מעל 48 שעות)."});
    rows.forEach(a=>{
      const daily=hoursBetween(a.start_time,a.end_time);
      if(daily>12)warnings.push({kind:"daily-hours",text:name+" שובץ/ה ליום עבודה של "+daily.toFixed(1)+" שעות בתאריך "+niceDate(a.shift_date)+"."});
    });
  });
  current.forEach(a=>{
    if(state.availability.some(v=>v.employee_id===a.employee_id&&v.available_date===a.shift_date))
      warnings.push({kind:"availability",text:a.employee_name+" שובץ/ה ביום שסומן כאילוץ ("+niceDate(a.shift_date)+")."});
  });
  const allDays=state.assignments.filter(a=>a.slot!=="off");
  const byPerson={};
  allDays.forEach(a=>{if(!byPerson[a.employee_id])byPerson[a.employee_id]=[];byPerson[a.employee_id].push(a)});
  const toMinutes=time=>{const parts=String(time||"00:00").split(":").map(Number);return (parts[0]||0)*60+(parts[1]||0)};
  const stamp=(date,time)=>Math.floor(Date.parse(date+"T00:00:00")/60000)+toMinutes(time);
  Object.values(byPerson).forEach(rows=>{
    rows.sort((a,b)=>a.shift_date.localeCompare(b.shift_date)||a.start_time.localeCompare(b.start_time));
    for(let i=0;i<rows.length-1;i++){
      const first=rows[i],next=rows[i+1];
      const firstStart=stamp(first.shift_date,first.start_time);
      let firstEnd=stamp(first.shift_date,first.end_time);
      if(firstEnd<=firstStart)firstEnd+=1440;
      const nextStart=stamp(next.shift_date,next.start_time);
      const relevant=(first.shift_date>=state.weekStart&&first.shift_date<=weekEnd)||(next.shift_date>=state.weekStart&&next.shift_date<=weekEnd);
      if(!relevant)continue;
      const gap=nextStart-firstEnd;
      if(gap<0){
        warnings.push({kind:"overlap",text:first.employee_name+" שובץ/ה למשמרות חופפות: "+branchLabel(first.branch_id)+" ו-"+branchLabel(next.branch_id)+", בתאריך "+niceDate(next.shift_date)+"."});
      }else if(gap<480){
        const hours=Math.floor(gap/60),mins=gap%60;
        const rest=hours+(mins?mins/60:0);
        warnings.push({kind:"rest",text:first.employee_name+" קיבל/ה רק "+rest.toFixed(1)+" שעות מנוחה בין המשמרות של "+niceDate(first.shift_date)+" ו-"+niceDate(next.shift_date)+" (נדרשות 8 שעות לפחות לבדיקה)."});
      }
    }
  });
  const workDays={};
  allDays.forEach(a=>{if(!workDays[a.employee_id])workDays[a.employee_id]={name:a.employee_name,days:new Set()};workDays[a.employee_id].days.add(a.shift_date)});
  Object.values(workDays).forEach(emp=>{
    const sorted=[...emp.days].sort();let run=0,previous="";
    sorted.forEach(d=>{run=previous&&addDays(previous,1)===d?run+1:1;previous=d;if(run>6&&d>=state.weekStart&&d<=weekEnd)warnings.push({kind:"streak",text:emp.name+" עובד/ת יותר מ-6 ימים ברצף."})});
  });
  const targets=state.branch?[state.branch]:state.branches.map(b=>b.id);
  for(let i=0;i<7;i++){
    const date=addDays(state.weekStart,i),weekday=parseDate(date).getDay();
    for(const branchId of targets){
      const defs=state.defaults.filter(x=>x.branch_id===branchId&&Number(x.weekday)===weekday);
      defs.forEach(def=>{
        const count=state.assignments.filter(a=>a.branch_id===branchId&&a.shift_date===date&&a.slot===def.slot).length;
        if(count<1)warnings.push({kind:"understaffed",text:branchLabel(branchId)+" · "+niceDate(date)+" · חסר שיבוץ ל"+SLOT_LABEL[def.slot]+"."});
      });
    }
  }
  state.confirmations.filter(c=>c.week_start===state.weekStart&&c.status==="constraint"&&(!state.branch||state.employees.some(e=>e.id===c.employee_id))).forEach(c=>warnings.push({kind:"constraint",text:c.employee_name+" שלח/ה אילוץ: "+(c.note||"ללא פירוט")}));
  return warnings;
}
function renderWarnings(){
  const warnings=computeWarnings();$("metricAlerts").textContent=warnings.length;
  const alertsCount=$("alertsCount");if(alertsCount)alertsCount.textContent=warnings.length;
  const navAlertsCount=$("navAlertsCount");if(navAlertsCount)navAlertsCount.textContent=warnings.length;
  $("alertsList").innerHTML=warnings.length?warnings.map(w=>'<div class="alert-row"><span class="alert-icon">!</span><span>'+esc(w.text)+'</span></div>').join(""):'<div class="success-state">✓ אין התראות פתוחות בשבוע הנבחר.</div>';
  const rows=weekAssignments(),ids=new Set(rows.map(a=>a.employee_id)),hours=rows.reduce((s,a)=>s+hoursBetween(a.start_time,a.end_time),0);
  $("metricShifts").textContent=rows.length;$("metricPeople").textContent=ids.size;$("metricHours").textContent=hours.toFixed(1);
}

function renderDashboard(){
  const today=localDate(new Date()),weekEnd=addDays(state.weekStart,6),employees=state.employees.filter(e=>e.active!==false);
  const todayShifts=state.assignments.filter(a=>a.shift_date===today&&a.slot!=="off"&&(!state.branch||a.branch_id===state.branch));
  const confirmed=new Set(state.confirmations.filter(c=>c.week_start===state.weekStart&&c.status==="confirmed").map(c=>c.employee_id));
  const pendingConfirm=employees.filter(e=>!confirmed.has(e.id)).length;
  const pendingLeave=state.leaveRequests.filter(r=>r.status==="pending").length;
  const warnings=computeWarnings();
  $("dashboardGreeting").textContent="שלום "+(state.user?.name||"")+" · תמונת מצב";
  $("dashboardSubheading").textContent="שבוע "+niceDate(state.weekStart,{day:"numeric",month:"long"})+" עד "+niceDate(weekEnd,{day:"numeric",month:"long"})+" · "+(state.branch?branchLabel(state.branch):"כל הסניפים");
  $("dashboardDate").textContent=niceDate(today,{weekday:"long",day:"numeric",month:"long"});
  const cards=[{label:"משמרות היום",value:todayShifts.length,note:"שיבוצים להיום",icon:"◷"},{label:"אישורים חסרים",value:pendingConfirm,note:"עובדים שטרם אישרו",icon:"✓"},{label:"בקשות חופשה",value:pendingLeave,note:"ממתינות להחלטת מנהל",icon:"⌂"}];
  $("dashboardCards").innerHTML=cards.map(c=>'<article class="dashboard-stat"><span class="dashboard-stat-icon">'+c.icon+'</span><div><small>'+c.label+'</small><strong>'+c.value+'</strong><span>'+c.note+'</span></div></article>').join("");
  const actions=[];
  if(warnings.length)actions.push({tone:"warning",title:warnings.length+" התראות שיבוץ",text:"בדיקת שעות, זמינות וכיסוי משמרות",target:"alertsList",button:"פתיחת התראות"});
  if(pendingConfirm)actions.push({tone:"neutral",title:pendingConfirm+" עובדים טרם אישרו",text:"מעקב אחרי אישורי הסידור השבועי",target:"confirmationsList",button:"מעקב אישורים"});
  if(pendingLeave)actions.push({tone:"warning",title:pendingLeave+" בקשות חופשה ממתינות",text:"נדרשת החלטת מנהל",target:"leaveRequestsList",button:"טיפול בבקשות"});
  if(!actions.length)actions.push({tone:"success",title:"הכול מעודכן",text:"אין כרגע פעולות דחופות במרכז הבקרה.",target:"schedule",button:"צפייה בסידור"});
  $("dashboardActions").innerHTML=actions.map(a=>'<article class="dashboard-action '+a.tone+'"><span class="dashboard-action-mark"></span><div><strong>'+esc(a.title)+'</strong><small>'+esc(a.text)+'</small></div><button type="button" class="mini-btn dashboard-jump" data-target="'+esc(a.target)+'">'+esc(a.button)+'</button></article>').join("");
  const branchIds=state.branch?[state.branch]:state.branches.map(b=>b.id);
  $("dashboardBranches").innerHTML=branchIds.map(id=>{
    const rows=state.assignments.filter(a=>a.branch_id===id&&a.shift_date>=state.weekStart&&a.shift_date<=weekEnd),working=rows.filter(a=>a.slot!=="off");
    const hours=working.reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0),people=new Set(working.map(a=>a.employee_id)).size;
    return '<div class="dashboard-branch-row"><div><strong>'+esc(branchLabel(id))+'</strong><small>'+people+' עובדים משובצים</small></div><div><b>'+working.length+'</b><small>משמרות</small></div><div><b>'+hours.toFixed(1)+'</b><small>שעות</small></div></div>';
  }).join("")||'<div class="empty-state">אין סניפים להצגה.</div>';
  document.querySelectorAll(".dashboard-jump").forEach(btn=>btn.onclick=()=>{const target=$(btn.dataset.target);if(!target)return;const accordion=target.closest("details");if(accordion)accordion.open=true;target.scrollIntoView({behavior:"smooth",block:"center"});});
}
function formatClock(value){
  if(!value)return "—";
  const date=new Date(String(value).replace(" ","T")+"Z");
  return date.toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"});
}
function renderLeaveRequests(){
  const rows=state.leaveRequests||[];
  $("leaveRequestsList").innerHTML=rows.length?rows.map(r=>{
    const pending=r.status==="pending",status=r.status==="approved"?"אושרה":r.status==="rejected"?"נדחתה":"ממתינה";
    return '<article class="manager-request"><div class="manager-request-head"><strong>'+esc(r.employee_name)+'</strong><span class="status status-'+esc(r.status)+'">'+status+'</span></div><p>'+esc(r.branch_name)+' · '+esc(niceDate(r.start_date,{day:"numeric",month:"short"}))+' – '+esc(niceDate(r.end_date,{day:"numeric",month:"short",year:"numeric"}))+'</p><p>'+esc(r.reason)+'</p>'+(r.manager_note?'<small>הערת מנהל: '+esc(r.manager_note)+'</small>':"")+(pending?'<div class="manager-request-actions"><button type="button" class="mini-btn approveLeave" data-id="'+esc(r.id)+'">אישור חופשה</button><button type="button" class="mini-btn danger rejectLeave" data-id="'+esc(r.id)+'">דחייה</button></div>':"")+'</article>';
  }).join(""):'<div class="empty-state">אין בקשות חופשה בטווח הנבחר.</div>';
  document.querySelectorAll(".approveLeave").forEach(b=>b.onclick=()=>reviewLeave(b.dataset.id,"approved"));
  document.querySelectorAll(".rejectLeave").forEach(b=>b.onclick=()=>reviewLeave(b.dataset.id,"rejected"));
}
async function reviewLeave(id,status){
  const note=prompt(status==="approved"?"הערת מנהל (לא חובה):":"סיבת הדחייה (לא חובה):")||"";
  try{await api({action:"reviewLeaveRequest",id,status,note});await loadData()}catch(e){alert(e.message)}
}
async function verifyAttendance(id,status){
  try{await api({action:"verifyAttendance",id,status});await loadData()}catch(e){alert(e.message)}
}

function renderConfirmations(){
  const rows=state.employees.filter(e=>e.active!==false);
  $("confirmationsList").innerHTML=rows.length?rows.map(e=>{
    const c=state.confirmations.find(x=>x.employee_id===e.id&&x.week_start===state.weekStart);
    const status=c?.status||"not_sent",label=status==="confirmed"?"אישר":status==="constraint"?"יש אילוץ":status==="sent"?"נשלח":"לא נשלח";
    return '<div class="confirm-row"><div><strong>'+esc(e.name)+'</strong><small>'+(c?.note?esc(c.note):"סטטוס: "+label)+'</small></div><span class="status status-'+status+'">'+label+'</span></div>';
  }).join(""):'<div class="empty-state">אין עובדים ברשימה.</div>';
}
function renderAudit(){
  $("auditList").innerHTML=state.audit.length?state.audit.slice(0,15).map(a=>{
    const dt=a.created_at?new Date(a.created_at.replace(" ","T")+"Z").toLocaleString("he-IL"):"";
    const actor=a.actor_type==="employee"?"עובד":"מנהל";
    const label=a.action==="assignment.create"?"נוספה משמרת":a.action==="assignment.update"?"עודכנה משמרת":a.action==="assignment.delete"?"נמחקה משמרת":a.action==="assignment.copy"?"הועתקה משמרת":a.action==="employee.create"?"נוסף עובד":a.action==="confirmation.confirmed"?"עובד אישר":a.action==="confirmation.constraint"?"נרשם אילוץ":a.action==="assignment.undo"?"בוטל שינוי":a.action;
    return '<div class="audit-row"><span class="audit-dot"></span><div><strong>'+esc(label)+'</strong><small>'+esc(a.actor_name||actor)+' · '+esc(dt)+'</small></div></div>';
  }).join(""):'<div class="empty-state">אין עדיין שינויים מתועדים.</div>';
}
async function loadManagers(){
  const d=await auth({action:"listManagers"}),by={};
  (d.managers||[]).forEach(m=>{if(!by[m.id])by[m.id]={...m,branches:[]};if(m.branch_name)by[m.id].branches.push(m.branch_name)});
  $("managerList").innerHTML=Object.values(by).length?Object.values(by).map(m=>'<div class="manager-row"><strong>'+esc(m.name)+'</strong><small>'+esc(m.email)+'</small><span>'+esc(m.branches.join(" · "))+'</span></div>').join(""):'<div class="empty-state">עדיין לא נוצרו מנהלי סניפים.</div>';
}
function openEdit(id){
  const a=state.assignments.find(x=>x.id===id);if(!a)return;
  $("editId").value=a.id;$("editVersion").value=a.version;$("editBranch").value=a.branch_id;$("editEmployee").value=a.employee_id;$("editDate").value=a.shift_date;
  $("editSlot").value=a.slot;$("editStart").value=a.start_time;$("editEnd").value=a.end_time;$("editNotes").value=a.notes||"";
  $("editTimes").hidden=a.slot==="off";$("editModal").hidden=false;setError("editError","");
}
async function deleteAssignment(id,version){
  if(!confirm("למחוק את המשמרת? הפעולה תישמר בהיסטוריית השינויים."))return;
  try{await api({action:"deleteAssignment",id,version});await loadData()}catch(e){alert(e.message);await loadData().catch(()=>{})}
}
async function makeEmployeeLink(id){
  const e=state.employees.find(x=>x.id===id);if(!e)return;
  try{
    const d=await api({action:"createEmployeeLink",employeeId:id});state.currentEmployee=e;state.currentLink=d;
    $("linkEmployeeName").textContent="קישור אישי עבור "+e.name;$("employeeLinkUrl").value=d.url;
    $("linkModal").hidden=false;await loadData();
  }catch(err){alert(err.message)}
}
async function revokeEmployeeLink(id){
  if(!confirm("לבטל את הקישור האישי? העובד יאבד גישה מיד."))return;
  try{await api({action:"revokeEmployeeLink",employeeId:id});await loadData();alert("הקישור בוטל.")}catch(e){alert(e.message)}
}
async function updateEmployeePhone(id){
  const field=[...document.querySelectorAll("[data-employee-phone]")].find(x=>x.dataset.employeePhone===id);
  if(!field)return;
  try{
    await api({action:"updateEmployeePhone",employeeId:id,phone:field.value});
    await loadData();
    alert("מספר הטלפון נשמר בהצלחה.");
  }catch(e){alert(e.message)}
}
async function removeEmployeeFromBranch(id,branchId){
  const employee=state.employees.find(x=>x.id===id);if(!employee)return;
  const branch=branchLabel(branchId);
  if(!confirm("להסיר את "+employee.name+" מסניף "+branch+"? השיבוצים והדוחות ההיסטוריים יישמרו. אם זה הסניף האחרון שלו, הקישור האישי יבוטל."))return;
  try{
    const result=await api({action:"removeEmployeeFromBranch",employeeId:id,branchId});
    await loadData();
    alert(result.archived?"העובד הוסר מכל הסניפים. הקישור האישי בוטל וההיסטוריה נשמרה.":"העובד הוסר מהסניף. הוא נשאר פעיל בסניפים האחרים.");
  }catch(e){alert(e.message)}
}
async function deactivateEmployee(id){
  const e=state.employees.find(x=>x.id===id);if(!e)return;
  if(!confirm("להסיר את "+e.name+" מרשימת העובדים? הקישור האישי יבוטל. שיבוצים והיסטוריה קיימים יישמרו."))return;
  try{await api({action:"deactivateEmployee",employeeId:id});await loadData();alert("העובד הוסר מהרשימה. ההיסטוריה נשמרה.")}catch(x){alert(x.message)}
}
function employeeMessage(){
  const name=state.currentEmployee?.name||"";
  const start=niceDate(state.weekStart,{day:"numeric",month:"long"});
  const end=niceDate(addDays(state.weekStart,6),{day:"numeric",month:"long",year:"numeric"});
  const branchText=state.branch?branchLabel(state.branch):"הסניף שלך";
  return "שלום "+name+" 👋\nסידור המשמרות לשבוע "+start+" עד "+end+" מוכן.\nלצפייה במשמרות ולאישור הסידור, היכנס/י לקישור האישי שלך:\n"+(state.currentLink?.url||"")+"\n\nקליית בראשית · "+branchText;
}
async function markEmployeeSent(){
  const week=state.weekStart,branches=state.currentEmployee?.branches||[];
  const b=branches.some(x=>x.id===state.branch)?state.branch:(branches[0]?.id);
  if(b)try{await api({action:"markSent",employeeId:state.currentEmployee.id,weekStart:week,branchId:b});const old=state.confirmations.find(x=>x.employee_id===state.currentEmployee.id&&x.week_start===week);if(old)old.status=old.status==="confirmed"?"confirmed":"sent";else state.confirmations.push({employee_id:state.currentEmployee.id,employee_name:state.currentEmployee.name,week_start:week,status:"sent",note:""});renderConfirmations()}catch{}
}

function pushBase64UrlToBytes(value){
  const padding="=".repeat((4-value.length%4)%4);
  const base64=(value+padding).replace(/-/g,"+").replace(/_/g,"/");
  const raw=atob(base64);
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function refreshPushButton(){
  const btn=$("pushEnableBtn");
  if(!btn||!state.user)return;
  btn.hidden=false;
  if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){
    btn.textContent="התראות לא נתמכות";
    btn.disabled=true;
    btn.title="יש לפתוח את האתר כאפליקציה ממסך הבית במכשיר נתמך.";
    return;
  }
  if(Notification.permission==="denied"){
    btn.textContent="ההתראות חסומות";
    btn.disabled=true;
    btn.title="יש לאפשר התראות בהגדרות המכשיר.";
    return;
  }
  try{
    await navigator.serviceWorker.register("/sw.js");
    const registration=await navigator.serviceWorker.ready;
    const subscription=await registration.pushManager.getSubscription();
    btn.textContent=subscription?"התראות פעילות":"הפעלת התראות";
    btn.disabled=false;
    btn.title=subscription?"ההתראות פעילות במכשיר הזה.":"לחץ כדי לקבל התראה כשעובד מאשר משמרת.";
  }catch{
    btn.textContent="הפעלת התראות";
    btn.disabled=false;
    btn.title="לחץ להפעלת התראות.";
  }
}
async function enablePushNotifications(){
  const btn=$("pushEnableBtn");
  if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){
    alert("ההתראות אינן נתמכות בדפדפן הזה. באייפון יש לפתוח את האתר מהאייקון במסך הבית.");
    return;
  }
  if(Notification.permission==="denied"){
    alert("ההתראות חסומות בהגדרות המכשיר. יש לאפשר התראות עבור בראשית דרך הגדרות iPhone.");
    return;
  }
  const oldText=btn.textContent;
  btn.disabled=true;
  btn.textContent="מפעיל התראות...";
  try{
    const permission=await Notification.requestPermission();
    if(permission!=="granted")throw new Error("לא אושרה הרשאה לקבלת התראות.");
    await navigator.serviceWorker.register("/sw.js");
    const registration=await navigator.serviceWorker.ready;
    const keyResponse=await fetch("/api/push",{cache:"no-store"});
    const keyData=await keyResponse.json().catch(()=>({}));
    if(!keyResponse.ok||!keyData.publicKey)throw new Error(keyData.error||"לא ניתן להכין את שירות ההתראות.");
    let subscription=await registration.pushManager.getSubscription();
    if(!subscription){
      subscription=await registration.pushManager.subscribe({
        userVisibleOnly:true,
        applicationServerKey:pushBase64UrlToBytes(keyData.publicKey)
      });
    }
    await request("/api/push",{action:"subscribe",subscription:subscription.toJSON()});
    btn.textContent="התראות פעילות";
    btn.title="ההתראות פעילות במכשיר הזה.";
    alert("ההתראות הופעלו בהצלחה במכשיר הזה.");
  }catch(error){
    btn.textContent=oldText;
    alert(error?.message||"הפעלת ההתראות נכשלה. נסה שוב.");
  }finally{
    btn.disabled=false;
  }
}

function fillEmployeeFromContact(name,phone){
  if(name)$("employeeName").value=String(name).trim().slice(0,100);
  if(phone)$("employeePhone").value=String(phone).replace(/^tel:/i,"").trim().slice(0,30);
  $("employeeName").focus();
}
function applyEmployeeContactFromUrl(){
  const params=new URLSearchParams(location.search);
  if(params.get("bereshitContact")!=="1")return;
  const name=params.get("name")||"",phone=params.get("phone")||"";
  history.replaceState(null,"",location.pathname+location.hash);
  if(!name&&!phone)return;
  fillEmployeeFromContact(name,phone);
  $("employeeError").textContent="פרטי איש הקשר נטענו. בדוק אותם ולחץ על הוספת עובד.";
  const form=$("employeeForm"),section=form?.closest("details");
  if(section)section.open=true;
  form?.scrollIntoView({behavior:"smooth",block:"center"});
}
async function pickEmployeeContact(){
  const contactsApi=navigator.contacts;
  if(contactsApi&&typeof contactsApi.select==="function"){
    try{const available=typeof contactsApi.getProperties==="function"?await contactsApi.getProperties():["name","tel"];const properties=["name","tel"].filter(property=>available.includes(property));const contacts=await contactsApi.select(properties.length?properties:["name","tel"],{multiple:false});const contact=contacts?.[0];if(!contact)return;const name=Array.isArray(contact.name)?contact.name[0]:"";const phone=Array.isArray(contact.tel)?contact.tel[0]:"";if(!name&&!phone)throw new Error("באיש הקשר שנבחר לא מופיעים שם או מספר טלפון.");fillEmployeeFromContact(name,phone);$("employeeError").textContent="פרטי איש הקשר נטענו. בדוק אותם ולחץ על הוספת עובד.";return;}
    catch(error){if(error?.name==="AbortError")return;alert(error?.message||"לא ניתן לפתוח את אנשי הקשר.");return;}
  }
  const shortcutUrl="shortcuts://run-shortcut?name="+encodeURIComponent("בחירת עובד בראשית");
  location.href=shortcutUrl;
}
function attachEvents(){
  $("loginForm").onsubmit=async e=>{e.preventDefault();setError("loginError","");try{const d=await auth({action:"login",email:$("loginEmail").value,password:$("loginPassword").value});state.user=d.user;await afterLogin()}catch(x){setError("loginError",x.message)}};
  $("setupForm").onsubmit=async e=>{e.preventDefault();setError("setupError","");try{const d=await auth({action:"setup",setupSecret:$("setupSecret").value,name:$("ownerName").value,email:$("ownerEmail").value,password:$("ownerPassword").value});state.user=d.user;await afterLogin()}catch(x){setError("setupError",x.message)}};
  $("changePasswordForm").onsubmit=async e=>{e.preventDefault();setError("passwordError","");if($("newPassword").value!==$("confirmPassword").value){setError("passwordError","הסיסמאות החדשות אינן תואמות.");return}try{await auth({action:"changePassword",currentPassword:$("currentPassword").value,newPassword:$("newPassword").value});state.user.mustChangePassword=false;await loadData();showOnly("appShell")}catch(x){setError("passwordError",x.message)}};
  $("logoutBtn").onclick=async()=>{try{await auth({action:"logout"})}catch{}location.href="/"};
  $("pushEnableBtn").onclick=enablePushNotifications;
  $("refreshBtn").onclick=()=>loadData().catch(e=>alert(e.message));
  $("matrixViewBtn").onclick=()=>{state.scheduleView="table";setScheduleView("table")};
  $("dayViewBtn").onclick=()=>{state.scheduleView="day";setScheduleView("day")};
  $("branchSelect").onchange=()=>{state.branch=$("branchSelect").value;loadData().catch(e=>alert(e.message))};
  $("weekDate").onchange=()=>{state.weekStart=sunday($("weekDate").value);loadData().catch(e=>alert(e.message))};
  $("weekPrevBtn").onclick=()=>{state.weekStart=addDays(state.weekStart,-7);loadData().catch(e=>alert(e.message))};
  $("weekNextBtn").onclick=()=>{state.weekStart=addDays(state.weekStart,7);loadData().catch(e=>alert(e.message))};
  $("weekTodayBtn").onclick=()=>{state.weekStart=sunday(localDate(new Date()));loadData().catch(e=>alert(e.message))};
  document.querySelectorAll(".section-nav a").forEach(link=>link.addEventListener("click",()=>{try{sessionStorage.setItem("bereshitLastSection",link.hash)}catch{}}));
  try{const last=sessionStorage.getItem("bereshitLastSection");if(last&&document.querySelector(last))history.replaceState(null,"",last)}catch{}
  $("assignmentDate").onchange=()=>updateAssignmentDefaults();
  $("assignmentBranch").onchange=()=>updateAssignmentDefaults();
  $("assignmentSlot").onchange=()=>{const off=$("assignmentSlot").value==="off";$("assignmentTimes").hidden=off;if(!off)updateAssignmentDefaults()};
  $("assignmentForm").onsubmit=async e=>{e.preventDefault();setError("assignmentError","");const branchId=$("assignmentBranch").value;if(!branchId){setError("assignmentError","בחר סניף לפני הוספת משמרת.");return}try{await api({action:"addAssignment",branchId:branchId,employeeId:$("assignmentEmployee").value,date:$("assignmentDate").value,slot:$("assignmentSlot").value,startTime:$("assignmentStart").value,endTime:$("assignmentEnd").value,notes:$("assignmentNotes").value});$("assignmentNotes").value="";await loadData()}catch(x){setError("assignmentError",x.message)}};
  $("employeeSearch").oninput=()=>{state.employeeSearch=$("employeeSearch").value;renderEmployees()};
  $("pickContactBtn").onclick=pickEmployeeContact;
  $("employeeForm").onsubmit=async e=>{e.preventDefault();setError("employeeError","");const ids=state.user.role==="owner"?[...document.querySelectorAll('input[name="employeeBranch"]:checked')].map(x=>x.value):state.branches.map(b=>b.id);try{await api({action:"addEmployee",name:$("employeeName").value,phone:$("employeePhone").value,branchIds:ids});$("employeeName").value="";$("employeePhone").value="";await loadData()}catch(x){setError("employeeError",x.message)}};
  $("generateBranchCredentialsBtn").onclick=async()=>{
    setError("credentialsError","");
    if(!confirm("תיווצר סיסמה חדשה וקבועה לחשבון מנהל נפרד בכל אחד מ-14 הסניפים. אם החשבונות כבר קיימים, הסיסמאות שלהם יוחלפו. להמשיך?"))return;
    const btn=$("generateBranchCredentialsBtn");btn.disabled=true;btn.textContent="יוצר חשבונות מאובטחים...";
    try{
      const result=await auth({action:"generateBranchCredentials"});
      state.branchCredentials=result.credentials||[];
      $("branchCredentials").innerHTML='<div class="credentials-warning">שמור את הרשימה עכשיו. הסיסמאות הגלויות לא יישמרו שוב במערכת.</div>'+state.branchCredentials.map(item=>'<article class="credential-row"><strong>'+esc(item.branchName)+'</strong><div><small>שם משתמש</small><code>'+esc(item.username)+'</code></div><div><small>סיסמה קבועה</small><code>'+esc(item.password)+'</code></div></article>').join("");
      $("branchCredentials").hidden=false;$("copyBranchCredentialsBtn").hidden=false;
      btn.textContent="הפקת סיסמאות מחדש לכל הסניפים";
    }catch(err){setError("credentialsError",err.message);btn.textContent="נסה שוב להפיק סיסמאות"}
    finally{btn.disabled=false}
  };
  $("copyBranchCredentialsBtn").onclick=async()=>{
    const rows=state.branchCredentials||[];
    const text="קליית בראשית - פרטי כניסה למנהלי סניפים\n\n"+rows.map(x=>x.branchName+"\nשם משתמש: "+x.username+"\nסיסמה: "+x.password).join("\n\n");
    try{await navigator.clipboard.writeText(text);alert("רשימת שמות המשתמש והסיסמאות הועתקה. שמור אותה במקום מאובטח.")}catch{setError("credentialsError","ההעתקה האוטומטית נכשלה. סמן והעתק את הפרטים מהמסך.")}
  };
  $("managerForm").onsubmit=async e=>{e.preventDefault();setError("managerError","");const branchIds=[...document.querySelectorAll('input[name="managerBranch"]:checked')].map(x=>x.value);try{await auth({action:"createManager",name:$("managerName").value,email:$("managerEmail").value,password:$("managerPassword").value,branchIds});$("managerName").value="";$("managerEmail").value="";$("managerPassword").value="";document.querySelectorAll('input[name="managerBranch"]').forEach(x=>x.checked=false);await loadManagers()}catch(x){setError("managerError",x.message)}};
  $("editSlot").onchange=()=>{$("editTimes").hidden=$("editSlot").value==="off";if(!$("editTimes").hidden){const def=timeDefaults($("editDate").value,$("editSlot").value,$("editBranch").value);$("editStart").value=def.start;$("editEnd").value=def.end}};
  $("editForm").onsubmit=async e=>{e.preventDefault();setError("editError","");const branch=currentBranch();try{await api({action:"updateAssignment",id:$("editId").value,version:Number($("editVersion").value),employeeId:$("editEmployee").value,date:$("editDate").value,slot:$("editSlot").value,startTime:$("editStart").value,endTime:$("editEnd").value,notes:$("editNotes").value,branchId:$("editBranch").value});$("editModal").hidden=true;await loadData()}catch(x){setError("editError",x.message)}};
  $("closeEditBtn").onclick=()=>$("editModal").hidden=true;
  $("closeLinkBtn").onclick=()=>$("linkModal").hidden=true;
  $("copyLinkBtn").onclick=async()=>{try{await navigator.clipboard.writeText($("employeeLinkUrl").value);alert("הקישור הועתק.")}catch{ $("employeeLinkUrl").select();document.execCommand("copy");alert("הקישור הועתק.")}};
  $("sendWhatsAppBtn").onclick=async()=>{
    const phone=state.currentEmployee?.phone||"";
    if(!phone){alert("לא הוגדר לעובד מספר טלפון. אפשר לשמור מספר בכרטיס העובד ולנסות שוב.");return}
    await markEmployeeSent();
    const href="https://wa.me/"+phone+"?text="+encodeURIComponent(employeeMessage());
    window.open(href,"_blank","noopener");
  };
  $("sendSmsBtn").onclick=async()=>{
    const phone=state.currentEmployee?.phone||"";
    if(!phone){alert("לא הוגדר לעובד מספר טלפון.");return}
    await markEmployeeSent();
    location.href="sms:+"+phone+"?&body="+encodeURIComponent(employeeMessage());
  };
  $("dayNoteForm").onsubmit=async e=>{e.preventDefault();setError("noteError","");const b=$("noteBranch").value;if(!b){setError("noteError","בחר סניף מסוים כדי לשמור הערה.");return}try{await api({action:"setDayNote",branchId:b,date:$("noteDate").value,text:$("noteText").value});$("noteText").value="";await loadData()}catch(x){setError("noteError",x.message)}};
  $("copyWeekBtn").onclick=async()=>{const b=currentBranch();if(!b){alert("בחר סניף מסוים כדי להעתיק שבוע קודם.");return}if(!confirm("להעתיק את השיבוצים מהשבוע הקודם? ימולאו רק משבצות ריקות."))return;try{const d=await api({action:"copyPreviousWeek",branchId:b.id,weekStart:state.weekStart});alert("הועתקו "+d.copied+" משמרות. "+d.skipped+" דולגו כי כבר קיים שיבוץ.");await loadData()}catch(x){alert(x.message)}};
  $("undoBtn").onclick=async()=>{const b=currentBranch();if(!b){alert("בחר סניף מסוים.");return}if(!confirm("לבטל את שינוי השיבוץ האחרון בסניף?"))return;try{await api({action:"undoLast",branchId:b.id});await loadData()}catch(x){alert(x.message)}};
  $("csvBtn").onclick=downloadCsv;
  $("monthCsvBtn").onclick=()=>downloadMonthCsv().catch(e=>alert(e.message));
  $("weeklyHoursPdfBtn").onclick=()=>exportHoursPdf("week");
  $("monthlyHoursPdfBtn").onclick=()=>exportHoursPdf("month");
  $("printBtn").onclick=()=>{
    try{
      preparePrintBoard();
      const board=$("printBoard");
      board.innerHTML='<div class="print-preview-actions"><button type="button" class="btn btn-primary" id="schedulePreviewPrint">🖨️ הדפסה / שמירה כ־PDF</button><button type="button" class="btn btn-ghost" id="schedulePreviewBack">חזרה למערכת</button><span>באייפון: במסך ההדפסה פותחים שיתוף ובוחרים ״שמירה בקבצים״.</span></div>'+board.innerHTML;
      board.hidden=false;
      board.style.display="block";
      document.body.classList.add("schedule-print-preview");
      const printAction=document.getElementById("schedulePreviewPrint");
      printAction.type="button";
      printAction.disabled=false;
      printAction.textContent="📄 יצירת קובץ PDF";
      printAction.addEventListener("click",async(event)=>{
        event.preventDefault();event.stopPropagation();
        printAction.disabled=true;printAction.textContent="מכין PDF...";
        try{
          const file=await createSchedulePdf();
          printAction.textContent="פותח אפשרות שמירה...";
          if(navigator.share&&navigator.canShare&&navigator.canShare({files:[file]})){
            await navigator.share({files:[file],title:"סידור משמרות שבועי"});
          }else{
            const url=URL.createObjectURL(file);
            const link=document.createElement("a");
            link.href=url;link.download=file.name;link.target="_blank";
            document.body.appendChild(link);link.click();link.remove();
            setTimeout(()=>URL.revokeObjectURL(url),60000);
          }
          printAction.textContent="📄 יצירת קובץ PDF";
        }catch(error){
          if(error?.name==="AbortError"){
            printAction.textContent="📄 יצירת קובץ PDF";
          }else{
            printAction.textContent="נסה ליצור PDF שוב";
            alert("יצירת קובץ ה־PDF נכשלה: "+(error?.message||"שגיאה לא ידועה"));
          }
        }finally{printAction.disabled=false}
      });
      document.getElementById("schedulePreviewBack").onclick=closeSchedulePrintPreview;
      window.scrollTo({top:0,behavior:"smooth"});
    }catch(error){
      document.body.classList.remove("print-mode","schedule-print-preview");
      $("printBoard").hidden=true;
      $("printBoard").style.display="";
      alert("לא ניתן להכין את הסידור להדפסה: "+(error?.message||"שגיאה לא ידועה"));
    }
  };
  window.onafterprint=()=>{document.body.classList.remove("print-mode")};
  $("whatsappTextBtn").onclick=async()=>{try{await navigator.clipboard.writeText(makeWeekText());alert("סידור השבוע הועתק. אפשר להדביק בקבוצת הוואטסאפ.")}catch{alert("לא ניתן להעתיק אוטומטית במכשיר הזה.")}};
}
function updateAssignmentDefaults(){
  const off=$("assignmentSlot").value==="off";$("assignmentTimes").hidden=off;if(off)return;
  const date=$("assignmentDate").value||state.weekStart,branchId=$("assignmentBranch").value||currentBranch()?.id,def=timeDefaults(date,$("assignmentSlot").value,branchId);
  $("assignmentStart").value=def.start;$("assignmentEnd").value=def.end;
}
function makeWeekText(){
  const lines=["סידור עבודה · "+(state.branch?branchLabel(state.branch):"כל הסניפים"),"שבוע החל מ-"+niceDate(state.weekStart,{day:"numeric",month:"long",year:"numeric"})];
  for(let i=0;i<7;i++){const date=addDays(state.weekStart,i);const rows=state.assignments.filter(a=>a.shift_date===date&&(state.branch===""||a.branch_id===state.branch));lines.push("",DAY_LABEL[parseDate(date).getDay()]+" "+niceDate(date));rows.forEach(a=>lines.push((state.branch?"":"["+a.branch_name+"] ") + a.employee_name+" · "+(SLOT_LABEL[a.slot]||a.slot)+" "+(a.slot==="off"?"יום חופש":a.start_time+"-"+a.end_time)));if(!rows.length)lines.push("אין שיבוצים")}
  return lines.join("\n");
}
function downloadCsv(){
  const rows=weekAssignments(),map={};
  rows.forEach(a=>{
    const key=a.employee_id+"|"+a.branch_id;
    if(!map[key])map[key]={name:a.employee_name,branch:a.branch_name,hours:0,actual:0,days:new Set(),pending:0};
    map[key].hours+=hoursBetween(a.start_time,a.end_time);map[key].days.add(a.shift_date);
    const record=state.attendance.find(x=>x.assignment_id===a.id);
    if(record?.clock_out)map[key].actual+=actualMinutes(record);else if(record)map[key].pending++;
  });
  const quote=x=>'"'+String(x??"").replace(/"/g,'""')+'"';
  const data=[["שם העובד","סניף","שעות מתוכננות","שעות מאושרות בפועל","פער מול מתוכנן","דיווחים לא מאושרים","ימי עבודה"],...Object.values(map).sort((a,b)=>a.name.localeCompare(b.name,"he")).map(e=>[e.name,e.branch,e.hours.toFixed(2),(e.actual/60).toFixed(2),(e.actual/60-e.hours).toFixed(2),e.pending,e.days.size])];
  const csv="\uFEFF"+data.map(r=>r.map(quote).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="bereshit-weekly-hours-"+state.weekStart+".csv";a.click();URL.revokeObjectURL(url);
}
async function downloadMonthCsv(){
  const month=state.weekStart.slice(0,7),parts=month.split("-").map(Number);
  const from=month+"-01",to=localDate(new Date(parts[0],parts[1],0,12));
  const d=await api({action:"load",branch:state.branch,from,to});
  const groups={};
  (d.assignments||[]).filter(a=>a.slot!=="off"&&(!state.branch||a.branch_id===state.branch)).forEach(a=>{
    const key=a.employee_id+"|"+a.branch_id;
    if(!groups[key])groups[key]={name:a.employee_name,branch:a.branch_name,hours:0,actual:0,days:new Set(),pending:0};
    groups[key].hours+=hoursBetween(a.start_time,a.end_time);groups[key].days.add(a.shift_date);
    const record=(d.attendance||[]).find(x=>x.assignment_id===a.id);
    if(record?.clock_out)groups[key].actual+=actualMinutes(record);else if(record)groups[key].pending++;
  });
  const q=x=>'"'+String(x??"").replace(/"/g,'""')+'"';
  const rows=[["שם העובד","סניף","שעות מתוכננות","שעות בפועל","פער שעות","דיווחים פתוחים","ימי עבודה"],...Object.values(groups).sort((a,b)=>a.name.localeCompare(b.name,"he")).map(x=>[x.name,x.branch,x.hours.toFixed(2),(x.actual/60).toFixed(2),(x.actual/60-x.hours).toFixed(2),x.pending,x.days.size])];
  const blob=new Blob(["\\uFEFF"+rows.map(row=>row.map(q).join(",")).join("\\r\\n")],{type:"text/csv;charset=utf-8;"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="bereshit-monthly-hours-"+month+".csv";a.click();URL.revokeObjectURL(url);
}
async function exportHoursPdf(period){
  const isMonth=period==="month";
  const month=state.weekStart.slice(0,7),parts=month.split("-").map(Number);
  const from=isMonth?month+"-01":state.weekStart;
  const to=isMonth?localDate(new Date(parts[0],parts[1],0,12)):addDays(state.weekStart,6);
  const branchId=state.branch;
  const label=isMonth?parseDate(from).toLocaleDateString("he-IL",{month:"long",year:"numeric"}):niceDate(from,{day:"numeric",month:"long",year:"numeric"})+" – "+niceDate(to,{day:"numeric",month:"long",year:"numeric"});
  const board=$("hoursPrintBoard");
  const buttons=document.querySelectorAll("#weeklyHoursPdfBtn,#monthlyHoursPdfBtn");
  buttons.forEach(b=>{b.disabled=true;b.dataset.oldText=b.textContent;b.textContent="מכין דוח...";});
  try{
    const data=await api({action:"load",branch:branchId,from,to});
    const assignments=(data.assignments||[]).filter(a=>a.slot!=="off"&&(!branchId||a.branch_id===branchId)).sort((a,b)=>(a.branch_name||"").localeCompare(b.branch_name||"","he")||(a.shift_date+a.start_time).localeCompare(b.shift_date+b.start_time));
    const attendanceByAssignment=new Map((data.attendance||[]).map(x=>[x.assignment_id,x]));
    const byBranch=new Map();
    let totalMinutes=0,totalActualMinutes=0;
    for(const a of assignments){
      const branch=a.branch_name||"סניף";
      if(!byBranch.has(branch))byBranch.set(branch,new Map());
      const people=byBranch.get(branch);
      if(!people.has(a.employee_id))people.set(a.employee_id,{name:a.employee_name||"ללא שם",rows:[],days:new Set(),minutes:0,actualMinutes:0});
      const person=people.get(a.employee_id);
      const duration=Math.round(hoursBetween(a.start_time,a.end_time)*60);
      const record=attendanceByAssignment.get(a.id);
      const actual=actualMinutes(record);
      person.rows.push(a);person.days.add(a.shift_date);person.minutes+=duration;person.actualMinutes+=actual;
      totalMinutes+=duration;totalActualMinutes+=actual;
    }
    const fmt=m=>(m/60).toFixed(1)+" שעות";
    const employeeCount=[...byBranch.values()].reduce((n,people)=>n+people.size,0);
    const pendingCount=[...attendanceByAssignment.values()].filter(r=>r.clock_out&&r.status!=="approved").length;
    const branchHtml=[...byBranch.entries()].map(([branch,people])=>{
      const branchPeople=[...people.values()].sort((a,b)=>a.name.localeCompare(b.name,"he"));
      const branchAssignments=assignments.filter(a=>(a.branch_name||"סניף")===branch);
      const branchMinutes=branchPeople.reduce((n,p)=>n+p.minutes,0);
      const branchActual=branchPeople.reduce((n,p)=>n+p.actualMinutes,0);
      const summaryRows=branchPeople.map(p=>'<tr><td class="employee-name">'+esc(p.name)+'</td><td>'+p.rows.length+'</td><td>'+p.days.size+'</td><td class="number">'+fmt(p.minutes)+'</td><td class="number">'+fmt(p.actualMinutes)+'</td><td class="number">'+fmt(p.actualMinutes-p.minutes)+'</td></tr>').join("");
      const detailRows=branchPeople.flatMap(p=>p.rows.map(a=>{
        const duration=Math.round(hoursBetween(a.start_time,a.end_time)*60);
        const record=attendanceByAssignment.get(a.id);
        const actual=actualMinutes(record);
        const actualLabel=record?.clock_out&&record.status==="approved"?formatClock(record.clock_in)+"–"+formatClock(record.clock_out):record?.clock_out&&record.status==="needs_review"?"דווח · לבדיקה":record?.clock_out?"דווח · ממתין לאישור":record?.clock_in?"כניסה "+formatClock(record.clock_in)+" · פתוח":"לא דווח";
        return '<tr><td>'+esc(niceDate(a.shift_date,{weekday:"short",day:"numeric",month:"short"}))+'</td><td class="employee-name">'+esc(p.name)+'</td><td>'+esc(SLOT_LABEL[a.slot]||a.slot)+'</td><td class="time"><bdi dir="ltr">'+esc(a.start_time)+'–'+esc(a.end_time)+'</bdi></td><td class="number">'+fmt(duration)+'</td><td>'+esc(actualLabel)+'</td><td class="number">'+(record?.clock_out&&record.status==="approved"?fmt(actual):"—")+'</td></tr>';
      })).join("");
      return '<section class="hours-branch"><div class="hours-branch-head"><div><h2>'+esc(branch)+'</h2><p>'+branchPeople.length+' עובדים · '+branchAssignments.length+' משמרות</p></div><div><strong>'+fmt(branchMinutes)+'</strong><small>מתוכנן</small><strong>'+fmt(branchActual)+'</strong><small>מאושר בפועל</small></div></div><h3>סיכום לפי עובד</h3><table class="hours-summary-table"><thead><tr><th>עובד</th><th>משמרות</th><th>ימי עבודה</th><th>מתוכנן</th><th>מאושר בפועל</th><th>פער</th></tr></thead><tbody>'+summaryRows+'</tbody><tfoot><tr><th>סה״כ סניף</th><td>'+branchAssignments.length+'</td><td>—</td><td>'+fmt(branchMinutes)+'</td><td>'+fmt(branchActual)+'</td><td>'+fmt(branchActual-branchMinutes)+'</td></tr></tfoot></table><h3 class="hours-details-title">פירוט משמרות ונוכחות</h3><table class="hours-details-table"><thead><tr><th>תאריך</th><th>עובד</th><th>סוג</th><th>שעות</th><th>משך מתוכנן</th><th>דיווח נוכחות</th><th>משך מאושר</th></tr></thead><tbody>'+detailRows+'</tbody></table></section>';
    }).join("");
    const summary='<div class="hours-report-summary"><div><small>עובדים</small><strong>'+employeeCount+'</strong></div><div><small>משמרות</small><strong>'+assignments.length+'</strong></div><div><small>שעות מתוכננות</small><strong>'+fmt(totalMinutes)+'</strong></div><div><small>שעות מאושרות בפועל</small><strong>'+fmt(totalActualMinutes)+'</strong></div><div><small>פער</small><strong>'+fmt(totalActualMinutes-totalMinutes)+'</strong></div><div><small>דיווחים ממתינים</small><strong>'+pendingCount+'</strong></div></div>';
    board.innerHTML='<div class="hours-preview-actions"><button type="button" class="btn btn-primary" id="hoursPreviewPrint">🖨️ הדפסה / שמירה כ־PDF</button><button type="button" class="btn btn-ghost" id="hoursPreviewBack">חזרה למערכת</button><span>באייפון: במסך ההדפסה פותחים שיתוף ובוחרים ״שמירה בקבצים״.</span></div><article class="hours-report" dir="rtl"><header class="hours-report-header"><div class="hours-report-brand">בראשית</div><p>קליית בראשית · דוח שעות '+(isMonth?"חודשי":"שבועי")+'</p><h1>'+esc(label)+'</h1><span>'+(branchId?esc(branchLabel(branchId)):"כל הסניפים שהמשתמש מורשה לראות")+'</span></header>'+summary+(assignments.length?branchHtml:'<div class="hours-report-empty">לא נמצאו משמרות בתקופה שנבחרה.</div>')+'<footer class="hours-report-footer">הופק ממערכת ניהול המשמרות של קליית בראשית · '+esc(new Date().toLocaleDateString("he-IL"))+'<br>שעות בפועל נספרות רק לאחר אישור מנהל.</footer></article>';
    board.hidden=false;
    document.body.classList.remove("print-mode");
    document.body.classList.add("hours-print-mode");
    document.getElementById("hoursPreviewPrint").onclick=()=>{try{window.print()}catch(e){alert("לא ניתן לפתוח הדפסה במכשיר הזה: "+e.message)}};
    document.getElementById("hoursPreviewBack").onclick=closeHoursPrintPreview;
    window.scrollTo({top:0,behavior:"smooth"});
  }catch(e){
    alert("לא ניתן להכין את הדוח: "+(e?.message||"שגיאה לא ידועה"));
  }finally{
    buttons.forEach(b=>{b.disabled=false;b.textContent=b.dataset.oldText||b.textContent;delete b.dataset.oldText;});
  }
}
function closeHoursPrintPreview(){
  document.body.classList.remove("hours-print-mode");
  const board=$("hoursPrintBoard");
  if(board){board.hidden=true;board.innerHTML="";}
}

function drawSchedulePdfPage(branch, employees, assignments, days, pageIndex, pageCount){
  const canvas=document.createElement("canvas");
  canvas.width=1684;canvas.height=1190;
  const ctx=canvas.getContext("2d");
  ctx.scale(2,2);
  const W=842,H=595;
  ctx.fillStyle="#fffdf8";ctx.fillRect(0,0,W,H);
  const rtl=(value,x,y,size=10,color="#30271d",weight="400",align="right")=>{
    ctx.save();ctx.direction="rtl";ctx.textAlign=align;ctx.textBaseline="middle";
    ctx.font=weight+" "+size+"px Arial, sans-serif";ctx.fillStyle=color;
    ctx.fillText(String(value??""),x,y,300);ctx.restore();
  };
  const center=(value,x,y,size=9,color="#66563b",weight="500")=>rtl(value,x,y,size,color,weight,"center");
  const right=810,left=32,top=26;
  ctx.fillStyle="#b18a35";ctx.fillRect(left,top,W-left*2,3);
  rtl("קליית בראשית",right,top+27,19,"#30271d","700");
  rtl("COFFEE CHAMPIONS",right,top+44,7,"#9a7830","700");
  rtl("סידור עבודה שבועי · לוח משמרות",left,top+30,14,"#80632c","700","left");
  rtl("שבוע "+niceDate(days[0],{day:"numeric",month:"long",year:"numeric"})+" – "+niceDate(days[6],{day:"numeric",month:"long",year:"numeric"}),left,top+48,9,"#85765f","400","left");
  let y=top+68;
  ctx.fillStyle="#b58c31";ctx.fillRect(left,y,W-left*2,24);
  rtl(branch.name,right-8,y+12,13,"#ffffff","700");
  rtl("עמוד "+(pageIndex+1)+" מתוך "+pageCount,left+8,y+12,8,"#ffffff","600","left");
  y+=24;
  const employeeW=132,hoursW=54,dayW=(W-left*2-employeeW-hoursW)/7;
  const xRight=right;
  const cols=[];
  let x=xRight;
  cols.push({x:x-employeeW,w:employeeW,type:"employee"});x-=employeeW;
  for(let i=0;i<7;i++){cols.push({x:x-dayW,w:dayW,type:"day",index:i});x-=dayW;}
  cols.push({x:x-hoursW,w:hoursW,type:"hours"});
  const headH=31,rowH=Math.min(38,(H-y-75)/Math.max(1,employees.length));
  ctx.fillStyle="#f1ead7";ctx.fillRect(left,y,W-left*2,headH);
  cols.forEach(col=>{
    ctx.strokeStyle="#d9cba9";ctx.lineWidth=0.8;ctx.strokeRect(col.x,y,col.w,headH);
    if(col.type==="employee")center("עובד",col.x+col.w/2,y+headH/2,9,"#665333","700");
    if(col.type==="hours"){center("סה״כ",col.x+col.w/2,y+10,8,"#665333","700");center("שעות",col.x+col.w/2,y+21,8,"#665333","700");}
    if(col.type==="day"){const date=days[col.index];center(DAY_LABEL[parseDate(date).getDay()].replace("יום ",""),col.x+col.w/2,y+10,8,"#665333","700");center(niceDate(date,{day:"numeric",month:"numeric"}),col.x+col.w/2,y+22,8,"#806c4a","500");}
  });
  y+=headH;
  employees.forEach((employee,rowIndex)=>{
    const rowY=y+rowIndex*rowH;
    ctx.fillStyle=rowIndex%2?"#fffdf8":"#fbf7ed";ctx.fillRect(left,rowY,W-left*2,rowH);
    const rows=assignments.filter(a=>a.employee_id===employee.id);
    const hours=rows.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
    cols.forEach(col=>{
      ctx.strokeStyle="#ded2b7";ctx.lineWidth=0.7;ctx.strokeRect(col.x,rowY,col.w,rowH);
      if(col.type==="employee")rtl(employee.name,col.x+col.w-7,rowY+rowH/2,8.5,"#30271d","700");
      else if(col.type==="hours")center(hours.toFixed(1),col.x+col.w/2,rowY+rowH/2,8,"#8a6729","700");
      else{
        const dayRows=rows.filter(a=>a.shift_date===days[col.index]);
        if(!dayRows.length){center("—",col.x+col.w/2,rowY+rowH/2,9,"#b9b09e","400");return}
        dayRows.slice(0,2).forEach((a,j)=>{
          const boxH=Math.min(25,(rowH-4)/dayRows.length),boxY=rowY+2+j*(boxH+1),boxX=col.x+3,boxW=col.w-6;
          ctx.fillStyle=a.slot==="morning"?"#f6e9ae":a.slot==="evening"?"#dce7f6":a.slot==="off"?"#f2eee1":"#e8e1d8";
          ctx.strokeStyle=a.slot==="off"?"#c5b47f":"#e1d2a9";ctx.lineWidth=0.7;
          ctx.beginPath();ctx.roundRect(boxX,boxY,boxW,boxH,4);ctx.fill();ctx.stroke();
          const label=a.slot==="off"?"חופש":SLOT_LABEL[a.slot]||a.slot;
          center(label,col.x+col.w/2,boxY+boxH/2-(a.slot==="off"?0:4),7.5,"#4d412d","700");
          if(a.slot!=="off"&&boxH>=18)center(a.start_time+"–"+a.end_time,col.x+col.w/2,boxY+boxH/2+6,6.5,"#5f5545","500");
        });
      }
    });
  });
  const footerY=Math.min(H-48,y+employees.length*rowH+12);
  ctx.fillStyle="#f3ecd9";ctx.fillRect(left,footerY,W-left*2,24);
  const totalHours=assignments.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
  center("סה״כ עובדים: "+employees.length,left+70,footerY+12,8,"#80632c","700");
  center("סה״כ שעות: "+totalHours.toFixed(1),right-90,footerY+12,8,"#80632c","700");
  rtl("בוקר",right-300,footerY+39,8,"#80632c","600");
  ctx.fillStyle="#f6e9ae";ctx.fillRect(right-330,footerY+34,10,10);
  rtl("ערב",right-220,footerY+39,8,"#54729a","600");
  ctx.fillStyle="#dce7f6";ctx.fillRect(right-250,footerY+34,10,10);
  rtl("חופש",right-140,footerY+39,8,"#80632c","600");
  ctx.fillStyle="#f2eee1";ctx.fillRect(right-170,footerY+34,10,10);
  ctx.strokeStyle="#d9cba9";ctx.beginPath();ctx.moveTo(left,H-25);ctx.lineTo(right,H-25);ctx.stroke();
  rtl("קליית בראשית · הופק ממערכת ניהול המשמרות · "+new Date().toLocaleDateString("he-IL"),right,H-13,7,"#92846c","400");
  return canvas;
}
function buildImagePdf(jpegs){
  const enc=s=>new TextEncoder().encode(s);
  const chunks=[],offsets=[0];let length=0;
  const push=part=>{const bytes=typeof part==="string"?enc(part):part;chunks.push(bytes);length+=bytes.length};
  const object=(id,body)=>{offsets[id]=length;push(id+" 0 obj\n"+body+"\nendobj\n");};
  push("%PDF-1.4\n%âãÏÓ\n");
  object(1,"<< /Type /Catalog /Pages 2 0 R >>");
  const kids=jpegs.map((_,i)=>(3+i*3)+" 0 R").join(" ");
  object(2,"<< /Type /Pages /Kids ["+kids+"] /Count "+jpegs.length+" >>");
  jpegs.forEach((jpeg,i)=>{
    const pageId=3+i*3,imageId=pageId+1,contentId=pageId+2;
    object(pageId,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 "+imageId+" 0 R >> >> /Contents "+contentId+" 0 R >>");
    offsets[imageId]=length;push(imageId+" 0 obj\n<< /Type /XObject /Subtype /Image /Width 1684 /Height 1190 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpeg.length+" >>\nstream\n");push(jpeg);push("\nendstream\nendobj\n");
    const stream="q\n842 0 0 595 0 0 cm\n/Im0 Do\nQ\n";
    object(contentId,"<< /Length "+enc(stream).length+" >>\nstream\n"+stream+"endstream");
  });
  const xref=length;push("xref\n0 "+(offsets.length)+"\n0000000000 65535 f \n");
  for(let i=1;i<offsets.length;i++)push(String(offsets[i]).padStart(10,"0")+" 00000 n \n");
  push("trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF");
  return new Blob(chunks,{type:"application/pdf"});
}
async function createSchedulePdf(){
  const branches=state.branch?state.branches.filter(b=>b.id===state.branch):state.branches;
  const days=Array.from({length:7},(_,i)=>addDays(state.weekStart,i));
  if(!branches.length)throw new Error("לא נבחר סניף להפקת הסידור.");
  const pages=[];
  branches.forEach(branch=>{
    const employees=state.employees.filter(e=>e.active!==false&&(e.branches||[]).some(b=>b.id===branch.id));
    const assignments=state.assignments.filter(a=>a.branch_id===branch.id&&days.includes(a.shift_date));
    const pageSize=12;
    const chunks=[];
    for(let i=0;i<Math.max(1,employees.length);i+=pageSize)chunks.push(employees.slice(i,i+pageSize));
    if(!employees.length)chunks.push([]);
    chunks.forEach(chunk=>pages.push({branch,employees:chunk,assignments,days}));
  });
  const jpegs=[];
  for(let i=0;i<pages.length;i++){
    const p=pages[i],canvas=drawSchedulePdfPage(p.branch,p.employees,p.assignments,p.days,i,pages.length);
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(new Error("יצירת תמונת ה־PDF נכשלה.")),"image/jpeg",0.94));
    jpegs.push(new Uint8Array(await blob.arrayBuffer()));
  }
  const blob=buildImagePdf(jpegs);
  const date=String(state.weekStart||localDate(new Date()));
  return new File([blob],"sidur-mishmarot-"+date+".pdf",{type:"application/pdf"});
}
function closeSchedulePrintPreview(){
  document.body.classList.remove("schedule-print-preview","print-mode");
  const board=$("printBoard");
  if(board){board.hidden=true;board.style.display="";}
}
function preparePrintBoard(){
  const branches=state.branch?state.branches.filter(b=>b.id===state.branch):state.branches;
  const days=Array.from({length:7},(_,i)=>addDays(state.weekStart,i));
  const startLabel=niceDate(state.weekStart,{day:"numeric",month:"long",year:"numeric"});
  const endLabel=niceDate(days[6],{day:"numeric",month:"long",year:"numeric"});
  let html='<header class="print-header"><div class="print-brand">בראשית</div><div class="print-kicker">סידור עבודה שבועי</div><h1>לוח משמרות</h1><p>שבוע '+esc(startLabel)+' – '+esc(endLabel)+'</p></header>';
  html+='<div class="print-branches">';
  branches.forEach((branch,branchIndex)=>{
    const employees=state.employees.filter(e=>e.active!==false&&(e.branches||[]).some(b=>b.id===branch.id));
    const branchAssignments=state.assignments.filter(a=>a.branch_id===branch.id&&days.includes(a.shift_date));
    const total=branchAssignments.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
    html+='<section class="print-branch"><div class="print-branch-head"><h2>'+esc(branch.name)+'</h2><span>'+branchAssignments.length+' משמרות · '+total.toFixed(1)+' שעות</span></div>';
    html+='<table class="print-table"><thead><tr><th class="print-employee-col">עובד</th>';
    days.forEach(date=>html+='<th><strong>'+esc(DAY_LABEL[parseDate(date).getDay()].replace("יום ",""))+'</strong><small>'+esc(niceDate(date,{day:"numeric",month:"numeric"}))+'</small></th>');
    html+='<th class="print-hours-col">סה״כ<br>שעות</th></tr></thead><tbody>';
    employees.forEach(employee=>{
      const rows=branchAssignments.filter(a=>a.employee_id===employee.id);
      const hours=rows.filter(a=>a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
      html+='<tr><th class="print-employee">'+esc(employee.name)+'</th>';
      days.forEach(date=>{
        const dayRows=rows.filter(a=>a.shift_date===date);
        html+='<td class="print-day-cell">';
        if(dayRows.length){
          dayRows.forEach(a=>{
            const slot=a.slot==="morning"?"morning":a.slot==="evening"?"evening":a.slot==="off"?"off":"late";
            const label=SLOT_LABEL[a.slot]||a.slot;
            html+='<div class="print-shift print-'+slot+'">'+(state.branch===""?'<b class="print-shift-branch">'+esc(branch.name)+'</b>':"")+'<strong>'+esc(a.slot==="off"?"חופש":label)+'</strong>'+(a.slot==="off"?"":'<span dir="ltr">'+esc(a.start_time)+'–'+esc(a.end_time)+'</span>')+(a.notes?'<small>'+esc(a.notes)+'</small>':"")+'</div>';
          });
        }else html+='<span class="print-empty">—</span>';
        html+='</td>';
      });
      html+='<td class="print-hours">'+hours.toFixed(1)+'</td></tr>';
    });
    html+='</tbody><tfoot><tr><th>סה״כ עובדים: '+employees.length+'</th>';
    days.forEach(date=>{
      const dayTotal=branchAssignments.filter(a=>a.shift_date===date&&a.slot!=="off").reduce((sum,a)=>sum+hoursBetween(a.start_time,a.end_time),0);
      html+='<td>'+dayTotal.toFixed(1)+' ש׳</td>';
    });
    html+='<th>'+total.toFixed(1)+'</th></tr></tfoot></table>';
    const notes=state.dayNotes.filter(n=>n.branch_id===branch.id&&days.includes(n.note_date));
    if(notes.length)html+='<div class="print-notes"><strong>הערות לשבוע:</strong>'+notes.map(n=>'<p>'+esc(niceDate(n.note_date,{weekday:"short",day:"numeric",month:"numeric"}))+' · '+esc(n.text)+'</p>').join("")+'</div>';
    html+='</section>';
  });
  html+='</div><div class="print-legend"><span><i class="legend-morning"></i> בוקר</span><span><i class="legend-evening"></i> ערב</span><span><i class="legend-late"></i> משמרת מאוחרת</span><span><i class="legend-off"></i> חופש</span></div><footer class="print-footer">קליית בראשית · הופק ממערכת ניהול המשמרות · '+esc(new Date().toLocaleDateString("he-IL"))+'</footer>';
  $("printBoard").innerHTML=html;$("printBoard").hidden=false;
}
async function afterLogin(){
  if(state.user.mustChangePassword){showOnly("passwordShell");return}
  await loadData();showOnly("appShell");startAutoRefresh();
  applyEmployeeContactFromUrl();
}
async function initAuth(){
  const worker=new URLSearchParams(location.search).get("worker");
  if(worker){state.workerToken=worker;await initWorker();return}
  try{
    const r=await fetch("/api/auth",{cache:"no-store"}),d=await r.json();
    if(!r.ok)throw new Error(d.error||"לא ניתן לבדוק את מצב ההתחברות.");
    if(d.authenticated){state.user=d.user;await afterLogin();return}
    showOnly("authShell");
    $("setupForm").hidden=!d.setupRequired;$("loginForm").hidden=!!d.setupRequired;
    $("authTitle").textContent=d.setupRequired?"הקמת חשבון בעלים":"כניסה למערכת";
    $("authSub").textContent=d.setupRequired?"הקמה ראשונית מאובטחת של המערכת":"מערכת ניהול המשמרות של הרשת";
  }catch(e){showOnly("authShell");$("loginForm").hidden=false;setError("loginError","לא ניתן להתחבר לשרת. בדוק שהפריסה הושלמה ושחיבור D1 בשם DB פעיל.")}
}
function renderWorkerSchedule(data){
  state.workerAvailability=data.availability||[];state.workerAttendance=data.attendance||[];state.workerBranches=data.branches||[];state.workerLeaveRequests=data.leaveRequests||[];
  $("workerName").textContent="שלום "+data.employee.name;
  const days=Array.from({length:7},(_,i)=>addDays(state.workerWeekStart,i));
  $("workerWeekLabel").textContent=niceDate(state.workerWeekStart,{day:"numeric",month:"short"})+" - "+niceDate(addDays(state.workerWeekStart,6),{day:"numeric",month:"short"});
  $("workerSchedule").innerHTML=days.map(date=>{
    const rows=data.shifts.filter(a=>a.shift_date===date);
    return '<article class="worker-day"><div class="worker-day-title"><strong>'+esc(DAY_LABEL[parseDate(date).getDay()])+'</strong><span>'+esc(niceDate(date,{day:"numeric",month:"long"}))+'</span></div>'+(rows.length?rows.map(a=>{
      const attendance=state.workerAttendance.find(x=>x.assignment_id===a.id),today=date===localDate(new Date());let clockButton="";
      if(a.slot!=="off"){
        if(!today)clockButton='<small class="worker-clock-hint">דיווח נוכחות זמין ביום המשמרת</small>';
        else if(!attendance)clockButton='<button type="button" class="btn btn-soft worker-clock" data-assignment="'+esc(a.id)+'" data-mode="in">התחלת משמרת</button>';
        else if(!attendance.clock_out)clockButton='<button type="button" class="btn btn-primary worker-clock" data-assignment="'+esc(a.id)+'" data-mode="out">סיום משמרת</button>';
        else clockButton='<small class="worker-clock-hint">דווח: '+formatClock(attendance.clock_in)+'–'+formatClock(attendance.clock_out)+' · '+(attendance.status==="approved"?"אושר":attendance.status==="needs_review"?"סומן לבדיקה":"ממתין לאישור מנהל")+'</small>';
      }
      return '<div class="worker-shift"><strong>'+esc(a.branch_name)+' · '+esc(SLOT_LABEL[a.slot]||a.slot)+'</strong>'+(a.slot==="off"?'<span>יום חופש</span>':'<bdi dir="ltr">'+esc(a.start_time)+' - '+esc(a.end_time)+'</bdi>')+(a.notes?'<small>'+esc(a.notes)+'</small>':"")+clockButton+'</div>';
    }).join(""):'<div class="empty-day">אין משמרת מתוכננת</div>')+'</article>';
  }).join("");
  document.querySelectorAll(".worker-clock").forEach(btn=>btn.onclick=async()=>{btn.disabled=true;try{await api({action:"employeeClock",token:state.workerToken,assignmentId:btn.dataset.assignment,mode:btn.dataset.mode});$("workerFeedback").textContent=btn.dataset.mode==="in"?"שעת הכניסה נשמרה.":"שעת היציאה נשמרה ונשלחה לאישור המנהל.";await workerLoad()}catch(e){$("workerFeedback").textContent=e.message;btn.disabled=false}});
  $("workerAvailabilityDays").innerHTML=days.map(date=>'<label class="day-check"><input type="checkbox" value="'+date+'" '+(data.availability.some(a=>a.available_date===date)?"checked":"")+'><span>'+esc(DAY_LABEL[parseDate(date).getDay()].replace("יום ",""))+'<small>'+esc(niceDate(date,{day:"numeric",month:"numeric"}))+'</small></span></label>').join("");
  $("workerLeaveBranch").innerHTML=state.workerBranches.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join("");
  $("workerLeaveHistory").innerHTML=state.workerLeaveRequests.length?state.workerLeaveRequests.slice(0,5).map(r=>'<div class="worker-leave-row"><span>'+esc(niceDate(r.start_date,{day:"numeric",month:"short"}))+'–'+esc(niceDate(r.end_date,{day:"numeric",month:"short"}))+'</span><b>'+(r.status==="approved"?"אושרה":r.status==="rejected"?"נדחתה":"ממתינה")+'</b></div>').join(""):'<small class="muted">אין בקשות חופשה קודמות.</small>';
  const c=data.confirmation;
  $("workerConfirmBtn").textContent=c?.status==="confirmed"?"✓ הסידור אושר":"✓ אני מאשר/ת את הסידור";
  $("workerFeedback").textContent=c?.status==="constraint"?"המנהל קיבל את האילוץ ששלחת.":c?.status==="confirmed"?"האישור שלך נשמר.":"";
}

state.workerWeekStart=sunday(localDate(new Date()));
async function workerLoad(){
  const from=state.workerWeekStart,to=addDays(from,6);
  const data=await api({action:"employeeView",token:state.workerToken,from,to,weekStart:from});
  renderWorkerSchedule(data);
}
async function initWorker(){
  showOnly("workerShell");
  try{await workerLoad()}catch(e){$("workerSchedule").innerHTML='<div class="alert-row">'+esc(e.message)+'</div>';$("workerName").textContent="קישור לא תקף"}
  $("workerPrevWeek").onclick=()=>{state.workerWeekStart=addDays(state.workerWeekStart,-7);workerLoad().catch(e=>alert(e.message))};
  $("workerNextWeek").onclick=()=>{state.workerWeekStart=addDays(state.workerWeekStart,7);workerLoad().catch(e=>alert(e.message))};
  $("workerConfirmBtn").onclick=async()=>{try{await api({action:"employeeConfirm",token:state.workerToken,weekStart:state.workerWeekStart,status:"confirmed"});$("workerFeedback").textContent="האישור נשמר ונשלח למנהל.";await workerLoad()}catch(e){$("workerFeedback").textContent=e.message}};
  $("workerLeaveSubmit").onclick=async()=>{
    const startDate=$("workerLeaveStart").value,endDate=$("workerLeaveEnd").value,branchId=$("workerLeaveBranch").value,reason=$("workerLeaveReason").value.trim();
    if(!startDate||!endDate||endDate<startDate||!reason){$("workerFeedback").textContent="יש לבחור תאריכים ולכתוב סיבה לבקשה.";return}
    const btn=$("workerLeaveSubmit");btn.disabled=true;
    try{await api({action:"employeeLeaveRequest",token:state.workerToken,branchId,startDate,endDate,reason});$("workerLeaveReason").value="";$("workerFeedback").textContent="בקשת החופשה נשלחה למנהל הסניף.";await workerLoad()}catch(e){$("workerFeedback").textContent=e.message}
    finally{btn.disabled=false}
  };
  $("workerConstraintBtn").onclick=async()=>{const allDates=[...document.querySelectorAll("#workerAvailabilityDays input")].map(x=>x.value),dates=[...document.querySelectorAll("#workerAvailabilityDays input:checked")].map(x=>x.value),clearDates=allDates.filter(x=>!dates.includes(x)&&state.workerAvailability.some(a=>a.available_date===x)),reason=$("workerConstraintNote").value.trim();if(!dates.length&&!clearDates.length&&!reason){$("workerFeedback").textContent="סמן יום שאינך זמין או כתוב את פירוט האילוץ.";return}try{if(dates.length||clearDates.length)await api({action:"employeeAvailability",token:state.workerToken,dates,clearDates,reason});await api({action:"employeeConfirm",token:state.workerToken,weekStart:state.workerWeekStart,status:dates.length||reason?"constraint":"confirmed",note:reason||("ימים לא זמינים: "+dates.join(", "))});$("workerFeedback").textContent="האילוץ נשמר ונשלח למנהל.";await workerLoad()}catch(e){$("workerFeedback").textContent=e.message}};
}
attachEvents();
initAuth().catch(e=>{showOnly("authShell");setError("loginError",e.message)});
