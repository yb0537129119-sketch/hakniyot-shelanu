import {
  ensureSchema,json,fail,randomId,randomToken,sha256,getSession,checkSameOrigin,audit,
  normalizePhone,validDate,validTime,minutes,canAccessBranch,assertEmployeeBranch,isOwner
} from "../_lib/core.js";
import {sendConfirmationPush} from "../_lib/webpush.js";

async function employeeFromToken(db,token) {
  if(!token||String(token).length<30) return null;
  const hash=await sha256(String(token));
  return db.prepare("SELECT e.id,e.name,e.phone,l.id AS link_id FROM employee_links l JOIN employees e ON e.id=l.employee_id WHERE l.token_hash=? AND l.revoked_at IS NULL AND e.active=1").bind(hash).first();
}
function addDaysForApi(value,days){
  const date=new Date(value+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}
async function hasOverlappingAssignment(db,employeeId,date,start,end,excludeId=""){
  const rows=await db.prepare("SELECT id,shift_date,start_time,end_time FROM assignments WHERE employee_id=? AND slot<>'off' AND shift_date BETWEEN date(?,'-1 day') AND date(?,'+1 day') AND id<>?").bind(employeeId,date,date,excludeId||"").all();
  const toMinute=t=>{const p=String(t||"00:00").split(":").map(Number);return p[0]*60+p[1]};
  const startAt=Date.parse(date+"T00:00:00Z")/60000+toMinute(start);
  const endAt=Date.parse(date+"T00:00:00Z")/60000+toMinute(end);
  for(const row of rows.results||[]){
    const base=Date.parse(row.shift_date+"T00:00:00Z")/60000;
    let oldStart=base+toMinute(row.start_time),oldEnd=base+toMinute(row.end_time);
    if(oldEnd<=oldStart)oldEnd+=1440;
    if(startAt<oldEnd&&endAt>oldStart)return true;
  }
  return false;
}
function checkDateRange(from,to) {
  if(!validDate(from)||!validDate(to)||from>to) return false;
  const span=(Date.parse(to+"T12:00:00Z")-Date.parse(from+"T12:00:00Z"))/86400000;
  return span<=90;
}
async function needBranch(user,branchId) {
  if(!branchId||!canAccessBranch(user,branchId)) throw Object.assign(new Error("אין לך הרשאה לסניף שנבחר."),{status:403});
  const b=await user.db.prepare("SELECT id FROM branches WHERE id=? AND active=1").bind(branchId).first();
  if(!b) throw Object.assign(new Error("הסניף אינו פעיל או לא קיים."),{status:404});
}
async function seedBeitarEmployees(db){
  const migrationKey="seed_beitar_a_b_employees_v1";
  const done=await db.prepare("SELECT value FROM app_settings WHERE key=?").bind(migrationKey).first();
  if(done)return;
  const names=["יהודה בן גיגי","יוסף פנחסי","אוריאל דוד פנחסי","נהוראי מלכה","דביר כהן","שמואל שמואלי","יצחק סודרי","נפתלי זריהן","יחזקאל רבני"];
  const statements=[];
  for(const name of names){
    statements.push(db.prepare("INSERT INTO employees(id,name,phone,active) SELECT ?,?, '',1 WHERE NOT EXISTS(SELECT 1 FROM employees WHERE name=? COLLATE NOCASE)").bind(randomId(),name,name));
    statements.push(db.prepare("INSERT OR IGNORE INTO employee_branches(employee_id,branch_id) SELECT e.id,b.id FROM employees e CROSS JOIN branches b WHERE e.name=? COLLATE NOCASE AND b.id IN ('beitar-a','beitar-b')").bind(name));
  }
  statements.push(db.prepare("INSERT OR IGNORE INTO app_settings(key,value) VALUES(?,?)").bind(migrationKey,new Date().toISOString()));
  await db.batch(statements);
}
async function employeeAction(db,d,request) {
  const worker=await employeeFromToken(db,d.token);
  if(!worker) return fail("הקישור אינו תקף או שבוטל. בקש מהמנהל קישור חדש.",401);
  const action=d.action;
  if(action==="employeeView") {
    const from=validDate(d.from)?d.from:new Date().toISOString().slice(0,10);
    const to=validDate(d.to)?d.to:new Date(Date.now()+6*86400000).toISOString().slice(0,10);
    if(!checkDateRange(from,to)) return fail("טווח התאריכים אינו תקין.");
    const [shifts,availability,confirmation,branches,attendance,leaveRequests]=await Promise.all([
      db.prepare("SELECT a.id,a.shift_date,a.slot,a.start_time,a.end_time,a.notes,a.version,b.name AS branch_name,a.branch_id FROM assignments a JOIN branches b ON b.id=a.branch_id JOIN employee_branches eb ON eb.employee_id=a.employee_id AND eb.branch_id=a.branch_id WHERE a.employee_id=? AND a.shift_date BETWEEN ? AND ? ORDER BY a.shift_date,a.start_time").bind(worker.id,from,to).all(),
      db.prepare("SELECT available_date,reason FROM availability WHERE employee_id=? AND available_date BETWEEN ? AND ? ORDER BY available_date").bind(worker.id,from,to).all(),
      db.prepare("SELECT status,note,updated_at FROM confirmations WHERE employee_id=? AND week_start=?").bind(worker.id,d.weekStart||from).first(),
      db.prepare("SELECT b.id,b.name FROM employee_branches eb JOIN branches b ON b.id=eb.branch_id WHERE eb.employee_id=? AND b.active=1 ORDER BY b.name").bind(worker.id).all(),
      db.prepare("SELECT assignment_id,clock_in,clock_out,status FROM attendance_records WHERE employee_id=? AND clock_in>=? AND clock_in<?").bind(worker.id,addDaysForApi(from,-1)+" 00:00:00",addDaysForApi(to,2)+" 00:00:00").all(),
      db.prepare("SELECT id,branch_id,start_date,end_date,reason,status,manager_note,created_at FROM leave_requests WHERE employee_id=? ORDER BY created_at DESC LIMIT 20").bind(worker.id).all()
    ]);
    return json({employee:{name:worker.name},branches:branches.results||[],shifts:shifts.results||[],availability:availability.results||[],attendance:attendance.results||[],leaveRequests:leaveRequests.results||[],confirmation:confirmation||null});
  }
  if(action==="employeeLeaveRequest") {
    const branchId=String(d.branchId||""),start=String(d.startDate||""),end=String(d.endDate||""),reason=String(d.reason||"").trim().slice(0,500);
    const membership=await db.prepare("SELECT 1 AS ok FROM employee_branches WHERE employee_id=? AND branch_id=?").bind(worker.id,branchId).first();
    if(!membership||!validDate(start)||!validDate(end)||end<start||!checkDateRange(start,end))return fail("יש לבחור סניף וטווח תאריכים תקין של עד 90 יום.");
    if(!reason)return fail("יש לכתוב סיבה קצרה לבקשה.");
    const overlap=await db.prepare("SELECT id FROM leave_requests WHERE employee_id=? AND branch_id=? AND status='pending' AND start_date<=? AND end_date>=?").bind(worker.id,branchId,end,start).first();
    if(overlap)return fail("כבר קיימת בקשה ממתינה שחופפת לתאריכים האלה.",409);
    const id=randomId();
    await db.prepare("INSERT INTO leave_requests(id,employee_id,branch_id,start_date,end_date,reason) VALUES(?,?,?,?,?,?)").bind(id,worker.id,branchId,start,end,reason).run();
    await audit(db,"employee",worker.id,branchId,"leave.request","leave_request",id,null,{id,employee_id:worker.id,branch_id:branchId,start_date:start,end_date:end,reason,status:"pending"});
    return json({ok:true,id});
  }
  if(action==="employeeClock") {
    const assignmentId=String(d.assignmentId||""),mode=String(d.mode||"");
    if(!["in","out"].includes(mode))return fail("פעולת נוכחות לא תקינה.");
    const assignment=await db.prepare("SELECT id,employee_id,branch_id,shift_date FROM assignments WHERE id=? AND employee_id=? AND slot<>'off'").bind(assignmentId,worker.id).first();
    if(!assignment)return fail("המשמרת לא נמצאה בחשבון העובד.",404);
    const todayParts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
    const today=todayParts.find(x=>x.type==="year").value+"-"+todayParts.find(x=>x.type==="month").value+"-"+todayParts.find(x=>x.type==="day").value;
    if(assignment.shift_date!==today)return fail("אפשר לדווח נוכחות רק ביום המשמרת.");
    const existing=await db.prepare("SELECT * FROM attendance_records WHERE assignment_id=?").bind(assignmentId).first();
    if(mode==="in") {
      if(existing)return fail("כבר נרשמה התחלת משמרת עבור השיבוץ הזה.",409);
      const id=randomId();
      await db.prepare("INSERT INTO attendance_records(id,assignment_id,employee_id,branch_id,clock_in) VALUES(?,?,?,?,CURRENT_TIMESTAMP)").bind(id,assignmentId,worker.id,assignment.branch_id).run();
      await audit(db,"employee",worker.id,assignment.branch_id,"attendance.clock_in","attendance",id,null,{assignment_id:assignmentId});
      return json({ok:true,mode:"in"});
    }
    if(!existing||existing.clock_out)return fail("לא נמצאה התחלת משמרת פתוחה לסיום.",409);
    await db.prepare("UPDATE attendance_records SET clock_out=CURRENT_TIMESTAMP,status='pending' WHERE id=? AND clock_out IS NULL").bind(existing.id).run();
    const after=await db.prepare("SELECT * FROM attendance_records WHERE id=?").bind(existing.id).first();
    await audit(db,"employee",worker.id,assignment.branch_id,"attendance.clock_out","attendance",existing.id,existing,after);
    return json({ok:true,mode:"out"});
  }
  if(action==="employeeConfirm") {
    if(!validDate(d.weekStart)) return fail("תאריך תחילת השבוע אינו תקין.");
    const status=d.status==="constraint"?"constraint":"confirmed";
    const note=String(d.note||"").trim().slice(0,500);
    const old=await db.prepare("SELECT * FROM confirmations WHERE employee_id=? AND week_start=?").bind(worker.id,d.weekStart).first();
    await db.prepare("INSERT INTO confirmations(employee_id,week_start,status,note) VALUES(?,?,?,?) ON CONFLICT(employee_id,week_start) DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=CURRENT_TIMESTAMP")
      .bind(worker.id,d.weekStart,status,note).run();
    const employeeBranches=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(worker.id).all();
    for(const branch of employeeBranches.results||[])await audit(db,"employee",worker.id,branch.branch_id,"confirmation."+status,"confirmation",worker.id+":"+d.weekStart,old,{employee_id:worker.id,week_start:d.weekStart,status,note});
    if(status==="confirmed"&&old?.status!=="confirmed"){
      await sendConfirmationPush(db,worker,employeeBranches.results||[],d.weekStart,new URL(request.url).origin);
    }
    return json({ok:true,status});
  }
  if(action==="employeeAvailability") {
    const dates=Array.isArray(d.dates)?[...new Set(d.dates.map(String))]:[];
    const clearDates=Array.isArray(d.clearDates)?[...new Set(d.clearDates.map(String))]:[];
    if(dates.length+clearDates.length>31||[...dates,...clearDates].some(x=>!validDate(x))||(!dates.length&&!clearDates.length)) return fail("יש לבחור ימים תקינים לשינוי הזמינות.");
    const reason=String(d.reason||"").trim().slice(0,250);
    const employeeBranches=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(worker.id).all();
    for(const date of dates) {
      const old=await db.prepare("SELECT * FROM availability WHERE employee_id=? AND available_date=?").bind(worker.id,date).first();
      const id=old?.id||randomId();
      await db.prepare("INSERT INTO availability(id,employee_id,available_date,reason,created_by_type,created_by) VALUES(?,?,?,?, 'employee',?) ON CONFLICT(employee_id,available_date) DO UPDATE SET reason=excluded.reason,created_by_type='employee',created_by=excluded.created_by,created_at=CURRENT_TIMESTAMP")
        .bind(id,worker.id,date,reason,worker.id).run();
      const after=await db.prepare("SELECT * FROM availability WHERE employee_id=? AND available_date=?").bind(worker.id,date).first();
      for(const branch of employeeBranches.results||[])await audit(db,"employee",worker.id,branch.branch_id,"availability.set","availability",id,old,after);
    }
    for(const date of clearDates) {
      const old=await db.prepare("SELECT * FROM availability WHERE employee_id=? AND available_date=?").bind(worker.id,date).first();
      if(old){await db.prepare("DELETE FROM availability WHERE employee_id=? AND available_date=?").bind(worker.id,date).run();for(const branch of employeeBranches.results||[])await audit(db,"employee",worker.id,branch.branch_id,"availability.clear","availability",old.id,old,null)}
    }
    return json({ok:true});
  }
  return fail("פעולת עובד אינה מוכרת.",400);
}

export async function onRequestGet({request,env}) {
  try {
    const db=await ensureSchema(env);
    const user=await getSession(request,db);
    if(!user) return fail("צריך להתחבר.",401);
    return json({ok:true});
  } catch(e) { return fail(e.message||"שגיאת שרת",500); }
}

export async function onRequestPost({request,env}) {
 try {
  checkSameOrigin(request);
  const db=await ensureSchema(env);
  const d=await request.json();
  if(["employeeView","employeeConfirm","employeeAvailability","employeeLeaveRequest","employeeClock"].includes(d.action)) return employeeAction(db,d,request);
  const user=await getSession(request,db);
  if(!user) return fail("פג תוקף הכניסה. יש להתחבר מחדש.",401);
  user.db=db;
  if(user.mustChangePassword&&d.action!=="load") return fail("יש להחליף את סיסמת ההתחלה לפני ביצוע פעולות.",403);
  const action=String(d.action||"");

  if(action==="load") {
    if(d.seedBeitarEmployees===true&&isOwner(user))await seedBeitarEmployees(db);
    const from=d.from||"2000-01-01",to=d.to||"2100-01-01";
    if(!checkDateRange(from,to)) return fail("טווח תאריכים לא תקין או גדול מ-90 יום.");
    const visibleBranches=await db.prepare("SELECT id,name FROM branches WHERE active=1 ORDER BY name").all();
    const allowed=(visibleBranches.results||[]).filter(b=>canAccessBranch(user,b.id));
    const wanted=d.branch?String(d.branch):"";
    if(wanted&&!canAccessBranch(user,wanted)) return fail("אין לך הרשאה לסניף שנבחר.",403);
    const selected=wanted?allowed.filter(b=>b.id===wanted):allowed;
    const ids=selected.map(b=>b.id);
    if(!ids.length) return json({branches:[],assignments:[],employees:[],availability:[],confirmations:[],dayNotes:[],defaults:[],audit:[]});
    const marks=ids.map(()=>"?").join(",");
    const allIds=allowed.map(b=>b.id),allMarks=allIds.map(()=>"?").join(",");
    const [assignments,employees,availability,confirmations,dayNotes,defaults,auditRows,leaveRequests,attendance]=await Promise.all([
      db.prepare("SELECT a.*,e.name AS employee_name,b.name AS branch_name FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN branches b ON b.id=a.branch_id WHERE a.branch_id IN ("+allMarks+") AND a.shift_date BETWEEN ? AND ? ORDER BY a.shift_date,a.start_time").bind(...allIds,from,to).all(),
      db.prepare("SELECT e.id,e.name,e.phone,e.active,eb.branch_id,b.name AS branch_name, (SELECT l.created_at FROM employee_links l WHERE l.employee_id=e.id AND l.revoked_at IS NULL ORDER BY l.created_at DESC LIMIT 1) AS link_created_at FROM employees e JOIN employee_branches eb ON eb.employee_id=e.id JOIN branches b ON b.id=eb.branch_id WHERE e.active=1 AND eb.branch_id IN ("+marks+") ORDER BY e.name").bind(...ids).all(),
      db.prepare("SELECT v.*,e.name AS employee_name FROM availability v JOIN employees e ON e.id=v.employee_id JOIN employee_branches eb ON eb.employee_id=e.id WHERE eb.branch_id IN ("+allMarks+") AND v.available_date BETWEEN ? AND ? GROUP BY v.id ORDER BY v.available_date").bind(...allIds,from,to).all(),
      db.prepare("SELECT c.*,e.name AS employee_name FROM confirmations c JOIN employees e ON e.id=c.employee_id JOIN employee_branches eb ON eb.employee_id=e.id WHERE eb.branch_id IN ("+allMarks+") AND c.week_start BETWEEN ? AND ? GROUP BY c.employee_id,c.week_start ORDER BY e.name").bind(...allIds,from,to).all(),
      db.prepare("SELECT * FROM day_notes WHERE branch_id IN ("+marks+") AND note_date BETWEEN ? AND ? ORDER BY note_date").bind(...ids,from,to).all(),
      db.prepare("SELECT * FROM schedule_defaults WHERE branch_id IN ("+marks+") ORDER BY weekday,slot").bind(...ids).all(),
      db.prepare("SELECT a.*,COALESCE(u.name,e.name,'משתמש') AS actor_name FROM audit_log a LEFT JOIN users u ON a.actor_type='user' AND u.id=a.actor_id LEFT JOIN employees e ON a.actor_type='employee' AND e.id=a.actor_id WHERE a.branch_id IN ("+marks+") ORDER BY a.created_at DESC LIMIT 30").bind(...ids).all(),
      db.prepare("SELECT l.*,e.name AS employee_name,b.name AS branch_name FROM leave_requests l JOIN employees e ON e.id=l.employee_id JOIN branches b ON b.id=l.branch_id WHERE l.branch_id IN ("+allMarks+") AND (l.status='pending' OR (l.start_date<=? AND l.end_date>=?)) ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END,l.created_at DESC").bind(...allIds,to,from).all(),
      db.prepare("SELECT ar.*,e.name AS employee_name,b.name AS branch_name,a.shift_date,a.start_time,a.end_time FROM attendance_records ar JOIN employees e ON e.id=ar.employee_id JOIN branches b ON b.id=ar.branch_id JOIN assignments a ON a.id=ar.assignment_id WHERE ar.branch_id IN ("+allMarks+") AND a.shift_date BETWEEN ? AND ? ORDER BY a.shift_date DESC,ar.clock_in DESC").bind(...allIds,from,to).all()
    ]);
    const staffMap=new Map();
    for(const e of employees.results||[]){if(!staffMap.has(e.id))staffMap.set(e.id,{id:e.id,name:e.name,phone:e.phone,active:!!e.active,branches:[],linkCreatedAt:e.link_created_at||null});staffMap.get(e.id).branches.push({id:e.branch_id,name:e.branch_name})}
    return json({branches:allowed,assignments:assignments.results||[],employees:[...staffMap.values()],availability:availability.results||[],confirmations:confirmations.results||[],dayNotes:dayNotes.results||[],defaults:defaults.results||[],audit:auditRows.results||[],leaveRequests:leaveRequests.results||[],attendance:attendance.results||[]});
  }

  if(action==="addEmployee") {
    const name=String(d.name||"").trim(),phone=normalizePhone(d.phone);
    let branches=Array.isArray(d.branchIds)?[...new Set(d.branchIds.map(String))]:[];
    if(!name||name.length>100) return fail("יש להזין שם עובד תקין.");
    if(phone&&!/^9725\d{8}$/.test(phone)) return fail("מספר הטלפון אינו תקין. יש להזין מספר נייד ישראלי.");
    if(user.role!=="owner") branches=branches.filter(id=>user.branchIds.includes(id));
    if(!branches.length) return fail("יש לבחור לפחות סניף אחד.");
    for(const id of branches){if(!canAccessBranch(user,id))return fail("אין הרשאה לאחד הסניפים שנבחרו.",403);const b=await db.prepare("SELECT id FROM branches WHERE id=? AND active=1").bind(id).first();if(!b)return fail("סניף לא תקין.")}
    const id=randomId();
    await db.prepare("INSERT INTO employees(id,name,phone) VALUES(?,?,?)").bind(id,name,phone).run();
    for(const branchId of branches) await db.prepare("INSERT INTO employee_branches(employee_id,branch_id) VALUES(?,?)").bind(id,branchId).run();
    await audit(db,"user",user.id,branches[0],"employee.create","employee",id,null,{id,name,phone,branches});
    return json({ok:true,id});
  }

  if(action==="updateEmployeePhone") {
    const employeeId=String(d.employeeId||""),phone=normalizePhone(d.phone);
    const branches=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(employeeId).all();
    const allowed=(branches.results||[]).filter(x=>canAccessBranch(user,x.branch_id));
    if(!allowed.length)return fail("אין הרשאה לעובד זה.",403);
    if(phone&&!/^9725\d{8}$/.test(phone))return fail("מספר הטלפון אינו תקין. יש להזין מספר נייד ישראלי.");
    const before=await db.prepare("SELECT id,name,phone FROM employees WHERE id=? AND active=1").bind(employeeId).first();
    if(!before)return fail("העובד לא נמצא.",404);
    await db.prepare("UPDATE employees SET phone=? WHERE id=?").bind(phone,employeeId).run();
    await audit(db,"user",user.id,allowed[0].branch_id,"employee.phone.update","employee",employeeId,before,{...before,phone});
    return json({ok:true,phone});
  }

  if(action==="removeEmployeeFromBranch") {
    const employeeId=String(d.employeeId||""),branchId=String(d.branchId||"");
    await needBranch(user,branchId);
    const employee=await db.prepare("SELECT id,name,active FROM employees WHERE id=?").bind(employeeId).first();
    if(!employee||!employee.active)return fail("העובד לא נמצא או כבר הוסר.",404);
    const relation=await db.prepare("SELECT 1 AS ok FROM employee_branches WHERE employee_id=? AND branch_id=?").bind(employeeId,branchId).first();
    if(!relation)return fail("העובד אינו משויך לסניף הזה.",404);
    await db.prepare("DELETE FROM employee_branches WHERE employee_id=? AND branch_id=?").bind(employeeId,branchId).run();
    const remaining=await db.prepare("SELECT COUNT(*) AS n FROM employee_branches WHERE employee_id=?").bind(employeeId).first();
    const archived=Number(remaining?.n||0)===0;
    if(archived){
      await db.prepare("UPDATE employees SET active=0 WHERE id=?").bind(employeeId).run();
      await db.prepare("UPDATE employee_links SET revoked_at=CURRENT_TIMESTAMP WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
    }
    await audit(db,"user",user.id,branchId,"employee.branch.remove","employee",employeeId,{branch_id:branchId,active:1},{branch_id:branchId,removed:true,archived});
    return json({ok:true,archived});
  }

  if(action==="createEmployeeLink") {
    const employeeId=String(d.employeeId||"");
    const branchRows=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(employeeId).all();
    const authorizedBranch=(branchRows.results||[]).find(x=>canAccessBranch(user,x.branch_id));
    const employee=await db.prepare("SELECT id,name,phone FROM employees WHERE id=? AND active=1").bind(employeeId).first();
    if(!employee||!authorizedBranch) return fail("אין הרשאה לעובד זה.",403);
    await db.prepare("UPDATE employee_links SET revoked_at=CURRENT_TIMESTAMP WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
    const token=randomToken(32),tokenHash=await sha256(token),linkId=randomId();
    await db.prepare("INSERT INTO employee_links(id,employee_id,token_hash) VALUES(?,?,?)").bind(linkId,employeeId,tokenHash).run();
    await audit(db,"user",user.id,authorizedBranch.branch_id,"employee.link.create","employee_link",linkId,null,{employeeId});
    const url=new URL(request.url).origin+"/?worker="+token;
    return json({ok:true,url,phone:employee.phone,name:employee.name});
  }

  if(action==="revokeEmployeeLink") {
    const employeeId=String(d.employeeId||"");
    const rows=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(employeeId).all();
    if(!(rows.results||[]).some(x=>canAccessBranch(user,x.branch_id)))return fail("אין הרשאה לעובד זה.",403);
    const old=await db.prepare("SELECT id,employee_id,revoked_at FROM employee_links WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).all();
    await db.prepare("UPDATE employee_links SET revoked_at=CURRENT_TIMESTAMP WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
    await audit(db,"user",user.id,rows.results[0]?.branch_id,"employee.link.revoke","employee_link",employeeId,old.results,{revoked:true});
    return json({ok:true});
  }

  if(action==="addAssignment") {
    const branchId=String(d.branchId||""),employeeId=String(d.employeeId||""),date=String(d.date||""),slot=String(d.slot||"");
    await needBranch(user,branchId);
    if(!validDate(date))return fail("תאריך לא תקין.");
    if(!["morning","evening","late","off"].includes(slot))return fail("סוג משמרת לא תקין.");
    if(!await assertEmployeeBranch(db,employeeId,branchId))return fail("העובד אינו משויך לסניף הזה.");
    const existingOff=await db.prepare("SELECT id FROM assignments WHERE employee_id=? AND shift_date=? AND slot='off'").bind(employeeId,date).first();
    if(slot!=="off"&&existingOff)return fail("העובד מסומן בחופש ביום הזה. הסר את החופש לפני שיבוץ.",409);
    const startTime=slot==="off"?"00:00":String(d.startTime||""),endTime=slot==="off"?"00:00":String(d.endTime||"");
    if(slot!=="off") {
      if(!validTime(startTime)||!validTime(endTime)||minutes(endTime)<=minutes(startTime))return fail("שעות המשמרת אינן תקינות.");
      const def=await db.prepare("SELECT 1 AS ok FROM schedule_defaults WHERE branch_id=? AND weekday=? AND slot=?").bind(branchId,new Date(date+"T12:00:00").getDay(),slot).first();
      if(!def)return fail("אין משמרת מסוג זה ביום שנבחר. שבת סגורה, ובשישי יש רק בוקר.");
      if(await hasOverlappingAssignment(db,employeeId,date,startTime,endTime))return fail("העובד כבר משובץ למשמרת חופפת, גם אם היא בסניף אחר.",409);
    }
    const id=randomId(),notes=String(d.notes||"").trim().slice(0,500);
    if(slot==="off") {
      const other=await db.prepare("SELECT * FROM assignments WHERE employee_id=? AND shift_date=?").bind(employeeId,date).all();
      const idsToCheck=(other.results||[]).map(x=>x.id);
      if(idsToCheck.length){
        const placeholders=idsToCheck.map(()=>"?").join(",");
        const logged=await db.prepare("SELECT id FROM attendance_records WHERE assignment_id IN ("+placeholders+") LIMIT 1").bind(...idsToCheck).first();
        if(logged)return fail("לא ניתן לסמן חופש: כבר קיים דיווח נוכחות לאחת המשמרות באותו יום.",409);
      }
      const statements=[
        db.prepare("DELETE FROM assignments WHERE employee_id=? AND shift_date=?").bind(employeeId,date),
        db.prepare("INSERT INTO assignments(id,employee_id,branch_id,shift_date,slot,start_time,end_time,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?)").bind(id,employeeId,branchId,date,slot,startTime,endTime,notes,user.id)
      ];
      await db.batch(statements);
      for(const old of other.results||[])await audit(db,"user",user.id,old.branch_id,"assignment.delete","assignment",old.id,old,null);
    } else {
      try {
        await db.prepare("INSERT INTO assignments(id,employee_id,branch_id,shift_date,slot,start_time,end_time,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?)")
          .bind(id,employeeId,branchId,date,slot,startTime,endTime,notes,user.id).run();
      } catch(e) {
        if(String(e.message).includes("UNIQUE")||String(e.message).includes("employee_day_off_conflict"))return fail("העובד כבר שובץ למשמרת הזו או מסומן בחופש בתאריך הזה. לא שיניתי את השיבוץ הקיים.",409);
        throw e;
      }
    }
    const after=await db.prepare("SELECT * FROM assignments WHERE id=?").bind(id).first();
    await audit(db,"user",user.id,branchId,"assignment.create","assignment",id,null,after);
    return json({ok:true,id,version:1});
  }

  if(action==="updateAssignment") {
    const id=String(d.id||""),expected=Number(d.version||0);
    const before=await db.prepare("SELECT * FROM assignments WHERE id=?").bind(id).first();
    if(!before||!canAccessBranch(user,before.branch_id))return fail("המשמרת לא קיימת או שאין הרשאה.",403);
    const logged=await db.prepare("SELECT id FROM attendance_records WHERE assignment_id=?").bind(id).first();
    if(logged)return fail("לא ניתן לשנות משמרת שכבר נרשם עבורה דיווח נוכחות. יש לטפל בדיווח מול מנהל.",409);
    if(expected!==before.version)return fail("מישהו עדכן את המשמרת מאז שפתחת אותה. הנתונים נטענו מחדש כדי למנוע דריסה.",409);
    const slot=String(d.slot||before.slot),start=slot==="off"?"00:00":String(d.startTime||""),end=slot==="off"?"00:00":String(d.endTime||"");
    if(!["morning","evening","late","off"].includes(slot))return fail("סוג משמרת לא תקין.");
    if(slot!=="off"&&(!validTime(start)||!validTime(end)||minutes(end)<=minutes(start)))return fail("השעות אינן תקינות.");
    const branchId=String(d.branchId||before.branch_id),employeeId=String(d.employeeId||before.employee_id),date=String(d.date||before.shift_date);
    if(!canAccessBranch(user,branchId)||!await assertEmployeeBranch(db,employeeId,branchId))return fail("אין הרשאה לסניף או לעובד שנבחר.",403);
    if(!validDate(date))return fail("תאריך לא תקין.");
    const updateStatement=db.prepare("UPDATE assignments SET employee_id=?,branch_id=?,shift_date=?,slot=?,start_time=?,end_time=?,notes=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=?")
      .bind(employeeId,branchId,date,slot,start,end,String(d.notes??before.notes).slice(0,500),id,expected);
    let result;
    if(slot==="off"){
      const others=await db.prepare("SELECT * FROM assignments WHERE employee_id=? AND shift_date=? AND id<>?").bind(employeeId,date,id).all();
      const batch=await db.batch([
        db.prepare("DELETE FROM assignments WHERE employee_id=? AND shift_date=? AND id<>?").bind(employeeId,date,id),
        updateStatement
      ]);
      result=batch[1];
      for(const old of others.results||[])await audit(db,"user",user.id,old.branch_id,"assignment.delete","assignment",old.id,old,null);
    }else{
      const off=await db.prepare("SELECT id FROM assignments WHERE employee_id=? AND shift_date=? AND slot='off' AND id<>?").bind(employeeId,date,id).first();
      if(off)return fail("העובד מסומן בחופש ביום הזה. הסר את החופש לפני שיבוץ.",409);
      const def=await db.prepare("SELECT 1 AS ok FROM schedule_defaults WHERE branch_id=? AND weekday=? AND slot=?").bind(branchId,new Date(date+"T12:00:00").getDay(),slot).first();
      if(!def)return fail("אין משמרת מסוג זה ביום שנבחר.");
      if(await hasOverlappingAssignment(db,employeeId,date,start,end,id))return fail("העובד כבר משובץ למשמרת חופפת, גם אם היא בסניף אחר.",409);
      result=await updateStatement.run();
    }
    if(!result?.meta?.changes)return fail("המשמרת השתנתה במקביל. רענן ונסה שוב.",409);
    const after=await db.prepare("SELECT * FROM assignments WHERE id=?").bind(id).first();
    await audit(db,"user",user.id,branchId,"assignment.update","assignment",id,before,after);
    return json({ok:true,version:after.version});
  }

  if(action==="deleteAssignment") {
    const before=await db.prepare("SELECT * FROM assignments WHERE id=?").bind(String(d.id||"")).first();
    if(!before||!canAccessBranch(user,before.branch_id))return fail("המשמרת לא קיימת או שאין הרשאה.",403);
    const logged=await db.prepare("SELECT id FROM attendance_records WHERE assignment_id=?").bind(before.id).first();
    if(logged)return fail("לא ניתן למחוק משמרת שכבר קיים עבורה דיווח נוכחות.",409);
    if(Number(d.version)!==before.version)return fail("המשמרת השתנתה מאז שפתחת אותה. רענן לפני מחיקה.",409);
    const result=await db.prepare("DELETE FROM assignments WHERE id=? AND version=?").bind(before.id,before.version).run();
    if(!result.meta?.changes)return fail("המשמרת השתנתה במקביל. לא בוצעה מחיקה.",409);
    await audit(db,"user",user.id,before.branch_id,"assignment.delete","assignment",before.id,before,null);
    return json({ok:true});
  }

  if(action==="reviewLeaveRequest") {
    const id=String(d.id||""),status=String(d.status||""),note=String(d.note||"").trim().slice(0,500);
    if(!["approved","rejected"].includes(status))return fail("סטטוס החלטה לא תקין.");
    const before=await db.prepare("SELECT * FROM leave_requests WHERE id=?").bind(id).first();
    if(!before||!canAccessBranch(user,before.branch_id))return fail("הבקשה לא נמצאה או שאין הרשאה.",403);
    if(before.status!=="pending")return fail("הבקשה כבר טופלה.",409);
    await db.prepare("UPDATE leave_requests SET status=?,manager_note=?,reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=? AND status='pending'").bind(status,note,user.id,id).run();
    if(status==="approved") {
      const count=(new Date(before.end_date+"T12:00:00Z")-new Date(before.start_date+"T12:00:00Z"))/86400000;
      const statements=[];
      for(let i=0;i<=count;i++){
        const date=new Date(before.start_date+"T12:00:00Z");date.setUTCDate(date.getUTCDate()+i);const day=date.toISOString().slice(0,10);
        const old=await db.prepare("SELECT id FROM availability WHERE employee_id=? AND available_date=?").bind(before.employee_id,day).first();
        const avId=old?.id||randomId();
        statements.push(db.prepare("INSERT INTO availability(id,employee_id,available_date,reason,created_by_type,created_by) VALUES(?,?,?,?,'user',?) ON CONFLICT(employee_id,available_date) DO UPDATE SET reason=excluded.reason,created_by_type='user',created_by=excluded.created_by,created_at=CURRENT_TIMESTAMP").bind(avId,before.employee_id,day,"חופשה שאושרה: "+before.reason,user.id));
      }
      for(let i=0;i<statements.length;i+=50)await db.batch(statements.slice(i,i+50));
    }
    const after=await db.prepare("SELECT * FROM leave_requests WHERE id=?").bind(id).first();
    await audit(db,"user",user.id,before.branch_id,"leave."+status,"leave_request",id,before,after);
    return json({ok:true,status});
  }
  if(action==="verifyAttendance") {
    const id=String(d.id||""),status=String(d.status||"");
    if(!["approved","needs_review"].includes(status))return fail("סטטוס נוכחות לא תקין.");
    const before=await db.prepare("SELECT * FROM attendance_records WHERE id=?").bind(id).first();
    if(!before||!canAccessBranch(user,before.branch_id))return fail("דיווח הנוכחות לא נמצא או שאין הרשאה.",403);
    if(!before.clock_out)return fail("העובד עדיין לא סיים את המשמרת.",409);
    await db.prepare("UPDATE attendance_records SET status=?,verified_by=?,verified_at=CURRENT_TIMESTAMP WHERE id=?").bind(status,user.id,id).run();
    const after=await db.prepare("SELECT * FROM attendance_records WHERE id=?").bind(id).first();
    await audit(db,"user",user.id,before.branch_id,"attendance."+status,"attendance",id,before,after);
    return json({ok:true,status});
  }
  if(action==="setAvailability") {
    const employeeId=String(d.employeeId||""),date=String(d.date||""),reason=String(d.reason||"").trim().slice(0,250),branchId=String(d.branchId||"");
    await needBranch(user,branchId);
    if(!validDate(date)||!await assertEmployeeBranch(db,employeeId,branchId))return fail("עובד או תאריך אינם תקינים.");
    const old=await db.prepare("SELECT * FROM availability WHERE employee_id=? AND available_date=?").bind(employeeId,date).first(),id=old?.id||randomId();
    await db.prepare("INSERT INTO availability(id,employee_id,available_date,reason,created_by_type,created_by) VALUES(?,?,?,?,'user',?) ON CONFLICT(employee_id,available_date) DO UPDATE SET reason=excluded.reason,created_by_type='user',created_by=excluded.created_by,created_at=CURRENT_TIMESTAMP")
      .bind(id,employeeId,date,reason,user.id).run();
    const after=await db.prepare("SELECT * FROM availability WHERE id=?").bind(id).first();
    await audit(db,"user",user.id,branchId,"availability.set","availability",id,old,after);
    return json({ok:true});
  }

  if(action==="updateScheduleDefault") {
    const branchId=String(d.branchId||""),weekday=Number(d.weekday),slot=String(d.slot||""),start=String(d.startTime||""),end=String(d.endTime||"");
    await needBranch(user,branchId);
    if(!Number.isInteger(weekday)||weekday<0||weekday>5||!["morning","evening","late"].includes(slot))return fail("יום או סוג משמרת אינם תקינים.");
    if(!validTime(start)||!validTime(end)||minutes(end)<=minutes(start))return fail("טווח השעות אינו תקין.");
    if(weekday!==4&&slot==="late")return fail("ערב מאוחר מוגדר רק ליום חמישי בפיילוט.");
    if(weekday===5&&slot!=="morning")return fail("ביום שישי מוגדרת משמרת בוקר בלבד.");
    const before=await db.prepare("SELECT * FROM schedule_defaults WHERE branch_id=? AND weekday=? AND slot=?").bind(branchId,weekday,slot).first();
    await db.prepare("INSERT INTO schedule_defaults(branch_id,weekday,slot,start_time,end_time) VALUES(?,?,?,?,?) ON CONFLICT(branch_id,weekday,slot) DO UPDATE SET start_time=excluded.start_time,end_time=excluded.end_time").bind(branchId,weekday,slot,start,end).run();
    const after=await db.prepare("SELECT * FROM schedule_defaults WHERE branch_id=? AND weekday=? AND slot=?").bind(branchId,weekday,slot).first();
    await audit(db,"user",user.id,branchId,"schedule_default.update","schedule_default",branchId+":"+weekday+":"+slot,before,after);
    return json({ok:true});
  }

  if(action==="setDayNote") {
    const branchId=String(d.branchId||""),date=String(d.date||""),text=String(d.text||"").trim().slice(0,1000);
    await needBranch(user,branchId);
    if(!validDate(date))return fail("תאריך לא תקין.");
    const before=await db.prepare("SELECT * FROM day_notes WHERE branch_id=? AND note_date=?").bind(branchId,date).first();
    if(!text)await db.prepare("DELETE FROM day_notes WHERE branch_id=? AND note_date=?").bind(branchId,date).run();
    else await db.prepare("INSERT INTO day_notes(branch_id,note_date,text,updated_by) VALUES(?,?,?,?) ON CONFLICT(branch_id,note_date) DO UPDATE SET text=excluded.text,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").bind(branchId,date,text,user.id).run();
    const after=await db.prepare("SELECT * FROM day_notes WHERE branch_id=? AND note_date=?").bind(branchId,date).first();
    await audit(db,"user",user.id,branchId,"day_note.save","day_note",branchId+":"+date,before,after);
    return json({ok:true});
  }

  if(action==="copyPreviousWeek") {
    const branchId=String(d.branchId||""),weekStart=String(d.weekStart||"");
    await needBranch(user,branchId);
    if(!validDate(weekStart))return fail("תאריך השבוע אינו תקין.");
    const previous=new Date(weekStart+"T12:00:00");previous.setDate(previous.getDate()-7);
    const from=previous.toISOString().slice(0,10),prior=await db.prepare("SELECT * FROM assignments WHERE branch_id=? AND shift_date BETWEEN ? AND date(?, '+6 day') AND slot<>'off'").bind(branchId,from,from).all();
    let copied=0,skipped=0;
    for(const row of prior.results||[]) {
      const target=new Date(row.shift_date+"T12:00:00");target.setDate(target.getDate()+7);const date=target.toISOString().slice(0,10);
      const exists=await db.prepare("SELECT id FROM assignments WHERE employee_id=? AND shift_date=? AND slot=?").bind(row.employee_id,date,row.slot).first();
      const off=await db.prepare("SELECT id FROM assignments WHERE employee_id=? AND shift_date=? AND slot='off'").bind(row.employee_id,date).first();
      if(exists||off){skipped++;continue}
      const id=randomId();
      try {
        await db.prepare("INSERT INTO assignments(id,employee_id,branch_id,shift_date,slot,start_time,end_time,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?)")
          .bind(id,row.employee_id,branchId,date,row.slot,row.start_time,row.end_time,row.notes,user.id).run();
        const after=await db.prepare("SELECT * FROM assignments WHERE id=?").bind(id).first();
        await audit(db,"user",user.id,branchId,"assignment.copy","assignment",id,null,after);copied++;
      } catch { skipped++; }
    }
    return json({ok:true,copied,skipped});
  }

  if(action==="markSent") {
    const employeeId=String(d.employeeId||""),weekStart=String(d.weekStart||""),branchId=String(d.branchId||"");
    await needBranch(user,branchId);
    if(!validDate(weekStart)||!await assertEmployeeBranch(db,employeeId,branchId))return fail("עובד או שבוע אינם תקינים.");
    const old=await db.prepare("SELECT * FROM confirmations WHERE employee_id=? AND week_start=?").bind(employeeId,weekStart).first();
    await db.prepare("INSERT INTO confirmations(employee_id,week_start,status,note) VALUES(?,?,'sent','') ON CONFLICT(employee_id,week_start) DO UPDATE SET status=CASE WHEN confirmations.status='confirmed' THEN 'confirmed' ELSE 'sent' END,updated_at=CURRENT_TIMESTAMP").bind(employeeId,weekStart).run();
    const after=await db.prepare("SELECT * FROM confirmations WHERE employee_id=? AND week_start=?").bind(employeeId,weekStart).first();
    await audit(db,"user",user.id,branchId,"confirmation.sent","confirmation",employeeId+":"+weekStart,old,after);
    return json({ok:true});
  }

  if(action==="undoLast") {
    const branchId=String(d.branchId||"");
    await needBranch(user,branchId);
    const log=await db.prepare("SELECT l.* FROM audit_log l WHERE l.branch_id=? AND l.entity='assignment' AND l.action IN ('assignment.create','assignment.update','assignment.delete','assignment.copy') AND NOT EXISTS (SELECT 1 FROM audit_log u WHERE u.action='assignment.undo' AND u.entity_id=l.id) ORDER BY l.created_at DESC LIMIT 1").bind(branchId).first();
    if(!log)return fail("אין שינוי שיבוץ אחרון שאפשר לבטל.");
    const before=log.before_json?JSON.parse(log.before_json):null,after=log.after_json?JSON.parse(log.after_json):null;
    const logged=await db.prepare("SELECT id FROM attendance_records WHERE assignment_id=?").bind(log.entity_id).first();
    if(logged)return fail("לא ניתן לבטל שינוי של משמרת שכבר קיים עבורה דיווח נוכחות.",409);
    if(log.action==="assignment.create"||log.action==="assignment.copy") {
      if(after)await db.prepare("DELETE FROM assignments WHERE id=? AND version=?").bind(log.entity_id,after.version).run();
    } else if(log.action==="assignment.update") {
      const current=await db.prepare("SELECT version FROM assignments WHERE id=?").bind(log.entity_id).first();
      if(!current||!before)return fail("אי אפשר לבטל: המשמרת השתנתה מאז.",409);
      const res=await db.prepare("UPDATE assignments SET employee_id=?,branch_id=?,shift_date=?,slot=?,start_time=?,end_time=?,notes=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=?")
        .bind(before.employee_id,before.branch_id,before.shift_date,before.slot,before.start_time,before.end_time,before.notes,log.entity_id,current.version).run();
      if(!res.meta?.changes)return fail("אי אפשר לבטל: המשמרת השתנתה במקביל.",409);
    } else if(log.action==="assignment.delete") {
      if(!before)return fail("אין נתוני שחזור.");
      await db.prepare("INSERT INTO assignments(id,employee_id,branch_id,shift_date,slot,start_time,end_time,notes,version,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)")
        .bind(before.id,before.employee_id,before.branch_id,before.shift_date,before.slot,before.start_time,before.end_time,before.notes,(before.version||1)+1,user.id).run();
    }
    await audit(db,"user",user.id,branchId,"assignment.undo","audit",log.id,{action:log.action,before,after},{undone:true});
    return json({ok:true});
  }

  if(action==="deactivateEmployee") {
    if(!isOwner(user))return fail("רק בעל הרשת יכול למחוק עובד.",403);
    const employeeId=String(d.employeeId||""),rows=await db.prepare("SELECT branch_id FROM employee_branches WHERE employee_id=?").bind(employeeId).all();
    if(!(rows.results||[]).some(x=>canAccessBranch(user,x.branch_id)))return fail("אין הרשאה לעובד זה.",403);
    const before=await db.prepare("SELECT * FROM employees WHERE id=?").bind(employeeId).first();
    if(!before)return fail("העובד לא נמצא.",404);
    await db.prepare("UPDATE employees SET active=0 WHERE id=?").bind(employeeId).run();
    await db.prepare("UPDATE employee_links SET revoked_at=CURRENT_TIMESTAMP WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
    await audit(db,"user",user.id,rows.results[0]?.branch_id,"employee.deactivate","employee",employeeId,before,{...before,active:0});
    return json({ok:true});
  }

  return fail("פעולה לא מוכרת.",400);
 } catch(e) {
   const msg=String(e?.message||"שגיאת שרת");
   if(msg.includes("UNIQUE constraint failed: assignments.employee_id"))return fail("העובד כבר שובץ לאותה משמרת באותו יום בסניף אחר. השיבוץ הקיים נשמר.",409);
   if(msg.includes("employee_day_off_conflict"))return fail("העובד מסומן בחופש בתאריך הזה. השיבוץ לא נשמר.",409);
   return fail(msg,e.status||500);
 }
}
