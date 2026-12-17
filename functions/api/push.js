import {ensureSchema,json,fail,randomId,getSession,checkSameOrigin} from "../_lib/core.js";
import {getVapidPublicKey} from "../_lib/webpush.js";

function allowedEndpoint(value){
  try{
    const url=new URL(value);
    if(url.protocol!=="https:")return false;
    const host=url.hostname.toLowerCase();
    return host==="fcm.googleapis.com"||host.endsWith(".push.apple.com")||host==="push.apple.com"||host.endsWith(".push.services.mozilla.com");
  }catch{return false}
}
export async function onRequestGet({request,env}){
  try{
    const db=await ensureSchema(env);
    const user=await getSession(request,db);
    if(!user)return fail("צריך להתחבר כדי להפעיל התראות.",401);
    return json({publicKey:await getVapidPublicKey(db)});
  }catch(error){return fail(error.message||"לא ניתן להכין התראות.",500)}
}
export async function onRequestPost({request,env}){
  try{
    checkSameOrigin(request);
    const db=await ensureSchema(env);
    const user=await getSession(request,db);
    if(!user)return fail("פג תוקף הכניסה. יש להתחבר מחדש.",401);
    const data=await request.json();
    if(data.action==="subscribe"){
      const subscription=data.subscription||{};
      const endpoint=String(subscription.endpoint||"");
      const p256dh=String(subscription.keys?.p256dh||"");
      const auth=String(subscription.keys?.auth||"");
      if(!allowedEndpoint(endpoint)||endpoint.length>4096||p256dh.length<80||auth.length<16||p256dh.length>256||auth.length>128){
        return fail("פרטי ההרשמה להתראות אינם תקינים.");
      }
      await db.prepare("INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=CURRENT_TIMESTAMP")
        .bind(randomId(),user.id,endpoint,p256dh,auth).run();
      return json({ok:true});
    }
    if(data.action==="unsubscribe"){
      const endpoint=String(data.endpoint||"");
      if(!endpoint)return fail("לא נמסר קישור הרשמה.");
      await db.prepare("DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?").bind(user.id,endpoint).run();
      return json({ok:true});
    }
    return fail("פעולת התראות לא מוכרת.",400);
  }catch(error){return fail(error.message||"הפעלת ההתראות נכשלה.",500)}
}
