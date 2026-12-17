import { ensureSchema,json,fail,randomId,sha256,safeEqual,hashPassword,verifyPassword,createSession,getSession,sessionCookie,clearSessionCookie,checkSameOrigin,audit } from "../_lib/core.js";

export async function onRequestGet({request,env}) {
  try {
    const db=await ensureSchema(env);
    const count=await db.prepare("SELECT COUNT(*) AS n FROM users").first();
    const user=await getSession(request,db);
    return json({setupRequired:!count?.n,authenticated:!!user,user:user?{id:user.id,name:user.name,email:user.email,role:user.role,mustChangePassword:user.mustChangePassword,branchIds:user.branchIds}:null});
  } catch(e) { return fail(e.message||"שגיאת שרת",500); }
}

export async function onRequestPost({request,env}) {
  try {
    checkSameOrigin(request);
    const db=await ensureSchema(env);
    const d=await request.json();
    const action=String(d.action||"");
    if(action==="setup") {
      const count=await db.prepare("SELECT COUNT(*) AS n FROM users").first();
      if(count?.n) return fail("המערכת כבר הוגדרה. יש להתחבר.",409);
      if(!env.BOOTSTRAP_SECRET) return fail("נדרשת הגדרת BOOTSTRAP_SECRET ב-Cloudflare לפני יצירת מנהל ראשי.",503);
      const secret=String(d.setupSecret||"");
      if(!await safeEqual(secret,env.BOOTSTRAP_SECRET)) return fail("קוד ההקמה אינו נכון.",401);
      const name=String(d.name||"").trim(),email=String(d.email||"").trim().toLowerCase(),password=String(d.password||"");
      if(name.length<2||name.length>80) return fail("יש להזין שם מלא.");
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>190) return fail("כתובת האימייל אינה תקינה.");
      if(!/^\d{5}$/.test(password)) return fail("סיסמת מנהל חייבת להכיל בדיוק 5 ספרות.");
      const id=randomId();
      const created=await db.prepare("INSERT INTO users(id,name,email,role,password_hash,must_change_password) SELECT ?,?,?, 'owner', ?,0 WHERE NOT EXISTS (SELECT 1 FROM users)")
        .bind(id,name,email,await hashPassword(password)).run();
      if(!created.meta?.changes) return fail("חשבון כבר הוגדר. יש להתחבר.",409);
      await audit(db,"user",id,null,"setup","user",id,null,{id,name,email,role:"owner"});
      const token=await createSession(db,id);
      return json({ok:true,user:{id,name,email,role:"owner",branchIds:[]}},200,{"Set-Cookie":sessionCookie(token)});
    }
    if(action==="login") {
      const email=String(d.email||"").trim().toLowerCase(),password=String(d.password||"");
      const ip=request.headers.get("CF-Connecting-IP")||"unknown";
      const key=await sha256(ip+"|"+email);
      const attempts=await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE attempt_key=? AND attempted_at>datetime('now','-15 minutes')").bind(key).first();
      if(Number(attempts?.n||0)>=8) return fail("יותר מדי ניסיונות כניסה. נסה שוב בעוד 15 דקות.",429);
      const row=await db.prepare("SELECT * FROM users WHERE email=? AND active=1").bind(email).first();
      if(!row||!await verifyPassword(password,row.password_hash)) {
        await db.prepare("INSERT INTO login_attempts(attempt_key) VALUES(?)").bind(key).run();
        return fail("שם המשתמש או הסיסמה אינם נכונים.",401);
      }
      await db.prepare("DELETE FROM login_attempts WHERE attempt_key=?").bind(key).run();
      const token=await createSession(db,row.id);
      const user=await getSession(new Request(request.url,{headers:{"Cookie":"bc_session="+token}}),db);
      return json({ok:true,user:{id:user.id,name:user.name,email:user.email,role:user.role,mustChangePassword:user.mustChangePassword,branchIds:user.branchIds}},200,{"Set-Cookie":sessionCookie(token)});
    }
    if(action==="logout") {
      const user=await getSession(request,db);
      if(user) await db.prepare("UPDATE sessions SET revoked_at=CURRENT_TIMESTAMP WHERE id=?").bind(user.sessionId).run();
      return json({ok:true},200,{"Set-Cookie":clearSessionCookie()});
    }
    const user=await getSession(request,db);
    if(!user) return fail("צריך להתחבר כדי לבצע פעולה זו.",401);
    if(action==="me") return json({user:{id:user.id,name:user.name,email:user.email,role:user.role,mustChangePassword:user.mustChangePassword,branchIds:user.branchIds}});
    if(action==="changePassword") {
      const current=String(d.currentPassword||""),next=String(d.newPassword||"");
      if(!/^\d{5}$/.test(next)) return fail("הסיסמה החדשה חייבת להכיל בדיוק 5 ספרות.");
      const row=await db.prepare("SELECT password_hash FROM users WHERE id=?").bind(user.id).first();
      if(!row||!await verifyPassword(current,row.password_hash)) return fail("הסיסמה הנוכחית אינה נכונה.",401);
      await db.prepare("UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?").bind(await hashPassword(next),user.id).run();
      await db.prepare("UPDATE sessions SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND id<>?").bind(user.id,user.sessionId).run();
      await audit(db,"user",user.id,null,"password.change","user",user.id,null,{changed:true});
      return json({ok:true});
    }
    if(action==="createManager") {
      if(user.role!=="owner") return fail("רק בעל הרשת יכול ליצור מנהלי סניפים.",403);
      const name=String(d.name||"").trim(),email=String(d.email||"").trim().toLowerCase(),password=String(d.password||"");
      const branchIds=Array.isArray(d.branchIds)?[...new Set(d.branchIds.map(String))]:[];
      if(name.length<2||name.length>80||!/^[a-z0-9._-]{4,40}$/i.test(email)) return fail("יש להזין שם משתמש באנגלית באורך 4 עד 40 תווים.");
      if(!/^\d{5}$/.test(password)) return fail("סיסמת מנהל חייבת להכיל בדיוק 5 ספרות.");
      if(!branchIds.length||branchIds.length>10) return fail("יש לבחור לפחות סניף אחד.");
      for(const id of branchIds) { const b=await db.prepare("SELECT id FROM branches WHERE id=? AND active=1").bind(id).first();if(!b)return fail("נבחר סניף שאינו פעיל."); }
      const id=randomId();
      await db.prepare("INSERT INTO users(id,name,email,role,password_hash,must_change_password) VALUES(?,?,?,'manager',?,0)")
        .bind(id,name,email,await hashPassword(password)).run();
      for(const branchId of branchIds) await db.prepare("INSERT INTO user_branches(user_id,branch_id) VALUES(?,?)").bind(id,branchId).run();
      await audit(db,"user",user.id,null,"manager.create","user",id,null,{id,name,email,role:"manager",branchIds});
      return json({ok:true,id});
    }
    if(action==="generateBranchCredentials") {
      if(user.role!=="owner") return fail("רק בעל הרשת יכול להפיק חשבונות למנהלי סניפים.",403);
      function generatedPassword(length=5) {
        const bytes=new Uint8Array(length);crypto.getRandomValues(bytes);
        let out="";for(const byte of bytes)out+=String(byte % 10);return out;
      }
      const branches=await db.prepare("SELECT id,name FROM branches WHERE active=1 ORDER BY name").all();
      for(const branch of branches.results||[]) {
        const reserved="mgr_"+branch.id.replace(/[^a-z0-9]+/gi,"_").toLowerCase();
        const existing=await db.prepare("SELECT role FROM users WHERE email=?").bind(reserved).first();
        if(existing&&existing.role!=="manager")return fail("שם משתמש שמור כבר לחשבון שאינו מנהל: "+reserved+". לא בוצע שינוי.",409);
      }
      const credentials=[];
      for(const branch of branches.results||[]) {
        const username="mgr_"+branch.id.replace(/[^a-z0-9]+/gi,"_").toLowerCase();
        const password=generatedPassword(),passwordHash=await hashPassword(password);
        let account=await db.prepare("SELECT id FROM users WHERE email=?").bind(username).first();
        let managerId;
        if(account) {
          managerId=account.id;
          await db.prepare("UPDATE users SET name=?,role='manager',password_hash=?,must_change_password=0,active=1 WHERE id=?")
            .bind("מנהל/ת "+branch.name,passwordHash,managerId).run();
          await db.prepare("DELETE FROM user_branches WHERE user_id=?").bind(managerId).run();
          await db.prepare("UPDATE sessions SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND revoked_at IS NULL").bind(managerId).run();
        } else {
          managerId=randomId();
          await db.prepare("INSERT INTO users(id,name,email,role,password_hash,must_change_password) VALUES(?,?,?,'manager',?,0)")
            .bind(managerId,"מנהל/ת "+branch.name,username,passwordHash).run();
        }
        const managerBranchIds=branch.id==="beitar-b"?["beitar-a","beitar-b"]:[branch.id];
        for(const managerBranchId of managerBranchIds) {
          await db.prepare("INSERT OR IGNORE INTO user_branches(user_id,branch_id) VALUES(?,?)").bind(managerId,managerBranchId).run();
        }
        await audit(db,"user",user.id,branch.id,"manager.credentials.generate","user",managerId,null,{username,branch_ids:managerBranchIds});
        credentials.push({branchId:branch.id,branchName:branch.name,username,password});
      }
      return json({ok:true,credentials,warning:"הסיסמאות מוצגות כעת פעם אחת. יש לשמור את הרשימה במקום מאובטח."});
    }
    if(action==="listManagers") {
      if(user.role!=="owner") return fail("אין הרשאה.",403);
      const rows=await db.prepare("SELECT u.id,u.name,u.email,u.active,ub.branch_id,b.name AS branch_name FROM users u LEFT JOIN user_branches ub ON ub.user_id=u.id LEFT JOIN branches b ON b.id=ub.branch_id WHERE u.role='manager' ORDER BY u.name,b.name").all();
      return json({managers:rows.results||[]});
    }
    return fail("פעולה לא מוכרת.",400);
  } catch(e) {
    const message=String(e?.message||"שגיאת שרת");
    if(message.includes("UNIQUE constraint failed: users.email")) return fail("כבר קיים משתמש עם האימייל הזה.",409);
    return fail(message,500);
  }
}
