export const PILOT_BRANCHES=[
 {id:"beitar-a",name:"ביתר עילית A"},
 {id:"beitar-b",name:"ביתר עילית B"},
 {id:"beit-shemesh-a",name:"בית שמש רמה א׳"},
 {id:"beit-shemesh-d",name:"בית שמש רמה ד׳"},
 {id:"beit-shemesh-naimi",name:"בית שמש נעימי"},
 {id:"tzfat",name:"צפת"},
 {id:"tel-aviv",name:"תל אביב"},
 {id:"modiin-illit",name:"קריית ספר"},
 {id:"modiin",name:"מודיעין"},
 {id:"ashdod-g",name:"אשדוד רובע ג׳"},
 {id:"ashdod-z",name:"אשדוד רובע ז׳"},
 {id:"bnei-brak",name:"בני ברק"},
 {id:"petah-tikva",name:"פתח תקווה"},
 {id:"rehovot",name:"רחובות"}
];
export const json=(v,s=200,h={})=>new Response(JSON.stringify(v),{status:s,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...h}});
export const fail=(m,s=400)=>json({error:m},s);
export const randomId=()=>crypto.randomUUID();
export function base64url(bytes){let b="";for(const x of bytes)b+=String.fromCharCode(x);return btoa(b).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"")}
export const randomToken=(n=32)=>{const b=new Uint8Array(n);crypto.getRandomValues(b);return base64url(b)};
export async function sha256(v){return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))))}
export async function safeEqual(a,b){const x=new TextEncoder().encode(String(a)),y=new TextEncoder().encode(String(b));if(x.length!==y.length)return false;let d=0;for(let i=0;i<x.length;i++)d|=x[i]^y[i];return d===0}
export async function hashPassword(password){const salt=crypto.getRandomValues(new Uint8Array(16)),rounds=100000,key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]),bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations:rounds},key,256);return "pbkdf2$"+rounds+"$"+base64url(salt)+"$"+base64url(new Uint8Array(bits))}
export async function verifyPassword(password,stored){try{const [kind,rounds,saltText,expected]=String(stored).split("$");if(kind!=="pbkdf2"||Number(rounds)<100000)return false;const saltText2=saltText.replace(/-/g,"+").replace(/_/g,"/"),salt=Uint8Array.from(atob(saltText2+"=".repeat((4-saltText2.length%4)%4)),c=>c.charCodeAt(0)),key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]),bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt,iterations:Number(rounds)},key,256);return safeEqual(base64url(new Uint8Array(bits)),expected)}catch{return false}}
export function cookieValue(req,name){for(const part of (req.headers.get("Cookie")||"").split(";")){const [k,...v]=part.trim().split("=");if(k===name)return v.join("=")}return ""}
export const sessionCookie=t=>"bc_session="+t+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=1209600";
export const clearSessionCookie=()=>"bc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
export function checkSameOrigin(req){const o=req.headers.get("Origin");if(o&&o!==new URL(req.url).origin)throw Error("בקשה ממקור לא מורשה")}
// Cache only completed initialization, never an in-flight Promise.
// Cloudflare may reuse an isolate across requests; awaiting a Promise created
// by a previous request can trigger handle_cross_request_promise_resolution.
const schemaCache = new WeakSet();
export async function ensureSchema(env){
 if(!env.DB)throw Error("חיבור D1 בשם DB לא מוגדר ב-Cloudflare Pages");
 const db=env.DB;
 if(schemaCache.has(db))return db;
 await (async()=>{
  const sql=[
  "CREATE TABLE IF NOT EXISTS branches(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL COLLATE NOCASE UNIQUE,role TEXT NOT NULL CHECK(role IN ('owner','manager')),password_hash TEXT NOT NULL,must_change_password INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS user_branches(user_id TEXT NOT NULL,branch_id TEXT NOT NULL,PRIMARY KEY(user_id,branch_id),FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(branch_id) REFERENCES branches(id))",
  "CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY,name TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS employee_branches(employee_id TEXT NOT NULL,branch_id TEXT NOT NULL,PRIMARY KEY(employee_id,branch_id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(branch_id) REFERENCES branches(id))",
  "CREATE TABLE IF NOT EXISTS employee_links(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,revoked_at TEXT,FOREIGN KEY(employee_id) REFERENCES employees(id))",
  "CREATE TABLE IF NOT EXISTS schedule_defaults(branch_id TEXT NOT NULL,weekday INTEGER NOT NULL,slot TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,PRIMARY KEY(branch_id,weekday,slot))",
  "CREATE TABLE IF NOT EXISTS assignments(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,branch_id TEXT NOT NULL,shift_date TEXT NOT NULL,slot TEXT NOT NULL,start_time TEXT NOT NULL,end_time TEXT NOT NULL,notes TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,created_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(branch_id) REFERENCES branches(id))",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_employee_date_slot ON assignments(employee_id,shift_date,slot) WHERE slot<>'off'",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_employee_day_off ON assignments(employee_id,shift_date) WHERE slot='off'",
  "CREATE TRIGGER IF NOT EXISTS trg_shift_blocked_by_day_off_insert BEFORE INSERT ON assignments WHEN NEW.slot<>'off' AND EXISTS(SELECT 1 FROM assignments WHERE employee_id=NEW.employee_id AND shift_date=NEW.shift_date AND slot='off') BEGIN SELECT RAISE(ABORT,'employee_day_off_conflict'); END",
  "CREATE TRIGGER IF NOT EXISTS trg_day_off_blocked_by_shifts_insert BEFORE INSERT ON assignments WHEN NEW.slot='off' AND EXISTS(SELECT 1 FROM assignments WHERE employee_id=NEW.employee_id AND shift_date=NEW.shift_date AND slot<>'off') BEGIN SELECT RAISE(ABORT,'employee_day_off_conflict'); END",
  "CREATE TRIGGER IF NOT EXISTS trg_shift_blocked_by_day_off_update BEFORE UPDATE ON assignments WHEN NEW.slot<>'off' AND EXISTS(SELECT 1 FROM assignments WHERE employee_id=NEW.employee_id AND shift_date=NEW.shift_date AND slot='off' AND id<>NEW.id) BEGIN SELECT RAISE(ABORT,'employee_day_off_conflict'); END",
  "CREATE TRIGGER IF NOT EXISTS trg_day_off_blocked_by_shifts_update BEFORE UPDATE ON assignments WHEN NEW.slot='off' AND EXISTS(SELECT 1 FROM assignments WHERE employee_id=NEW.employee_id AND shift_date=NEW.shift_date AND slot<>'off' AND id<>NEW.id) BEGIN SELECT RAISE(ABORT,'employee_day_off_conflict'); END",
  "CREATE INDEX IF NOT EXISTS idx_assignments_date_branch ON assignments(shift_date,branch_id)",
  "CREATE INDEX IF NOT EXISTS idx_assignments_branch_date ON assignments(branch_id,shift_date)",
  "CREATE INDEX IF NOT EXISTS idx_assignments_employee_date ON assignments(employee_id,shift_date)",
  "CREATE TABLE IF NOT EXISTS availability(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,available_date TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',created_by_type TEXT NOT NULL,created_by TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(employee_id,available_date))",
  "CREATE INDEX IF NOT EXISTS idx_availability_employee_date ON availability(employee_id,available_date)",
  "CREATE TABLE IF NOT EXISTS confirmations(employee_id TEXT NOT NULL,week_start TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('sent','confirmed','constraint')),note TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(employee_id,week_start))",
  "CREATE TABLE IF NOT EXISTS day_notes(branch_id TEXT NOT NULL,note_date TEXT NOT NULL,text TEXT NOT NULL,updated_by TEXT NOT NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(branch_id,note_date))",
  "CREATE TABLE IF NOT EXISTS leave_requests(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,branch_id TEXT NOT NULL,start_date TEXT NOT NULL,end_date TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),manager_note TEXT NOT NULL DEFAULT '',reviewed_by TEXT,reviewed_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(branch_id) REFERENCES branches(id))",
  "CREATE INDEX IF NOT EXISTS idx_leave_requests_branch_dates ON leave_requests(branch_id,status,start_date,end_date)",
  "CREATE INDEX IF NOT EXISTS idx_leave_requests_employee_dates ON leave_requests(employee_id,start_date,end_date)",
  "CREATE TABLE IF NOT EXISTS attendance_records(id TEXT PRIMARY KEY,assignment_id TEXT NOT NULL UNIQUE,employee_id TEXT NOT NULL,branch_id TEXT NOT NULL,clock_in TEXT NOT NULL,clock_out TEXT,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','needs_review')),verified_by TEXT,verified_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(assignment_id) REFERENCES assignments(id),FOREIGN KEY(employee_id) REFERENCES employees(id),FOREIGN KEY(branch_id) REFERENCES branches(id))",
  "CREATE INDEX IF NOT EXISTS idx_attendance_branch_date ON attendance_records(branch_id,clock_in)",
  "CREATE INDEX IF NOT EXISTS idx_attendance_employee_date ON attendance_records(employee_id,clock_in)",
  "CREATE TABLE IF NOT EXISTS audit_log(id TEXT PRIMARY KEY,actor_type TEXT NOT NULL,actor_id TEXT NOT NULL,branch_id TEXT,action TEXT NOT NULL,entity TEXT NOT NULL,entity_id TEXT NOT NULL,before_json TEXT,after_json TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS idx_audit_branch_date ON audit_log(branch_id,created_at)",
  "CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,expires_at TEXT NOT NULL,revoked_at TEXT,FOREIGN KEY(user_id) REFERENCES users(id))",
  "CREATE TABLE IF NOT EXISTS login_attempts(attempt_key TEXT NOT NULL,attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS push_subscriptions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,endpoint TEXT NOT NULL UNIQUE,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  "CREATE INDEX IF NOT EXISTS idx_employee_branches_branch_employee ON employee_branches(branch_id,employee_id)",
  "CREATE INDEX IF NOT EXISTS idx_employee_links_employee_revoked_created ON employee_links(employee_id,revoked_at,created_at)"
  ];
  await db.batch(sql.map(statement=>db.prepare(statement)));
  const defaults=[[0,"morning","09:00","17:00"],[0,"evening","14:00","22:00"],[1,"morning","09:00","17:00"],[1,"evening","14:00","22:00"],[2,"morning","09:00","17:00"],[2,"evening","14:00","22:00"],[3,"morning","09:00","17:00"],[3,"evening","14:00","22:00"],[4,"morning","09:00","17:00"],[4,"evening","14:00","23:00"],[4,"late","18:00","23:00"],[5,"morning","07:30","14:00"]];
  const initialStatements=[];
  for(const b of PILOT_BRANCHES)initialStatements.push(db.prepare("INSERT OR IGNORE INTO branches(id,name,active) VALUES(?,?,1)").bind(b.id,b.name));
  for(const b of PILOT_BRANCHES)for(const d of defaults)initialStatements.push(db.prepare("INSERT OR IGNORE INTO schedule_defaults(branch_id,weekday,slot,start_time,end_time) VALUES(?,?,?,?,?)").bind(b.id,...d));
  for(let i=0;i<initialStatements.length;i+=50)await db.batch(initialStatements.slice(i,i+50));
  // The Beitar B branch manager also oversees Beitar A; keep this assignment idempotent.
  await db.prepare("INSERT OR IGNORE INTO user_branches(user_id,branch_id) SELECT u.id,b.id FROM users u JOIN branches b ON b.id IN ('beitar-a','beitar-b') WHERE lower(u.email)='mgr_beitar_b' AND u.role='manager'").run();
 })();
 schemaCache.add(db);
 return db;
}
export async function getSession(req,db){const raw=cookieValue(req,"bc_session");if(!raw)return null;const th=await sha256(raw),r=await db.prepare("SELECT u.id,u.name,u.email,u.role,u.must_change_password,s.id AS session_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>datetime('now') AND u.active=1").bind(th).first();if(!r)return null;const a=await db.prepare("SELECT branch_id FROM user_branches WHERE user_id=?").bind(r.id).all();return{id:r.id,name:r.name,email:r.email,role:r.role,mustChangePassword:!!r.must_change_password,sessionId:r.session_id,branchIds:(a.results||[]).map(x=>x.branch_id)}}
export async function createSession(db,userId){const token=randomToken(32),th=await sha256(token),expires=new Date(Date.now()+14*86400000).toISOString().replace("T"," ").slice(0,19);await db.prepare("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,?)").bind(randomId(),userId,th,expires).run();return token}
export async function audit(db,actorType,actorId,branchId,action,entity,entityId,before,after){await db.prepare("INSERT INTO audit_log(id,actor_type,actor_id,branch_id,action,entity,entity_id,before_json,after_json) VALUES(?,?,?,?,?,?,?,?,?)").bind(randomId(),actorType,actorId,branchId||null,action,entity,entityId,before==null?null:JSON.stringify(before),after==null?null:JSON.stringify(after)).run()}
export function normalizePhone(v){let d=String(v||"").replace(/\D/g,"");if(d.startsWith("00"))d=d.slice(2);if(d.startsWith("0"))d="972"+d.slice(1);if(d.startsWith("5")&&d.length===9)d="972"+d;return d}
export const validDate=v=>{const s=String(v||"");if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const [y,m,d]=s.split("-").map(Number),x=new Date(Date.UTC(y,m-1,d));return x.getUTCFullYear()===y&&x.getUTCMonth()===m-1&&x.getUTCDate()===d};
export const validTime=v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v||""));
export const minutes=v=>{const [h,m]=String(v).split(":").map(Number);return h*60+m};
export const isOwner=u=>!!u&&u.role==="owner";
export const canAccessBranch=(u,b)=>isOwner(u)||u.branchIds.includes(b);
export async function assertEmployeeBranch(db,e,b){return !!(await db.prepare("SELECT 1 AS ok FROM employee_branches WHERE employee_id=? AND branch_id=?").bind(e,b).first())}
