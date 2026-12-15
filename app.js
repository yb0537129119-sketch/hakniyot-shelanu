"use strict";
const $=id=>document.getElementById(id);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const SLOT_LABEL={morning:"בוקר",evening:"ערב",late:"ערב מאוחר",off:"חופש"};
const DAY_LABEL=["יום ראשון","יום שני","יום שלישי","יום רביעי","יום חמישי","יום שישי","שבת"];
const state={user:null,branches:[],employees:[],assignments:[],availability:[],confirmations:[],dayNotes:[],defaults:[],audit:[],branch:"",weekStart:"",workerToken:"",currentEmployee:null,currentLink:null,beitarSeedRequested:false};
function localDate(d){const x=new Date(d);return String(x.getFullYear()).padStart(4,"0")+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0")}
function parseDate(s){const p=String(s).split("-").map(Number);return new Date(p[0],p[1]-1,p[2],12,0,0)}
function addDays(s,n){const x=parseDate(s);x.setDate(x.getDate()+n);return localDate(x)}
function sunday(s){const x=parseDate(s);x.setDate(x.getDate()-x.getDay());return localDate(x)}
function niceDate(s,opts={weekday:"short",day:"numeric",month:"numeric"}){return parseDate(s).toLocaleDateString("he-IL",opts)}
function hoursBetween(a,b){if(!a||!b)return 0;const p=a.split(":").map(Number),q=b.split(":").map(Number);return Math.max(0,(q[0]*60+q[1]-p[0]*60-p[1])/60)}
function timeText(a,b){return '<bdi dir="ltr">'+esc(a)+' - '+esc(b)+'</bdi>'}
async function request(url,body){const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify(body)});const data=await r.json().catch(()=>({error:"השרת החזיר תשובה לא תקינה"}));if(!r.ok)throw new Error(data.error||"הפעולה נכשלה");return data}
const api=body=>request("/api/shifts",body);
const auth=body=>request("/api/auth",body);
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
  state.defaults=data.defaults||[];state.audit=data.audit||[];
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
  $("userChip").hidden=false;$("logoutBtn").hidden=false;
  $("weekDate").value=state.weekStart;
  $("managerPanel").hidden=state.user.role!=="owner";
  const all=state.user.role==="owner";
  $("branchSelect").disabled=state.user.role!=="owner"&&state.branches.length<=1;
  $("copyWeekBtn").disabled=!state.branch;
  renderBranchTabs();renderBranchChoices();renderEmployees();renderEmployeeSelects();renderSchedule();renderWarnings();renderConfirmations();renderAudit();
  if(all)loadManagers().catch(()=>{});
}
function renderBranchTabs(){
  const options=[{id:"",name:"כל הסניפים"},...state.branches];
  $("branchTabs").innerHTML=options.map(b=>'<button type="button" class="branch-tab '+(state.branch===b.id?"active":"")+'" data-branch="'+esc(b.id)+'">'+esc(b.name)+'</button>').join("");
  document.querySelectorAll(".branch-tab").forEach(btn=>btn.onclick=()=>{
    if(state.branch===btn.dataset.branch)return;
    state.branch=btn.dataset.branch;$("branchSelect").value=state.branch;
    loadData().catch(e=>alert(e.message));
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
  const days=Array.from({length:7},(_,i)=>addDays(state.weekStart,i));
  const weekEnd=days[6],employees=state.employees.filter(e=>e.active!==false);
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
  setScheduleView(state.scheduleView||"table");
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
  const list=state.employees.filter(e=>e.active!==false);
  $("employeeList").innerHTML=list.length?list.map(e=>{
    const branchNames=(e.branches||[]).map(b=>b.name).join(" · ");
    const activeLink=!!e.linkCreatedAt;
    const branchRemoval=(e.branches||[]).map(b=>'<button class="mini-btn danger removeEmployeeBranch" data-id="'+esc(e.id)+'" data-branch="'+esc(b.id)+'">הסרה מ'+esc(b.name)+'</button>').join("");
    return '<article class="employee-card employee-card-edit"><div class="employee-card-main"><strong>'+esc(e.name)+'</strong><span class="employee-branches">'+esc(branchNames)+'</span><div class="employee-phone-edit"><label>טלפון נייד<input type="tel" inputmode="tel" autocomplete="tel" placeholder="050-0000000" data-employee-phone="'+esc(e.id)+'" value="'+esc(e.phone||"")+'"></label><button type="button" class="mini-btn saveEmployeePhone" data-id="'+esc(e.id)+'">שמירת טלפון</button></div></div><div class="employee-actions"><button type="button" class="mini-btn linkEmployee" data-id="'+esc(e.id)+'">קישור עובד</button>'+(activeLink?'<button type="button" class="mini-btn danger revokeEmployee" data-id="'+esc(e.id)+'">ביטול קישור</button>':"")+branchRemoval+(state.user.role==="owner"?'<button type="button" class="mini-btn danger deleteEmployee" data-id="'+esc(e.id)+'">מחיקה מלאה מהרשת</button>':"")+'</div></article>';
  }).join(""):'<div class="empty-state">עדיין לא נוספו עובדים לסניף הזה.</div>';
  document.querySelectorAll(".linkEmployee").forEach(b=>b.onclick=()=>makeEmployeeLink(b.dataset.id));
  document.querySelectorAll(".revokeEmployee").forEach(b=>b.onclick=()=>revokeEmployeeLink(b.dataset.id));
  document.querySelectorAll(".saveEmployeePhone").forEach(b=>b.onclick=()=>updateEmployeePhone(b.dataset.id));
  document.querySelectorAll(".removeEmployeeBranch").forEach(b=>b.onclick=()=>removeEmployeeFromBranch(b.dataset.id,b.dataset.branch));
  document.querySelectorAll(".deleteEmployee").forEach(b=>b.onclick=()=>deactivateEmployee(b.dataset.id));
}
function renderSchedule(){
  renderWeeklyMatrix();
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
    return '<section class="day-card"><div class="day-card-heading"><div><strong>'+esc(DAY_LABEL[parseDate(date).getDay()])+'</strong><span>'+esc(niceDate(date,{day:"numeric",month:"long"}))+'</span></div><span class="day-count">'+dayAssignments.length+' משמרות</span></div>'+(notes?'<div class="day-note">'+notes+'</div>':"")+'<div class="day-shifts">'+(cards||'<div class="empty-day">אין שיבוצים ליום זה</div>')+'</div></section>';
  }).join("");
  document.querySelectorAll(".editAssignment").forEach(b=>b.onclick=()=>openEdit(b.dataset.id));
  document.querySelectorAll(".deleteAssignment").forEach(b=>b.onclick=()=>deleteAssignment(b.dataset.id,Number(b.dataset.version)));
  const targetBranch=$("assignmentBranch").value||currentBranch()?.id;
  $("assignmentDate").value=state.weekStart;
  $("noteDate").value=state.weekStart;
  if(targetBranch){const def=timeDefaults(state.weekStart,$("assignmentSlot").value,targetBranch);$("assignmentStart").value=def.start;$("assignmentEnd").value=def.end}
}
function computeWarnings(){
  const warnings=[],current=weekAssignments(),weekEnd=addDays(state.weekStart,6);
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
  state.confirmations.filter(c=>c.week_start===state.weekStart&&c.status==="constraint").forEach(c=>warnings.push({kind:"constraint",text:c.employee_name+" שלח/ה אילוץ: "+(c.note||"ללא פירוט")}));
  return warnings;
}
function renderWarnings(){
  const warnings=computeWarnings();$("metricAlerts").textContent=warnings.length;
  $("alertsList").innerHTML=warnings.length?warnings.map(w=>'<div class="alert-row"><span class="alert-icon">!</span><span>'+esc(w.text)+'</span></div>').join(""):'<div class="success-state">✓ אין התראות פתוחות בשבוע הנבחר.</div>';
  const rows=weekAssignments(),ids=new Set(rows.map(a=>a.employee_id)),hours=rows.reduce((s,a)=>s+hoursBetween(a.start_time,a.end_time),0);
  $("metricShifts").textContent=rows.length;$("metricPeople").textContent=ids.size;$("metricHours").textContent=hours.toFixed(1);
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
function attachEvents(){
  $("loginForm").onsubmit=async e=>{e.preventDefault();setError("loginError","");try{const d=await auth({action:"login",email:$("loginEmail").value,password:$("loginPassword").value});state.user=d.user;await afterLogin()}catch(x){setError("loginError",x.message)}};
  $("setupForm").onsubmit=async e=>{e.preventDefault();setError("setupError","");try{const d=await auth({action:"setup",setupSecret:$("setupSecret").value,name:$("ownerName").value,email:$("ownerEmail").value,password:$("ownerPassword").value});state.user=d.user;await afterLogin()}catch(x){setError("setupError",x.message)}};
  $("changePasswordForm").onsubmit=async e=>{e.preventDefault();setError("passwordError","");if($("newPassword").value!==$("confirmPassword").value){setError("passwordError","הסיסמאות החדשות אינן תואמות.");return}try{await auth({action:"changePassword",currentPassword:$("currentPassword").value,newPassword:$("newPassword").value});state.user.mustChangePassword=false;await loadData();showOnly("appShell")}catch(x){setError("passwordError",x.message)}};
  $("logoutBtn").onclick=async()=>{try{await auth({action:"logout"})}catch{}location.href="/"};
  $("refreshBtn").onclick=()=>loadData().catch(e=>alert(e.message));
  $("matrixViewBtn").onclick=()=>{state.scheduleView="table";setScheduleView("table")};
  $("dayViewBtn").onclick=()=>{state.scheduleView="day";setScheduleView("day")};
  $("branchSelect").onchange=()=>{state.branch=$("branchSelect").value;loadData().catch(e=>alert(e.message))};
  $("weekDate").onchange=()=>{state.weekStart=sunday($("weekDate").value);loadData().catch(e=>alert(e.message))};
  $("assignmentDate").onchange=()=>updateAssignmentDefaults();
  $("assignmentBranch").onchange=()=>updateAssignmentDefaults();
  $("assignmentSlot").onchange=()=>{const off=$("assignmentSlot").value==="off";$("assignmentTimes").hidden=off;if(!off)updateAssignmentDefaults()};
  $("assignmentForm").onsubmit=async e=>{e.preventDefault();setError("assignmentError","");const branchId=$("assignmentBranch").value;if(!branchId){setError("assignmentError","בחר סניף לפני הוספת משמרת.");return}try{await api({action:"addAssignment",branchId:branchId,employeeId:$("assignmentEmployee").value,date:$("assignmentDate").value,slot:$("assignmentSlot").value,startTime:$("assignmentStart").value,endTime:$("assignmentEnd").value,notes:$("assignmentNotes").value});$("assignmentNotes").value="";await loadData()}catch(x){setError("assignmentError",x.message)}};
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
    preparePrintBoard();
    const win=window.open("","_blank");
    if(!win){alert("הדפדפן חסם חלון הדפסה. אפשר לאפשר חלונות קופצים ולנסות שוב.");return}
    const content=$("printBoard").innerHTML;
    win.document.open();
    win.document.write('<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>סידור שבועי · קליית בראשית</title><style>@page{size:A4 portrait;margin:7mm}*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;background:#fff;color:#30271d;font-family:Arial,"Helvetica Neue",sans-serif;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;color-adjust:exact!important}body{font-size:7pt;line-height:1.2}.print-header{text-align:center;border-bottom:2px solid #b58a24;padding:0 0 4mm;margin:0 0 4mm}.print-brand{font-weight:900;font-size:17pt;letter-spacing:1.5px;color:#30271d}.print-kicker{font-size:7pt;font-weight:800;letter-spacing:1.2px;color:#a47a25;margin-top:1mm}.print-header h1{font-size:15pt;margin:1mm 0;color:#30271d}.print-header p{font-size:8pt;color:#716555;margin:1mm 0}.print-branches{display:block;width:100%;margin:0;padding:0}.print-branch{width:100%;max-width:100%;margin:0 0 5mm;border:1px solid #d9cba9;border-radius:2mm;overflow:hidden;background:#fffdf8;break-inside:avoid;page-break-inside:avoid}.print-branch:not(:last-child){break-after:page;page-break-after:always}.print-branch-head{display:flex;justify-content:space-between;align-items:center;gap:2mm;padding:2.5mm 3mm;background:#ead69a!important;border-bottom:1px solid #d0b66c}.print-branch-head h2{font-size:10pt;margin:0;color:#463719}.print-branch-head span{font-size:6.5pt;font-weight:800;color:#6e5521}.print-table{display:table;width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;direction:rtl;font-size:5.5pt}.print-table th,.print-table td{border:0.5pt solid #e2d4b5;text-align:center;vertical-align:middle;padding:1.2mm 0.5mm;overflow:hidden;overflow-wrap:anywhere;word-break:normal}.print-table thead th{background:#f6efdf!important;color:#705b30;font-size:5.5pt;height:10mm;white-space:normal}.print-table thead th strong,.print-table thead th small{display:block}.print-table thead th small{font-size:4.8pt;font-weight:500;margin-top:1mm}.print-table .print-employee-col{width:22%}.print-table .print-hours-col{width:15%}.print-table .print-employee{background:#fbf5e8!important;text-align:right;font-size:6pt;font-weight:800;padding:1.5mm 1mm;line-height:1.2}.print-day-cell{height:13mm;min-height:13mm;background:#fffefa!important}.print-shift{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.7mm;border-radius:1.2mm;padding:1mm 0.3mm;margin:0.5mm auto;min-height:9mm;width:100%;max-width:100%;font-size:5pt;line-height:1.1;break-inside:avoid}.print-shift strong{font-size:6pt;font-weight:900;white-space:normal}.print-shift span{font-size:4.8pt;white-space:normal;direction:ltr;unicode-bidi:isolate;line-height:1.1}.print-shift small{font-size:4.5pt}.print-shift-branch{font-size:4pt;color:#806a3e}.print-morning{background:#f9e8ac!important;color:#654a0e;border:0.5pt solid #efd98c}.print-evening{background:#dce7f6!important;color:#294b76;border:0.5pt solid #c2d4ec}.print-late{background:#e9e1d7!important;color:#55463a;border:0.5pt solid #d8cbbc}.print-off{background:repeating-linear-gradient(135deg,#f1ead7,#f1ead7 2mm,#faf5e8 2mm,#faf5e8 4mm)!important;color:#8a7c5a;border:0.5pt dashed #d2bf91}.print-empty{color:#c2b69d;font-size:6pt}.print-hours{font-weight:900;color:#85631d;background:#faf3e3!important;font-size:6pt}.print-table tfoot th,.print-table tfoot td{background:#f1e7ce!important;font-weight:900;color:#6e5521;font-size:5pt}.print-notes{padding:2mm 3mm;background:#fbf6eb!important;border-top:1px solid #e7dcc7;font-size:6pt}.print-notes p{margin:1mm 0}.print-legend{display:flex;justify-content:center;flex-wrap:wrap;gap:4mm;margin:3mm 0 1mm;font-size:6pt;color:#665638}.print-legend span{display:flex;align-items:center;gap:1mm}.print-legend i{display:inline-block;width:3mm;height:3mm;border-radius:1mm}.legend-morning{background:#f9e8ac}.legend-evening{background:#dce7f6}.legend-late{background:#e9e1d7}.legend-off{background:#f1ead7;border:0.5pt dashed #d2bf91}.print-footer{text-align:center;color:#8c8171;font-size:5.5pt;border-top:1px solid #e2d4b5;padding-top:2mm;margin-top:2mm}@media print{html,body{width:100%;margin:0!important;padding:0!important}.print-branch{break-inside:avoid;page-break-inside:avoid}.print-branch:not(:last-child){break-after:page;page-break-after:always}}@media screen{body{background:#eee8db;padding:10px}.print-branches{max-width:194mm;margin:auto}.print-header,.print-legend,.print-footer{max-width:194mm;margin-left:auto;margin-right:auto}.print-branch{margin-bottom:12px}}</style></head><body>'+content+'</body></html>');
    win.document.close();win.focus();setTimeout(()=>win.print(),500);
  };
  window.onafterprint=()=>{$("printBoard").hidden=true};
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
  rows.forEach(a=>{const key=a.employee_id+"|"+a.branch_id;if(!map[key])map[key]={name:a.employee_name,branch:a.branch_name,hours:0,days:new Set()};map[key].hours+=hoursBetween(a.start_time,a.end_time);map[key].days.add(a.shift_date)});
  const quote=x=>'"'+String(x??"").replace(/"/g,'""')+'"';
  const data=[["שם העובד","סניף","שעות מתוכננות","ימי עבודה"],...Object.values(map).sort((a,b)=>a.name.localeCompare(b.name,"he")).map(e=>[e.name,e.branch,e.hours.toFixed(2),e.days.size])];
  const csv="\uFEFF"+data.map(r=>r.map(quote).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="bereshit-weekly-hours-"+state.weekStart+".csv";a.click();URL.revokeObjectURL(url);
}
async function downloadMonthCsv(){
  const month=state.weekStart.slice(0,7),parts=month.split("-").map(Number);
  const from=month+"-01",to=localDate(new Date(parts[0],parts[1],0,12));
  const d=await api({action:"load",branch:state.branch,from,to});
  const groups={};
  (d.assignments||[]).filter(a=>a.slot!=="off").forEach(a=>{
    const key=a.employee_id+"|"+a.branch_id;
    if(!groups[key])groups[key]={name:a.employee_name,branch:a.branch_name,hours:0,days:new Set()};
    groups[key].hours+=hoursBetween(a.start_time,a.end_time);groups[key].days.add(a.shift_date);
  });
  const q=x=>'"'+String(x??"").replace(/"/g,'""')+'"';
  const rows=[["שם העובד","סניף","שעות מתוכננות","ימי עבודה"],...Object.values(groups).sort((a,b)=>a.name.localeCompare(b.name,"he")).map(x=>[x.name,x.branch,x.hours.toFixed(2),x.days.size])];
  const blob=new Blob(["\\uFEFF"+rows.map(row=>row.map(q).join(",")).join("\\r\\n")],{type:"text/csv;charset=utf-8;"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="bereshit-monthly-hours-"+month+".csv";a.click();URL.revokeObjectURL(url);
}
async function exportHoursPdf(period){
  const isMonth=period==="month";
  const month=state.weekStart.slice(0,7),parts=month.split("-").map(Number);
  const from=isMonth?month+"-01":state.weekStart;
  const to=isMonth?localDate(new Date(parts[0],parts[1],0,12)):addDays(state.weekStart,6);
  const label=isMonth?parseDate(from).toLocaleDateString("he-IL",{month:"long",year:"numeric"}):niceDate(from,{day:"numeric",month:"long",year:"numeric"})+" – "+niceDate(to,{day:"numeric",month:"long",year:"numeric"});
  const win=window.open("","_blank");
  if(!win){alert("הדפדפן חסם חלון קופץ. אפשר לאפשר פתיחת חלונות כדי להפיק PDF.");return}
  win.document.open();win.document.write('<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>דוח שעות · קליית בראשית</title></head><body style="font-family:Arial;padding:24px;direction:rtl">מכין דוח שעות...</body></html>');win.document.close();
  try{
    const data=await api({action:"load",branch:state.branch,from,to});
    const assignments=(data.assignments||[]).filter(a=>a.slot!=="off");
    if(!assignments.length){win.close();alert("אין שעות עבודה לדוח בתקופה שנבחרה.");return}
    const byBranch=new Map();let totalMinutes=0;
    for(const a of assignments){
      const branch=a.branch_name||"סניף";
      if(!byBranch.has(branch))byBranch.set(branch,new Map());
      const people=byBranch.get(branch);
      if(!people.has(a.employee_id))people.set(a.employee_id,{name:a.employee_name||"ללא שם",rows:[],days:new Set(),minutes:0});
      const person=people.get(a.employee_id),duration=Math.round(hoursBetween(a.start_time,a.end_time)*60);
      person.rows.push(a);person.days.add(a.shift_date);person.minutes+=duration;totalMinutes+=duration;
    }
    const fmt=m=>(m/60).toFixed(1)+" שעות";
    const branchHtml=[...byBranch.entries()].sort((a,b)=>a[0].localeCompare(b[0],"he")).map(([branch,people])=>{
      const branchPeople=[...people.values()].sort((a,b)=>a.name.localeCompare(b.name,"he"));
      const branchMinutes=branchPeople.reduce((n,p)=>n+p.minutes,0);
      const summaryRows=branchPeople.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong></td><td>'+p.rows.length+'</td><td>'+p.days.size+'</td><td class="total">'+fmt(p.minutes)+'</td></tr>').join("");
      const detailRows=branchPeople.flatMap(p=>p.rows.sort((a,b)=>(a.shift_date+a.start_time).localeCompare(b.shift_date+b.start_time)).map(a=>{
        const duration=Math.round(hoursBetween(a.start_time,a.end_time)*60);
        return '<tr><td>'+esc(niceDate(a.shift_date,{weekday:"short",day:"numeric",month:"short"}))+'</td><td>'+esc(p.name)+'</td><td>'+esc(SLOT_LABEL[a.slot]||a.slot)+'</td><td class="time"><bdi dir="ltr">'+esc(a.start_time)+'–'+esc(a.end_time)+'</bdi></td><td>'+fmt(duration)+'</td></tr>'
      })).join("");
      return '<section class="branch"><div class="branch-head"><h2>'+esc(branch)+'</h2><strong>'+branchPeople.length+' עובדים · '+assignments.filter(a=>a.branch_name===branch).length+' משמרות · '+fmt(branchMinutes)+'</strong></div><h3>סיכום שעות לפי עובד</h3><table><thead><tr><th>עובד</th><th>משמרות</th><th>ימי עבודה</th><th>סה״כ שעות</th></tr></thead><tbody>'+summaryRows+'</tbody></table><h3 class="details-title">פירוט משמרות</h3><table class="details"><thead><tr><th>תאריך</th><th>עובד</th><th>סוג</th><th>שעות</th><th>משך</th></tr></thead><tbody>'+detailRows+'</tbody></table></section>'
    }).join("");
    const employeeCount=[...byBranch.values()].reduce((n,p)=>n+p.size,0);
    const shiftCount=assignments.length;
    win.document.open();
    win.document.write('<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>דוח שעות '+(isMonth?"חודשי":"שבועי")+' · קליית בראשית</title><style>@page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#30271d;margin:0;font-size:10px;line-height:1.4}header{border-bottom:3px solid #b58a24;padding:0 0 10px;margin-bottom:14px}h1{font-size:22px;margin:0 0 5px;color:#806016}header p{margin:3px 0;color:#695735}.summary{display:flex;gap:24px;flex-wrap:wrap;font-weight:bold;margin-top:8px}.branch{margin:0 0 17px;break-inside:auto}.branch-head{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#eee2c4;border-right:5px solid #b58a24;padding:8px 10px;margin-bottom:8px;break-after:avoid}.branch-head h2{font-size:16px;margin:0}.branch-head strong{font-size:10px;color:#695018}h3{font-size:12px;margin:8px 0 4px;color:#73571d}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9.5px;margin-bottom:8px}th,td{border:1px solid #d7c9a8;padding:5px 6px;text-align:right;vertical-align:middle;overflow-wrap:anywhere}th{background:#f7f0df;color:#65512b}tbody tr:nth-child(even){background:#fdfaf3}.total{font-weight:900;white-space:nowrap}.time{text-align:center;white-space:nowrap;direction:ltr}.details th:first-child{width:17%}.details th:nth-child(2){width:25%}.details th:nth-child(3){width:16%}.details th:nth-child(4){width:18%}.details th:nth-child(5){width:14%}.actions{display:flex;justify-content:center;margin:0 0 14px}.actions button{border:0;border-radius:9px;padding:10px 18px;background:#b58a24;color:#fff;font-weight:bold;font-size:13px}@media print{.actions{display:none}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><div class="actions"><button onclick="window.print()">🖨️ הדפסה / שמירה כ-PDF</button></div><header><h1>קליית בראשית · דוח שעות '+(isMonth?"חודשי":"שבועי")+'</h1><p>'+esc(label)+'</p><p>'+(state.branch?esc(branchLabel(state.branch)):"כל הסניפים שהמשתמש מורשה לראות")+'</p><div class="summary"><span>עובדים: '+employeeCount+'</span><span>משמרות: '+shiftCount+'</span><span>סה״כ שעות: '+fmt(totalMinutes)+'</span></div></header>'+branchHtml+'<footer style="border-top:2px solid #b58a24;padding-top:8px;margin-top:12px;font-weight:bold">הופק ממערכת ניהול המשמרות של קליית בראשית · '+esc(new Date().toLocaleDateString("he-IL"))+'</footer></body></html>');
    win.document.close();win.focus();setTimeout(()=>win.print(),650);
  }catch(e){win.document.body.innerHTML='<div dir="rtl" style="font-family:Arial;padding:24px;color:#9f252b">לא ניתן להכין את הדוח: '+esc(e.message)+'</div>';alert("לא ניתן להפיק את דוח השעות: "+e.message)}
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
  await loadData();showOnly("appShell");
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
  state.workerAvailability=data.availability||[];
  $("workerName").textContent="שלום "+data.employee.name;
  const days=Array.from({length:7},(_,i)=>addDays(state.workerWeekStart,i));
  $("workerWeekLabel").textContent=niceDate(state.workerWeekStart,{day:"numeric",month:"short"})+" - "+niceDate(addDays(state.workerWeekStart,6),{day:"numeric",month:"short"});
  $("workerSchedule").innerHTML=days.map(date=>{
    const rows=data.shifts.filter(a=>a.shift_date===date);
    return '<article class="worker-day"><div class="worker-day-title"><strong>'+esc(DAY_LABEL[parseDate(date).getDay()])+'</strong><span>'+esc(niceDate(date,{day:"numeric",month:"long"}))+'</span></div>'+(rows.length?rows.map(a=>'<div class="worker-shift"><strong>'+esc(a.branch_name)+' · '+esc(SLOT_LABEL[a.slot]||a.slot)+'</strong>'+(a.slot==="off"?'<span>יום חופש</span>':'<bdi dir="ltr">'+esc(a.start_time)+' - '+esc(a.end_time)+'</bdi>')+(a.notes?'<small>'+esc(a.notes)+'</small>':"")+'</div>').join(""):'<div class="empty-day">אין משמרת מתוכננת</div>')+'</article>';
  }).join("");
  $("workerAvailabilityDays").innerHTML=days.map(date=>'<label class="day-check"><input type="checkbox" value="'+date+'" '+(data.availability.some(a=>a.available_date===date)?"checked":"")+'><span>'+esc(DAY_LABEL[parseDate(date).getDay()].replace("יום ",""))+'<small>'+esc(niceDate(date,{day:"numeric",month:"numeric"}))+'</small></span></label>').join("");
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
  $("workerConstraintBtn").onclick=async()=>{const allDates=[...document.querySelectorAll("#workerAvailabilityDays input")].map(x=>x.value),dates=[...document.querySelectorAll("#workerAvailabilityDays input:checked")].map(x=>x.value),clearDates=allDates.filter(x=>!dates.includes(x)&&state.workerAvailability.some(a=>a.available_date===x)),reason=$("workerConstraintNote").value.trim();if(!dates.length&&!clearDates.length&&!reason){$("workerFeedback").textContent="סמן יום שאינך זמין או כתוב את פירוט האילוץ.";return}try{if(dates.length||clearDates.length)await api({action:"employeeAvailability",token:state.workerToken,dates,clearDates,reason});await api({action:"employeeConfirm",token:state.workerToken,weekStart:state.workerWeekStart,status:dates.length||reason?"constraint":"confirmed",note:reason||("ימים לא זמינים: "+dates.join(", "))});$("workerFeedback").textContent="האילוץ נשמר ונשלח למנהל.";await workerLoad()}catch(e){$("workerFeedback").textContent=e.message}};
}
attachEvents();
initAuth().catch(e=>{showOnly("authShell");setError("loginError",e.message)});
