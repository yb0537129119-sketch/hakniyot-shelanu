const encoder=new TextEncoder();
const utf8=value=>encoder.encode(value);
function concatBytes(...parts){
  const length=parts.reduce((sum,part)=>sum+part.length,0);
  const out=new Uint8Array(length);let offset=0;
  for(const part of parts){out.set(part,offset);offset+=part.length}
  return out;
}
function toBase64Url(bytes){
  let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");
}
function fromBase64Url(value){
  const normalized=String(value).replace(/-/g,"+").replace(/_/g,"/");
  const padded=normalized+"=".repeat((4-normalized.length%4)%4);
  const binary=atob(padded);
  return Uint8Array.from(binary,char=>char.charCodeAt(0));
}
async function hmacSha256(secret,data){
  const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC",key,data));
}
async function hkdfExtract(salt,ikm){return hmacSha256(salt,ikm)}
async function hkdfExpand(prk,info,length){
  let previous=new Uint8Array(0),output=new Uint8Array(0),counter=1;
  while(output.length<length){
    previous=await hmacSha256(prk,concatBytes(previous,info,new Uint8Array([counter++])));
    output=concatBytes(output,previous);
  }
  return output.slice(0,length);
}
async function getVapidKeys(db){
  const setting=await db.prepare("SELECT value FROM app_settings WHERE key='push_vapid_keypair_v1'").first();
  if(setting?.value)return JSON.parse(setting.value);
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const publicKey=toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw",pair.publicKey)));
  const privateKey=toBase64Url(new Uint8Array(await crypto.subtle.exportKey("pkcs8",pair.privateKey)));
  const value=JSON.stringify({publicKey,privateKey});
  await db.prepare("INSERT OR IGNORE INTO app_settings(key,value) VALUES('push_vapid_keypair_v1',?)").bind(value).run();
  const saved=await db.prepare("SELECT value FROM app_settings WHERE key='push_vapid_keypair_v1'").first();
  return JSON.parse(saved.value);
}
export async function getVapidPublicKey(db){
  const keys=await getVapidKeys(db);
  return keys.publicKey;
}
async function createVapidToken(endpoint,keys,subject){
  const audience=new URL(endpoint).origin;
  const header=toBase64Url(utf8(JSON.stringify({typ:"JWT",alg:"ES256"})));
  const claims=toBase64Url(utf8(JSON.stringify({aud:audience,exp:Math.floor(Date.now()/1000)+12*60*60,sub:subject})));
  const unsigned=header+"."+claims;
  const privateKey=await crypto.subtle.importKey("pkcs8",fromBase64Url(keys.privateKey),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const signature=new Uint8Array(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},privateKey,utf8(unsigned)));
  return unsigned+"."+toBase64Url(signature);
}
async function encryptPushPayload(subscription,payload){
  const userPublic=fromBase64Url(subscription.keys.p256dh);
  const authSecret=fromBase64Url(subscription.keys.auth);
  const userKey=await crypto.subtle.importKey("raw",userPublic,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const serverPair=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const serverPublic=new Uint8Array(await crypto.subtle.exportKey("raw",serverPair.publicKey));
  const sharedSecret=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:userKey},serverPair.privateKey,256));
  const keyInfo=concatBytes(utf8("WebPush: info\0"),userPublic,serverPublic);
  const authPrk=await hkdfExtract(authSecret,sharedSecret);
  const inputKey=await hkdfExpand(authPrk,keyInfo,32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const prk=await hkdfExtract(salt,inputKey);
  const contentKey=await hkdfExpand(prk,utf8("Content-Encoding: aes128gcm\0"),16);
  const nonce=await hkdfExpand(prk,utf8("Content-Encoding: nonce\0"),12);
  const aesKey=await crypto.subtle.importKey("raw",contentKey,{name:"AES-GCM"},false,["encrypt"]);
  const plaintext=concatBytes(utf8(JSON.stringify(payload)),new Uint8Array([2]));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce,tagLength:128},aesKey,plaintext));
  const recordSize=new Uint8Array([0,0,16,0]);
  const body=concatBytes(salt,recordSize,new Uint8Array([serverPublic.length]),serverPublic,ciphertext);
  return body;
}
async function sendOne(subscription,payload,keys,subject){
  const token=await createVapidToken(subscription.endpoint,keys,subject);
  const body=await encryptPushPayload(subscription,payload);
  return fetch(subscription.endpoint,{
    method:"POST",
    headers:{
      "Authorization":"vapid t="+token+", k="+keys.publicKey,
      "Content-Type":"application/octet-stream",
      "Content-Encoding":"aes128gcm",
      "TTL":"86400",
      "Urgency":"high"
    },
    body
  });
}
export async function sendConfirmationPush(db,worker,branchRows,weekStart,origin){
  try{
    const branchIds=[...new Set((branchRows||[]).map(row=>row.branch_id).filter(Boolean))];
    if(!branchIds.length)return;
    const marks=branchIds.map(()=>"?").join(",");
    const branches=await db.prepare("SELECT name FROM branches WHERE id IN ("+marks+") ORDER BY name").bind(...branchIds).all();
    const branchNames=(branches.results||[]).map(row=>row.name);
    const managers=await db.prepare(
      "SELECT DISTINCT ps.id,ps.user_id,ps.endpoint,ps.p256dh,ps.auth FROM push_subscriptions ps JOIN users u ON u.id=ps.user_id LEFT JOIN user_branches ub ON ub.user_id=u.id WHERE u.active=1 AND (u.role='owner' OR (u.role='manager' AND ub.branch_id IN ("+marks+")))"
    ).bind(...branchIds).all();
    const subscriptions=managers.results||[];
    if(!subscriptions.length)return;
    const keys=await getVapidKeys(db);
    const branchText=branchNames.join(" · ");
    const payload={
      title:"אישור משמרת חדש",
      body:(worker.name+" אישר/ה את הסידור לשבוע שמתחיל "+weekStart+(branchText?" · "+branchText:"")).slice(0,180),
      url:"/",
      tag:"confirmation-"+worker.id+"-"+weekStart
    };
    const subject=origin||"https://hakniyot-shelanu-bw2.pages.dev";
    await Promise.allSettled(subscriptions.map(async subscription=>{
      try{
        const response=await sendOne({endpoint:subscription.endpoint,keys:{p256dh:subscription.p256dh,auth:subscription.auth}},payload,keys,subject);
        if(response.status===404||response.status===410){
          await db.prepare("DELETE FROM push_subscriptions WHERE id=?").bind(subscription.id).run();
        }
        return response.status;
      }catch(error){
        console.error("Push delivery failed",error?.message||error);
      }
    }));
  }catch(error){
    console.error("Push notification error",error?.message||error);
  }
}
