import { clipAudience, ownedClipMedia, recordClipMetric, searchClips } from "./clips";
import { moderationRequest } from "./moderation";
import { messagingAllowed, sanitizeExport } from "./privacy";
import { extractHashtags, hashtagKeys, normalizeHashtag } from "./hashtags";
import { eraseAccount } from "./accountErasure";
import { createAuthSession, activeAuthSession } from "./authSessions";
const widgetLists: Record<string, string[]> = {"widget_order":["outings","trends","sports","weather","finance","screentime","profile_views","ai_analytics","astro_lifestyle"],"sports_order":["football","mma","wwe","nba","f1","tennis","rugby","nhl","nfl"],"finance_assets":["bitcoin","ethereum","solana","cardano","ripple","dogecoin"],"order":["trends","screentime","weather","finance","football","mma","wwe","profile_views","ai_analytics","astro_lifestyle"],"widgets_hidden":["outings","trends","sports","weather","finance","screentime","profile_views","ai_analytics","astro_lifestyle"],"sports_hidden":["football","mma","wwe","nba","f1","tennis","rugby","nhl","nfl"]};
import { wweEvents } from "./wwe";
import { MongoClient, type Db, type ClientSession } from "mongodb";
import { eventRoutes, syncEvents } from "./events";
import bcrypt from "bcryptjs";

export interface Env {  REALTIME?: DurableObjectNamespace;  MONGO_URL?: string; MONGODB_URI?: string; EVENT_CITIES?: string; ADMIN_EMAILS?: string;
  DB_NAME?: string;
  SECRET_KEY?: string;
  OTP_HMAC_KEY?: string;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;  CLOUDINARY_API_KEY?: string;  CLOUDINARY_API_SECRET?: string;  CLOUDINARY_CLOUD_NAME?: string;}

const corsOrigins = new Set([
  "https://nexus-social.merickoken54.workers.dev",
  "http://localhost:3000",
  "http://localhost:5173",
]);

function corsHeaders(request?: Request): Record<string,string> {
  const origin = request?.headers.get("Origin") || "";
  return {
    "Cache-Control": "no-store",
    ...(corsOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true" } : {}),
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Strict-Transport-Security": "max-age=31536000",
    "Vary": "Origin",
  };
}
function json(data: unknown, status = 200, request?: Request): Response {
  return Response.json(data, { status, headers: corsHeaders(request) });
}
// Cache mémoire court : réduit les appels simultanés vers ESPN/TheSportsDB et
// conserve la dernière réponse exploitable si le fournisseur a une panne brève.
const sportsCache = new Map<string,{data:any,freshUntil:number,staleUntil:number}>();
const sportsInflight = new Map<string,Promise<any>>();
const scoreboardPaths: Record<string, string> = {"nba":"basketball/nba","f1":"racing/f1","atp":"tennis/atp","wta":"tennis/wta","top14":"rugby/270559","sixnations":"rugby/180659","championscup":"rugby/271937","nhl":"hockey/nhl","nfl":"football/nfl"};

async function sportsProviderData(upstream:string):Promise<any>{
  const now=Date.now(),cached=sportsCache.get(upstream);
  if(cached&&cached.freshUntil>now)return cached.data;
  const pending=sportsInflight.get(upstream);if(pending)return pending;
  const task=(async()=>{
    try{
      let lastStatus=0;
      for(let attempt=0;attempt<2;attempt++){
        const response=await fetch(upstream,{headers:{Accept:"application/json"}});lastStatus=response.status;
        if(response.ok){const data=await response.json();sportsCache.set(upstream,{data,freshUntil:Date.now()+60_000,staleUntil:Date.now()+15*60_000});return data;}
        if(response.status<500)break;
      }
      throw new Error(`Sports provider ${lastStatus||"unavailable"}`);
    }catch(error){
      const stale=sportsCache.get(upstream);if(stale&&stale.staleUntil>Date.now())return stale.data;
      throw error;
    }
  })();
  sportsInflight.set(upstream,task);
  try{return await task;}finally{sportsInflight.delete(upstream);}
}
function b64url(input: Uint8Array|string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary=""; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function hmac(secret:string, data:string): Promise<string> {
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(data))));
}
async function issueToken(secret:string,userId:string,db:Db,request:Request):Promise<string>{
  const session = await createAuthSession(db, request, userId);
  const now=Math.floor(Date.now()/1000), head=b64url(JSON.stringify({alg:"HS256",typ:"JWT"})), body=b64url(JSON.stringify({sub:userId,iat:now,exp:session.expires,session_id:session.id}));
  return head+"."+body+"."+await hmac(secret,head+"."+body);
}

function b64urlDecode(input:string):string {
  const normalized=input.replace(/-/g,"+").replace(/_/g,"/");
  const padded=normalized+"=".repeat((4-normalized.length%4)%4);
  return atob(padded);
}
function otpHash(secret: string, userId: string, kind: string, code: string) {
  return hmac(secret, JSON.stringify(["nexus-email-otp-v1", userId, kind, code]));
}
async function sendBrevoEmail(env:Env,to:string,code:string):Promise<void>{
  if(!env.BREVO_API_KEY || !env.BREVO_SENDER_EMAIL) {
    console.error("Brevo configuration incomplete", { key: Boolean(env.BREVO_API_KEY), sender: Boolean(env.BREVO_SENDER_EMAIL) });
    throw new Error("Service e-mail non configuré.");
  }
  const response=await fetch("https://api.brevo.com/v3/smtp/email",{
    method:"POST", signal: AbortSignal.timeout(10000),
    headers:{"Content-Type":"application/json","api-key":env.BREVO_API_KEY,"accept":"application/json"},
    body:JSON.stringify({
      sender:{email:env.BREVO_SENDER_EMAIL||"noreply@nexussocial.com",name:env.BREVO_SENDER_NAME||"Nexus Social"},
      to:[{email:to}],
      subject:"Ton code de connexion Nexus Social",
      htmlContent:`<p>Voici ton code de connexion :</p><p style="font-size:26px;font-weight:bold;letter-spacing:4px">${code}</p><p>Ce code expire dans 10 minutes. Si ce n'est pas toi, change ton mot de passe.</p>`
    })
  });
  if(!response.ok) {
    const body = await response.json().catch(() => null) as { code?: string } | null;
    console.error("Brevo send rejected", { status: response.status, code: /^[a-z_]{1,60}$/.test(body?.code || "") ? body?.code : undefined });
    throw new Error(response.status === 429 ? "Service e-mail saturé. Réessaie plus tard." : "Envoi du code indisponible. Réessaie plus tard.");
  }
}
async function realtimeSend(env:Env,userId:string,payload:any):Promise<void>{if(!env.REALTIME)return;try{const id=env.REALTIME.idFromName(userId);await env.REALTIME.get(id).fetch("https://realtime.internal/publish",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});}catch{}} async function authUser(request:Request, secret:string, db:any):Promise<any|null>{
  const raw=request.headers.get("Authorization")||""; if(!raw.toLowerCase().startsWith("bearer ")) return null;
  const token=raw.slice(7).trim(), parts=token.split("."); if(parts.length!==3) return null;
  if(await hmac(secret,parts[0]+"."+parts[1])!==parts[2]) return null;
  try { const p=JSON.parse(b64urlDecode(parts[1])); if(!p.sub||Number(p.exp||0)<Math.floor(Date.now()/1000)) return null;
    if (p.session_id !== undefined && (typeof p.session_id !== "string" || !await activeAuthSession(db, String(p.sub), p.session_id, true))) return null;
    const user = await db.collection("users").findOne({id:String(p.sub)});
    return user && !user.erasure_confirmed_at ? { ...user, currentSessionId: p.session_id as string | undefined } : null;
  } catch { return null; }
}

function activeFollowUsers(targetId: string, kind: "followers" | "following") {
  const incoming = kind === "followers";
  return [
    { $match: { [incoming ? "followed_id" : "follower_id"]: targetId, status: "following" } },
    { $group: { _id: incoming ? "$follower_id" : "$followed_id" } },
    { $match: { _id: { $type: "string", $regex: /^(?!\s*(?:undefined|null)\s*$)\s*\S/i } } },
    { $lookup: { from: "users", localField: "_id", foreignField: "id", as: "account" } },
    { $unwind: "$account" },
    { $match: { "account.username": { $type: "string", $regex: /\S/ } } },
    { $group: { _id: "$_id", account: { $first: "$account" } } },
  ];
}

async function countActiveFollows(db: Db, targetId: string, kind: "followers" | "following") {
  const result = await db.collection("follows").aggregate<{ total: number }>([
    ...activeFollowUsers(targetId, kind), { $count: "total" },
  ]).next();
  return result?.total ?? 0;
}

const REFERRAL_STEP = 3;
const REFERRAL_MONTH_MS = 30 * 86400000;

function hasPremium(user: Record<string, any>) {
  return Boolean(user.is_premium || Date.parse(user.referral_premium_until || "") > Date.now());
}

function normalizedReferralEmail(email: string) {
  const [local, domain] = email.trim().toLowerCase().split("@");
  if (domain === "gmail.com" || domain === "googlemail.com") return local.split("+")[0].replace(/\./g, "") + "@gmail.com";
  return local.split("+")[0] + "@" + domain;
}

async function creditReferral(db: Db, uid: string, session: ClientSession) {
  const users = db.collection("users");
  const child = await users.findOne({ id: uid }, { session });
  if (!child?.referred_by || child.referral_status !== "pending") return;
  const sponsor = await users.findOne({ id: child.referred_by }, { session });
  const credits = db.collection("referral_credits");
  const key = { sponsor_id: child.referred_by };
  const duplicate = await credits.findOne({ ...key, $or: [
    { email_hash: child.referral_email_hash },
    ...(child.signup_device_hash ? [{ device_hash: child.signup_device_hash }] : []),
  ] }, { session });
  const sharedNetwork = child.signup_ip_hash && (
    sponsor?.signup_ip_hash === child.signup_ip_hash ||
    await credits.countDocuments({ ...key, ip_hash: child.signup_ip_hash }, { session, limit: 2 }) >= 2
  );
  if (!sponsor || sponsor.email_verified === false || sponsor.id === uid ||
      normalizedReferralEmail(sponsor.email || "") === normalizedReferralEmail(child.email || "") ||
      (child.signup_device_hash && child.signup_device_hash === sponsor.signup_device_hash) || duplicate || sharedNetwork) {
    await users.updateOne({ id: uid }, { $set: { referral_status: "rejected" } }, { session });
    return;
  }

  const count = Number(sponsor.referral_count || 0) + 1;
  const reward = count % REFERRAL_STEP === 0;
  const now = new Date();
  const currentExpiry = Date.parse(sponsor.referral_premium_until || "");
  const premiumUntil = new Date(Math.max(+now, Number.isFinite(currentExpiry) ? currentExpiry : 0) + REFERRAL_MONTH_MS).toISOString();
  await credits.insertOne({ ...key, child_id: uid, email_hash: child.referral_email_hash, device_hash: child.signup_device_hash, ip_hash: child.signup_ip_hash, verified_at: now }, { session });
  await users.updateOne({ id: uid }, { $set: { referral_status: "credited", referral_verified_at: now.toISOString() } }, { session });
  await users.updateOne({ id: sponsor.id }, {
    $inc: { referral_count: 1, ...(reward ? { referral_rewards: 1 } : {}) },
    ...(reward ? { $set: { referral_premium_until: premiumUntil } } : {}),
  }, { session });
  if (reward) {
    await db.collection("notifications").insertOne({
      id: crypto.randomUUID(), user_id: sponsor.id, type: "referral_reward",
      comment_content: "Félicitations ! 3 amis inscrits, vous avez gagné 1 mois de Premium",
      read: false, created_at: now.toISOString(),
    }, { session });
  }
}

function publicUser(user: Record<string, any>) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    bio: user.bio || "",
    first_name: user.first_name || "",
    last_name: user.last_name || "",
    display_name: user.display_name || "",
    location: user.location || user.city || "",
    cover_pic: user.cover_pic ?? null,
    profile_pic: user.profile_pic ?? null,
    followers_count: user.followers_count || 0,
    following_count: user.following_count || 0,
    is_private: Boolean(user.is_private),
    is_minor: Boolean(user.is_minor),
    daily_time_limit: user.daily_time_limit ?? null,
    time_limit_enabled: user.time_limit_enabled !== false,
    privacy_strict: Boolean(user.privacy_strict),
    show_active_status: user.show_active_status !== false,
    read_receipts: user.read_receipts !== false,
    hide_political: Boolean(user.hide_political),
    muted_words: user.muted_words || [],
    created_at: user.created_at ?? null,
    email_verified: user.email_verified,
    is_premium: hasPremium(user),
    premium_until: user.referral_premium_until ?? null,
    twofa_enabled: Boolean(user.twofa_enabled),
    age_blocked: Boolean(user.age_blocked),
  };
}

function normalizeForMute(value: unknown) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function isMutedForUser(value: unknown, mutedWords: unknown) {
  const text=normalizeForMute(value),words=Array.isArray(mutedWords)?mutedWords:[];
  return words.some((word:any)=>{const term=normalizeForMute(word).trim();return term.length>0&&text.includes(term);});
}

export class RealtimeHub {
  state: DurableObjectState;
  sockets: Map<WebSocket, string>;
  constructor(state: DurableObjectState) { this.state=state; this.sockets=new Map(); }
  async fetch(request: Request): Promise<Response> {
    const u=new URL(request.url);
    if (u.pathname === "/revoke" && request.method === "POST") {
      const { ids, except } = await request.json() as { ids?: string[]; except?: string };
      for (const [socket, id] of this.sockets) {
        if (ids?.includes(id) || (except && id !== except)) { socket.close(4001, "Session revoked"); this.sockets.delete(socket); }
      }
      return new Response(null, {status:204});
    }
    if(u.pathname==="/publish"&&request.method==="POST"){const payload=await request.text();for(const ws of this.sockets.keys()){try{ws.send(payload);}catch{this.sockets.delete(ws);}}return new Response(null,{status:204});}    if ((request.headers.get("Upgrade")||"").toLowerCase() !== "websocket") return new Response("Expected WebSocket",{status:426});
    const pair=new WebSocketPair(); const client=pair[0],server=pair[1];
    server.accept(); this.sockets.set(server, request.headers.get("X-Nexus-Session") || "");
    server.addEventListener("message",(event:any)=>{ if(event.data==="ping"){try{server.send(JSON.stringify({type:"pong"}));}catch{}} });
    const drop=()=>this.sockets.delete(server); server.addEventListener("close",drop); server.addEventListener("error",drop);
    return new Response(null,{status:101,webSocket:client});
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers:corsHeaders(request)});
    let response: Response;
    try {
      response = await handleRequest(request, env);
    } catch (error) {
      console.error("Unhandled Worker request failure", error instanceof Error ? error.name : "UnknownError");
      response = json({detail:"Erreur interne."},500,request);
    }
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(corsHeaders(request))) {
      if (name === "Vary" && headers.has("Vary")) {
        const existing = headers.get("Vary")!;
        if (!existing.split(",").some(entry => ["origin", "*"].includes(entry.trim().toLowerCase()))) headers.append("Vary", value);
      } else if (name !== "Cache-Control" || !headers.has(name)) headers.set(name, value);
    }
    const webSocket = (response as Response & {webSocket?:WebSocket}).webSocket;
    return new Response(response.body, {
      status:response.status, statusText:response.statusText, headers, ...(webSocket ? {webSocket} : {}),
    });
  },
  scheduled,
};

async function handleRequest(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (["GET","HEAD"].includes(request.method) && /^\/post\/[^/]+$/.test(url.pathname)) {
      return Response.redirect("https://nexus-social.merickoken54.workers.dev" + url.pathname + url.search, 302);
    }
    const wsMatch=url.pathname.match(/^\/ws\/([^/]+)$/);
    if(wsMatch && (request.headers.get("Upgrade")||"").toLowerCase()==="websocket"){
      if(!env.REALTIME||!env.SECRET_KEY) return new Response("Realtime unavailable",{status:503});
      const userId = decodeURIComponent(wsMatch[1]);
      const mongoUrl = env.MONGODB_URI || env.MONGO_URL;
      if (!mongoUrl) return new Response("Realtime unavailable", {status:503});
      const client = new MongoClient(mongoUrl, {serverSelectionTimeoutMS:5000});
      try {
        const headers = new Headers(request.headers);
        headers.set("Authorization", "Bearer " + (url.searchParams.get("token") || ""));
        const user = await authUser(new Request("https://realtime.internal/auth", { headers }), env.SECRET_KEY, client.db(env.DB_NAME || "nexus_db"));
        if (!user || user.id !== userId) return new Response("Unauthorized", {status:401});
        const socketHeaders = new Headers(request.headers);
        socketHeaders.set("X-Nexus-Session", user.currentSessionId || "");
        return env.REALTIME.get(env.REALTIME.idFromName(userId)).fetch(new Request("https://realtime.internal/socket", { headers: socketHeaders }));
      } finally { await client.close().catch(() => undefined); }
    }

    if (url.pathname === "/health") {
      return json({
        status: "ok",
        service: "nexus-social-mongo",
        runtime: "cloudflare-workers-js",
        mongo_url_configured: Boolean(env.MONGODB_URI || env.MONGO_URL),
      });
    }

    // Ces données ne dépendent ni du compte ni de MongoDB. Les traiter avant
    // la connexion évite qu'une indisponibilité temporaire de la base fasse
    // tomber aussi le foot, la météo et la géolocalisation.
    if (url.pathname === "/api/geo/language" && request.method === "GET") {
      const country=String((request as any).cf?.country||"").toUpperCase()||null,langs:any={FR:"fr",BE:"fr",CH:"fr",CA:"fr",TR:"tr",ES:"es",MX:"es",DE:"de",AT:"de",IT:"it",PT:"pt",BR:"pt",GB:"en",US:"en",IE:"en",AU:"en"},language=(country&&langs[country])||"en";return json({country,language,supported:["de","en","es","fr","it","pt","tr"]},200,request);
    }
    if (url.pathname === "/api/geo/status" && request.method === "GET") {
      const country=String((request as any).cf?.country||"").toUpperCase()||null,eu=new Set(["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE"]).has(country||""),langs:any={FR:"fr",BE:"fr",CH:"fr",CA:"fr",TR:"tr",ES:"es",MX:"es",DE:"de",AT:"de",IT:"it",PT:"pt",BR:"pt"};return json({profile:eu?"EU_STANDARD":"GLOBAL_STANDARD",country,eu,restricted:eu,minimum_age:15,consent_style:eu?"explicit":"standard",read_only:false,suggested_language:(country&&langs[country])||"en"},200,request);
    }
    if (url.pathname === "/api/weather" && request.method === "GET") {
      const lat=Number(url.searchParams.get("lat")),lon=Number(url.searchParams.get("lon"));if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat< -90||lat>90||lon< -180||lon>180)return json({detail:"Coordonnées invalides"},400,request);try{const r=await fetch("https://api.open-meteo.com/v1/forecast?latitude="+encodeURIComponent(lat)+"&longitude="+encodeURIComponent(lon)+"&current=temperature_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m&timezone=auto");return json({weather:r.ok?await r.json():null},200,request);}catch{return json({weather:null},200,request);}
    }
    if (url.pathname === "/api/sports/data" && request.method === "GET") {
      const resource=String(url.searchParams.get("resource")||""),league=String(url.searchParams.get("league")||""),dates=String(url.searchParams.get("dates")||""),event=String(url.searchParams.get("event")||""),q=String(url.searchParams.get("q")||"").trim();
      const validLeague=/^[a-z0-9.\-]{2,30}$/.test(league),validDates=/^\d{8}(?:-\d{8})?$/.test(dates),validEvent=/^\d{3,20}$/.test(event);
      let upstream="";
      if(resource==="soccer-scoreboard"&&validLeague) upstream="https://site.api.espn.com/apis/site/v2/sports/soccer/"+encodeURIComponent(league)+"/scoreboard"+(validDates?"?dates="+dates+"&limit=1000":"");
      else if(resource==="soccer-teams"&&validLeague) upstream="https://site.api.espn.com/apis/site/v2/sports/soccer/"+encodeURIComponent(league)+"/teams";
      else if(resource==="soccer-team-schedule"&&validLeague&&validEvent) upstream="https://site.api.espn.com/apis/site/v2/sports/soccer/"+encodeURIComponent(league)+"/teams/"+encodeURIComponent(event)+"/schedule";
      else if(resource==="soccer-standings"&&validLeague) upstream="https://site.api.espn.com/apis/v2/sports/soccer/"+encodeURIComponent(league)+"/standings";
      else if(resource==="soccer-summary"&&validLeague&&validEvent) upstream="https://site.api.espn.com/apis/site/v2/sports/soccer/"+encodeURIComponent(league)+"/summary?event="+event;
      else if(resource==="mma-scoreboard") upstream="https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard";
      // ESPN ne publie pas de /summary MMA (404), contrairement au football.
      // Son scoreboard accepte toutefois event= et renvoie la carte exacte.
      else if(resource==="mma-summary"&&validEvent) upstream="https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?event="+event;
      else if(resource==="scoreboard" && Object.hasOwn(scoreboardPaths, league)) upstream="https://site.api.espn.com/apis/site/v2/sports/"+scoreboardPaths[league]+"/scoreboard";
      else if(resource==="team-search"&&q.length>=2&&q.length<=80) upstream="https://www.thesportsdb.com/api/v1/json/3/searchteams.php?t="+encodeURIComponent(q);
      else return json({detail:"Invalid sports query"},400,request);
      try{return json(await sportsProviderData(upstream),200,request);}catch{return json({detail:"Sports provider unavailable"},502,request);}
    }

    // MONGODB_URI est le nom standard Atlas ; MONGO_URL reste compatible avec
    // l'ancienne configuration. On privilégie le secret Atlas actuel.
    const mongoUrl = env.MONGODB_URI || env.MONGO_URL;
    if (!mongoUrl) {
      return json({ status: "error", detail: "Database is not configured" }, 503);
    }

    const dbName = env.DB_NAME || "nexus_db";
    const client = new MongoClient(mongoUrl, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });

    try {
      await client.connect();
      const db = client.db(dbName);
      const attachedEvent = async (id: unknown, at = new Date().toISOString()) => {
        if (typeof id !== "string" || !id || id.length > 800) return null;
        const event = await db.collection("events").findOne({id}, {projection:{_id:0,id:1,title:1,category:1,venue_name:1,city_display:1,occurrences:1}});
        const date = (event?.occurrences || []).filter((slot: any) => slot.end > at).map((slot: any) => slot.start).sort()[0];
        return event && date ? {id:event.id,title:event.title,category:event.category,venue:event.venue_name,city:event.city_display,date} : null;
      };
      let viewerId = "";
      let viewerIsMinor = true;
      const dispatch = async (): Promise<Response> => {

      if (url.pathname === "/api/health") return json({status:"ok",service:"nexus-social-api-ts",database:dbName},200,request);
      if (url.pathname === "/api/billing/plan" && request.method === "GET") return json({enabled:false,amount:null,currency:"EUR",interval:"month"},200,request);
      if (url.pathname === "/api/health/mongodb" && request.method === "GET") {
        await client.db("admin").command({ ping: 1 });
        const collections = await db.listCollections({}, { nameOnly: true }).toArray();
        return json({ status: "ok", connected: true, database: dbName, collection_count: collections.length }, 200, request);
      }

      if(url.pathname==="/api/media/sign"&&request.method==="POST"){
        const user=env.SECRET_KEY?await authUser(request,env.SECRET_KEY,db):null;if(!user)return json({detail:"Not authenticated"},401,request);
        if(!env.CLOUDINARY_API_KEY||!env.CLOUDINARY_API_SECRET||!env.CLOUDINARY_CLOUD_NAME)return json({detail:"Media storage is not configured"},503,request);
        const timestamp=Math.floor(Date.now()/1000),folder="nexus-social/"+user.id,params="folder="+folder+"&timestamp="+timestamp;
        const digest=await crypto.subtle.digest("SHA-1",new TextEncoder().encode(params+env.CLOUDINARY_API_SECRET));
        const signature=Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,"0")).join("");
        return json({cloud_name:env.CLOUDINARY_CLOUD_NAME,api_key:env.CLOUDINARY_API_KEY,timestamp,folder,signature},200,request);
      }

      if (url.pathname === "/api/auth/register" && request.method === "POST") {
        const secret = env.SECRET_KEY;
        if (!secret) return json({ detail: "Inscription temporairement indisponible." }, 503, request);
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        const read = (key: string) => typeof body?.[key] === "string" ? (body[key] as string).trim() : "";
        const email = read("email").toLowerCase();
        const username = read("username").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
        const password = typeof body?.password === "string" ? body.password : "";
        const birthdate = read("birthdate");
        const birth = new Date(birthdate);
        const now = new Date();
        if (body?.terms_accepted !== true || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            !/^[a-z0-9_]{2,40}$/.test(username) || password.length < 6 || new TextEncoder().encode(password).length > 72 ||
            !/^\d{4}-\d{2}-\d{2}$/.test(birthdate) || !Number.isFinite(+birth) || birth.toISOString().slice(0, 10) !== birthdate || birth > now) {
          return json({ detail: "Vérifie l’adresse e-mail, le nom, le mot de passe, la date de naissance et les conditions." }, 400, request);
        }
        const age = now.getUTCFullYear() - birth.getUTCFullYear() - Number(now.toISOString().slice(5, 10) < birthdate.slice(5));
        if (age < 15) return json({ detail: "Âge minimum requis : 15 ans." }, 403, request);
        const users = db.collection("users");
        const duplicate = await users.findOne({ $or: [{ email }, { username }] }, { collation: { locale: "en", strength: 2 } });
        if (duplicate) return json({ detail: "Adresse ou nom déjà utilisé. Si ton inscription est en attente, connecte-toi pour renvoyer le code." }, 409, request);
        try {
          await users.createIndex({ email: 1 }, { unique: true, sparse: true, collation: { locale: "en", strength: 2 }, name: "signup_email_ci" });
          await users.createIndex({ username: 1 }, { unique: true, sparse: true, collation: { locale: "en", strength: 2 }, name: "signup_username_ci" });
        } catch (error) {
          console.error("Signup indexes unavailable", { code: (error as { code?: number }).code });
          return json({ detail: "Inscription temporairement indisponible." }, 503, request);
        }
        const referralCode = (read("ref") || read("referred_by")).replace(/^@/, "").toLowerCase();
        const sponsor = /^[a-z0-9_]{2,40}$/.test(referralCode)
          ? await users.findOne({ username: referralCode }, { collation: { locale: "en", strength: 2 } }) : null;
        const ip = request.headers.get("CF-Connecting-IP");
        const device = read("referral_device");
        const [signupIpHash, signupDeviceHash] = await Promise.all([
          ip ? hmac(secret, "referral-ip:" + ip) : null,
          /^[a-f0-9-]{36}$/i.test(device) ? hmac(secret, "referral-device:" + device) : null,
        ]);
        const eligible = sponsor?.id && sponsor.email_verified !== false && normalizedReferralEmail(sponsor.email || "") !== normalizedReferralEmail(email);
        const account = {
          signup_ip_hash: signupIpHash,
          signup_device_hash: signupDeviceHash,
          ...(eligible ? {
            referred_by: sponsor.id, referral_status: "pending",
            referral_email_hash: await hmac(secret, "referral-email:" + normalizedReferralEmail(email)),
          } : {}),
          id: crypto.randomUUID(), email, username, password: await bcrypt.hash(password, 12),
          first_name: read("first_name").slice(0, 80), last_name: read("last_name").slice(0, 80),
          bio: read("bio").slice(0, 500), location: read("location").slice(0, 120),
          is_minor: age < 18, is_private: age < 18 || body?.is_private !== false,
          age_verified: true, email_verified: false, twofa_enabled: false,
          time_limit_enabled: true, created_at: now.toISOString(), terms_accepted_at: now.toISOString(),
        };
        try { await users.insertOne(account); }
        catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
          return json({ detail: "Adresse ou nom déjà utilisé. Connecte-toi pour reprendre une inscription en attente." }, 409, request);
        }
        return json({ token: await issueToken(secret, account.id, db, request), user: publicUser(account) }, 201, request);
      }
      if (url.pathname === "/api/auth/login" && request.method === "POST") {
        if(!env.SECRET_KEY) return json({detail:"Authentication secret is not configured"},503,request);
        let body:any; try{body=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const email=String(body?.email||"").trim().toLowerCase(), password=String(body?.password||"");
        const user=await db.collection("users").findOne({email}); const hash=typeof user?.password==="string"?user.password:"";
        if(!user||user.erasure_confirmed_at||!hash||!(await bcrypt.compare(password,hash))) return json({detail:"Invalid email or password"},401,request);
        if(user.age_blocked) return json({detail:"Ce compte n'est pas eligible."},403,request);
        if(user.twofa_enabled) {
          const code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,"0");
          const codeHash=await otpHash(env.OTP_HMAC_KEY || env.SECRET_KEY!, String(user.id), "2fa", code);
          const expiresAt=new Date(Date.now()+10*60*1000).toISOString();
          await db.collection("verification_codes").updateOne(
            {user_id:user.id,kind:"2fa"},
            {$set:{code_hash:codeHash,expires_at:expiresAt,attempts:0}},
            {upsert:true}
          );
          try { await sendBrevoEmail(env,String(user.email),code); }
          catch { return json({detail:"Unable to send authentication email"},503,request); }
          return json({twofa_required:true,email:user.email},200,request);
        }
        return json({token:await issueToken(env.SECRET_KEY,String(user.id),db,request),user:publicUser(user)},200,request);
      }
      if (url.pathname === "/api/auth/login/2fa" && request.method === "POST") {
        if(!env.SECRET_KEY) return json({detail:"Authentication secret is not configured"},503,request);
        let body:any; try{body=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const email=String(body?.email||"").trim().toLowerCase(), code=String(body?.code||"").trim();
        if(!/^\d{6}$/.test(code)) return json({detail:"Code invalide ou expire."},400,request);
        const user=await db.collection("users").findOne({email});
        if(!user||user.erasure_confirmed_at) return json({detail:"Code invalide ou expire."},400,request);
        const rec=await db.collection("verification_codes").findOne({user_id:user.id,kind:"2fa"});
        if(!rec||String(rec.expires_at||"")<new Date().toISOString()||Number(rec.attempts||0)>=5) return json({detail:"Code invalide ou expire."},400,request);
        if(String(rec.code_hash||"")!==await otpHash(env.OTP_HMAC_KEY || env.SECRET_KEY!, String(user.id), "2fa", code)){
          await db.collection("verification_codes").updateOne({user_id:user.id,kind:"2fa"},{$inc:{attempts:1}});
          return json({detail:"Code invalide ou expire."},400,request);
        }
        await db.collection("verification_codes").deleteOne({user_id:user.id,kind:"2fa"});
        return json({token:await issueToken(env.SECRET_KEY,String(user.id),db,request),user:publicUser(user)},200,request);
      }
      if (url.pathname === "/api/auth/me" && request.method === "GET") {
        if(!env.SECRET_KEY) return json({detail:"Authentication secret is not configured"},503,request);
        const user=await authUser(request,env.SECRET_KEY,db); if(!user)return json({detail:"Not authenticated"},401,request);
        return json(publicUser(user),200,request);
      }

      const user = url.pathname.startsWith("/api/") && env.SECRET_KEY ? await authUser(request,env.SECRET_KEY,db) : null;
      // Preuve de consentement : choix explicite, version du texte, horodatage
      // et zone juridique uniquement. Pas d'IP, d'agent utilisateur ni de fingerprint.
      if (url.pathname === "/api/privacy/cookie-consent" && request.method === "POST") {
        let body:any; try { body=await request.json(); } catch { return json({detail:"Invalid JSON"},400,request); }
        const consentId=String(body?.consent_id||""),choice=String(body?.choice||""),version=String(body?.policy_version||"");
        if(!/^[a-zA-Z0-9-]{16,80}$/.test(consentId)||!["accepted","rejected","customized"].includes(choice)||!/^\d{4}-\d{2}-\d{2}$/.test(version)) return json({detail:"Invalid consent"},400,request);
        const country=String((request as any).cf?.country||"").toUpperCase();
        const eu=new Set(["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE","IS","LI","NO"]).has(country);
        const now=new Date(),expiresAt=new Date(now.getTime()+183*86400000).toISOString();
        await db.collection("cookie_consent_events").deleteMany({expires_at:{$lte:now.toISOString()}}).catch(()=>undefined);
        await db.collection("cookie_consent_events").updateOne(
          {_id:consentId as any},
          {$setOnInsert:{choice,policy_version:version,purposes:{essential:true,analytics:choice==="accepted"||choice==="customized"&&body?.purposes?.analytics===true,ads:choice==="accepted"||choice==="customized"&&body?.purposes?.ads===true},jurisdiction:eu?"EEA":"other",updated_at:now.toISOString(),expires_at:expiresAt,consent_id:consentId,created_at:now.toISOString()}},
          {upsert:true},
        );
        return json({success:true,expires_at:expiresAt},200,request);
      }
      const uid = viewerId = String(user?.id || "");
      viewerIsMinor = user?.is_minor !== false;

      const clipDetail = request.method === "GET" && /^\/api\/clips\/(?!search$)[^/]+$/.test(url.pathname);
      const audioRoute = url.pathname.match(/^\/api\/audio\/([\w-]+)(\/save)?$/);
      const publicRead = (audioRoute && !audioRoute[2] && request.method === "GET") || clipDetail || request.method === "GET" && /^\/api\/(?:posts\/(?!feed$|saved$)[^/]+|users\/(?!me(?:\/|$)|search$)[^/]+(?:\/(?:posts|stats))?)$/.test(url.pathname);
      const isBlocked = async (id: string) => Boolean(uid && id !== uid && await db.collection("blocked_users").findOne({
        $or: [{ user_id: uid, target_id: id }, { user_id: id, target_id: uid }],
      }));
      const canSeeAuthor = async (id: string) => {
        if (uid && id === uid && url.searchParams.get("public") !== "1") return true;
        const author = await db.collection("users").findOne({ id }, { projection: { is_private: 1 } });
        return Boolean(author && !await isBlocked(id) && (!author.is_private || uid && url.searchParams.get("public") !== "1" && await db.collection("follows").findOne({ follower_id: uid, followed_id: id, status: "following" })));
      };
      const clipSourceFields = ["video_url","media_url","url"] as const;
      const clipMediaUrl = /^(?:https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+(?::\d+)?\/[^\s]+|data:video\/[\w.+-]+(?:;[^;,\s]+)*;base64,[a-z0-9+/=\s]+)$/i;
      const clipSource = (post:Record<string,unknown>) => clipSourceFields.map(field=>post[field]).find((value):value is string => typeof value === "string" && clipMediaUrl.test(value));
      const clipFollowing = () => db.collection("follows").distinct("followed_id",{follower_id:uid,status:"following"});
      const accessibleClip = async (post: any) => {
        if (!post || post.media_type !== "video" || !clipSource(post) || post.soft_deleted || post.is_draft || !await canSeeAuthor(post.author_id)) return false;
        const publicOnly = !user || url.searchParams.get("public") === "1";
        if (publicOnly && (post.visibility && post.visibility !== "public" || !await db.collection("users").findOne({id:post.author_id,is_private:{$ne:true}},{projection:{_id:1}}))) return false;
        const following = !publicOnly && uid && post.visibility === "followers" ? await clipFollowing() : [];
        return Boolean(await db.collection("posts").findOne({id:post.id, ...clipAudience(request,user,following,publicOnly)},{projection:{_id:1}}));
      };
      const excludedAuthors = async () => {
        if (!uid) return [];
        const [muted, blocks] = await Promise.all([
          db.collection("muted_users").distinct("target_id", { user_id: uid }),
          db.collection("blocked_users").find({ $or: [{ user_id: uid }, { target_id: uid }] }).toArray(),
        ]);
        return [...new Set([...muted, ...blocks.map((edge) => edge.user_id === uid ? edge.target_id : edge.user_id)])];
      };
      if (url.pathname.startsWith("/api/") && !["/api/geo/status","/api/geo/language","/api/wwe/events","/api/sports/data"].includes(url.pathname) && !user && !publicRead) return json({detail:"Not authenticated"},401,request);
      if (user?.email_verified === false && !user.is_admin && url.pathname.startsWith("/api/") &&
          !["/api/verify/email/send", "/api/verify/email/confirm"].includes(url.pathname)) {
        return json({ detail: "Confirme ton adresse e-mail pour continuer." }, 403, request);
      }
      if (user && uid) {
        const adminEmails = (env.ADMIN_EMAILS || "").split(/[,;\s]+/).filter(Boolean).map((email) => email.toLowerCase());
        const canSyncEvents = user.email_verified === true && adminEmails.includes(String(user.email || "").trim().toLowerCase());
        const outing = await eventRoutes(request, db, client, {
          id: uid, is_admin: user.is_admin === true || canSyncEvents,
          username: user.username, profile_pic: user.profile_pic, is_verified: user.is_verified,
        }, env.EVENT_CITIES);
        if (outing) return json(outing.data, outing.status, request);
      }
      if (url.pathname === "/api/admin/metrics" && request.method === "GET") {
        if (!user?.is_admin) return json({detail:"Admin only"},403,request);
        const today = new Date().toISOString().slice(0,10);
        const week = new Date(Date.now()-7*86400000).toISOString();
        const [total_users,new_signups_today,new_signups_7d,active] = await Promise.all([
          db.collection("users").countDocuments(),db.collection("users").countDocuments({created_at:{$gte:today}}),
          db.collection("users").countDocuments({created_at:{$gte:week}}),
          db.collection("sessions").distinct("user_id",{kind:"auth",last_activity:{$gte:today}}),
        ]);
        return json({total_users,new_signups_today,new_signups_7d,dau_today:active.length},200,request);
      }
      if (request.method === "GET" && url.pathname === "/api/admin/reports" || request.method === "POST" && /^\/api\/admin\/reports\/[\w-]+$/.test(url.pathname)) {
        if (user?.is_admin !== true) return json({detail:"Accès administrateur requis"},403,request);
        const result = await moderationRequest(db,client,request,uid);
        return json(await result.json(),result.status,request);
      }
      if (request.method === "POST" && url.pathname === "/api/reports") {
        const body = await request.json().catch(()=>null) as {reported_content_id?:string;content_type?:string;reason?:string}|null;
        const contentId = body?.reported_content_id, type = body?.content_type;
        if (typeof contentId !== "string" || !contentId || !["post","clip","comment"].includes(type || "")) return json({detail:"Signalement invalide"},400,request);
        const item = await db.collection(type === "comment" ? "comments" : "posts").findOne({id:contentId,soft_deleted:{$ne:true}});
        const post = type === "comment" && item ? await db.collection("posts").findOne({id:item.post_id,soft_deleted:{$ne:true}}) : item;
        if (!item || !post || !await canSeeAuthor(post.author_id) || (post.visibility === "private" && post.author_id !== uid)) return json({detail:"Contenu indisponible"},404,request);
        const key = type === "comment" ? {reporter_id:uid,reported_content_id:contentId,content_type:type} : {reporter_id:uid,post_id:contentId};
        await db.collection("reports").updateOne(key,{$setOnInsert:{id:crypto.randomUUID(),content_type:type,reason:typeof body?.reason === "string" ? body.reason.slice(0,1000) : "",created_at:new Date().toISOString(),status:"pending"}},{upsert:true});
        return json({success:true},200,request);
      }
      if (url.pathname === "/api/admin/cookie-consent" && request.method === "GET") {
        if (!user?.is_admin) return json({detail:"Admin only"},403,request);
        const since=new Date(Date.now()-30*86400000).toISOString();
        const rows=await db.collection("cookie_consent_events").aggregate([{$match:{updated_at:{$gte:since}}},{$group:{_id:{choice:"$choice",jurisdiction:"$jurisdiction"},count:{$sum:1}}}]).toArray();
        const summary:any={accepted:0,rejected:0,customized:0,eea_accepted:0,eea_rejected:0,eea_customized:0,period_days:30};
        for(const row of rows){const key=String(row?._id?.choice||"");if(["accepted","rejected","customized"].includes(key)){summary[key]+=Number(row.count||0);if(row?._id?.jurisdiction==="EEA")summary[`eea_${key}`]+=Number(row.count||0);}}
        const proofs = await db.collection("cookie_consent_events").find({updated_at:{$gte:since}},{projection:{_id:0,choice:1,purposes:1,policy_version:1,jurisdiction:1,created_at:1}}).sort({created_at:-1}).limit(25).toArray();
        return json({...summary,proofs},200,request);
      }
      const matchRoomRoute=url.pathname.match(/^\/api\/match-rooms\/([^/]+)\/messages$/);
      if(matchRoomRoute){const matchId=decodeURIComponent(matchRoomRoute[1]);if(!/^[a-zA-Z0-9._:-]{3,100}$/.test(matchId))return json({detail:"Invalid match room"},400,request);if(request.method==="GET"){const rows=await db.collection("match_room_messages").find({match_id:matchId},{projection:{_id:0}}).sort({created_at:1}).limit(200).toArray();return json({messages:rows},200,request);}if(request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const content=String(b?.content||"").trim();if(!content||content.length>500)return json({detail:"Invalid message"},400,request);const message={id:crypto.randomUUID(),match_id:matchId,content,author_id:uid,author_username:String(user?.username||"Membre"),author_profile_pic:user?.profile_pic||null,created_at:new Date().toISOString()};await db.collection("match_room_messages").insertOne(message);return json({message},201,request);}return json({detail:"Method not allowed"},405,request);}
      if (url.pathname === "/api/auth/profile" && request.method === "PUT") {
        const body = await request.json().catch(() => null) as Record<string, unknown> | null;
        if (!body || typeof body !== "object" || Array.isArray(body)) return json({detail:"Invalid JSON"},400,request);
        const patch: Record<string, string> = {};
        if (typeof body.bio === "string") patch.bio = body.bio.trim().slice(0,500);
        if (typeof body.location === "string") patch.location = body.location.trim().slice(0,120);
        for (const field of ["cover_pic", "profile_pic"]) {
          if (!(field in body)) continue;
          const image = body[field];
          if (typeof image !== "string" || image.length > 2048 || !/^https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\//i.test(image)) {
            return json({detail:"Image de profil invalide"},400,request);
          }
          patch[field] = image;
        }
        if (Object.keys(patch).length) await db.collection("users").updateOne({id:uid},{$set:patch});
        return json(publicUser({...user,...patch}),200,request);
      }


      const relationAction = url.pathname.match(/^\/api\/users\/([^/]+)\/(mute|block)$/);
      if (relationAction && request.method === "POST") {
        const target = decodeURIComponent(relationAction[1]);
        if (target === uid || !await db.collection("users").findOne({ id: target })) return json({ detail: "Compte indisponible" }, 404, request);
        const block = relationAction[2] === "block";
        await db.collection(block ? "blocked_users" : "muted_users").updateOne({ user_id: uid, target_id: target }, { $setOnInsert: { created_at: new Date().toISOString() } }, { upsert: true });
        if (block) await Promise.all([
          db.collection("follows").deleteMany({ $or: [{ follower_id: uid, followed_id: target }, { follower_id: target, followed_id: uid }] }),
          db.collection("follow_requests").deleteMany({ $or: [{ requester_id: uid, target_id: target }, { requester_id: target, target_id: uid }] }),
        ]);
        return json({ success: true }, 200, request);
      }

      const postMenu = url.pathname.match(/^\/api\/posts\/([^/]+)\/(activity|not-interested|report|pin)$/);
      if (postMenu && request.method === (postMenu[2] === "activity" ? "GET" : "POST")) {
        const id = decodeURIComponent(postMenu[1]);
        const post = await db.collection("posts").findOne({ id, soft_deleted: { $ne: true }, is_draft: { $ne: true } });
        if (!post || !await canSeeAuthor(post.author_id) || post.media_type === "video" && !await accessibleClip(post)) return json({ detail: "Publication indisponible" }, 404, request);
        if (postMenu[2] === "pin") {
          if (post.author_id !== uid || post.repost_of) return json({ detail: "Action interdite" }, 403, request);
          const pinned = !post.is_pinned;
          await db.collection("posts").updateOne({ id, author_id: uid }, { $set: { is_pinned: pinned } });
          return json({ pinned }, 200, request);
        }
        if (postMenu[2] === "activity") {
          const [likes, replies, reposts, saves] = await Promise.all([
            db.collection("likes").countDocuments({ post_id: id }),
            db.collection("comments").countDocuments({ post_id: id, soft_deleted: { $ne: true } }),
            db.collection("posts").countDocuments({ repost_of: id, soft_deleted: { $ne: true } }),
            db.collection("saved_posts").countDocuments({ post_id: id }),
          ]);
          return json({ views: post.views || 0, likes, replies, reposts, saves }, 200, request);
        }
        const report = postMenu[2] === "report";
        const key = report ? { reporter_id: uid, post_id: id } : { user_id: uid, post_id: id };
        await db.collection(report ? "reports" : "hidden_posts").updateOne(key, { $setOnInsert: { created_at: new Date().toISOString(), ...(report ? { id: crypto.randomUUID(), status: "pending", type: "post" } : {}) } }, { upsert: true });
        return json({ success: true }, 200, request);
      }

      const requestAction = url.pathname.match(/^\/api\/follow-requests(?:\/([^/]+))?$/);
      if (requestAction && request.method === "GET" && !requestAction[1]) {
        const pending = await db.collection("follow_requests").find({ target_id: uid }).sort({ created_at: -1 }).limit(200).toArray();
        const people = await db.collection("users").find({ id: { $in: pending.map((row) => row.requester_id) } }, { projection: { _id: 0, id: 1, username: 1, profile_pic: 1 } }).toArray();
        const byId = new Map(people.map((person) => [person.id, person]));
        return json(pending.flatMap((row) => byId.has(row.requester_id) ? [{ id: row.id, requester: byId.get(row.requester_id) }] : []), 200, request);
      }
      if (requestAction?.[1] && ["POST", "DELETE"].includes(request.method)) {
        const key = { id: decodeURIComponent(requestAction[1]), target_id: uid };
        const pending = await db.collection("follow_requests").findOne(key);
        if (!pending) return json({ detail: "Demande introuvable" }, 404, request);
        if (request.method === "POST") {
          if (await isBlocked(pending.requester_id) || !await db.collection("users").findOne({ id: pending.requester_id })) return json({ detail: "Compte indisponible" }, 404, request);
          await db.collection("follows").updateOne(
            { follower_id: pending.requester_id, followed_id: uid },
            { $set: { status: "following" }, $setOnInsert: { id: crypto.randomUUID(), created_at: new Date().toISOString() } },
            { upsert: true },
          );
        }
        await Promise.all([db.collection("follow_requests").deleteOne(key), db.collection("notifications").deleteMany({ user_id: uid, from_user_id: pending.requester_id, type: "follow_request" })]);
        return json({ success: true }, 200, request);
      }

      const userRoute = url.pathname.match(/^\/api\/users\/([^/]+)(?:\/(stats|posts|follow-status|reposts|mentions|follow))?$/);
      if (userRoute && !["me","search"].includes(decodeURIComponent(userRoute[1]))) {
        const key = decodeURIComponent(userRoute[1]);
        let targetId = key;
        const action = userRoute[2] || "profile";
        const target = await db.collection("users").findOne({ $or: [{ id: key }, { username: key.replace(/^@/, "") }] }, { projection: { _id: 0, password: 0 } });
        if (!target) return json({ detail: "User not found" }, 404, request);

        targetId = target.id;
        if (await isBlocked(targetId) || !user && target.is_private) return json({ detail: "Profil privé" }, 403, request);
        const canViewTarget = async () => {
          if (targetId === uid || !target.is_private) return true;
          return Boolean(await db.collection("follows").findOne({ follower_id: uid, followed_id: targetId, status: "following" }));
        };

        if (action === "profile" && request.method === "GET") {
          if (uid && targetId !== uid) {
            await db.collection("profile_views").insertOne({ profile_id: targetId, viewer_id: uid, ts: new Date().toISOString() }).catch(() => undefined);
          }
          const card = publicUser(target as Record<string, any>);
          const { id, username, bio, profile_pic, cover_pic, first_name, last_name, display_name, location, is_private, is_verified, is_premium } = card;
          return json(targetId === uid ? card : { id, username, bio, profile_pic, cover_pic, first_name, last_name, display_name, location, is_private, is_verified, is_premium }, 200, request);
        }
        if (action === "stats" && request.method === "GET") {
          if (!await canViewTarget()) return json({ detail: "Profil privé" }, 403, request);
          const [followers, following, posts] = await Promise.all([
            countActiveFollows(db, targetId, "followers"),
            countActiveFollows(db, targetId, "following"),
            db.collection("posts").countDocuments({ author_id: targetId, repost_of: null, ...(!user ? { visibility: { $nin: ["private", "followers"] } } : {}), soft_deleted: { $ne: true }, is_draft: { $ne: true } }),
          ]);
          return json({ followers, following, posts }, 200, request);
        }
        if (action === "follow-status" && request.method === "GET") {
          if (targetId === uid) return json({ status: "self" }, 200, request);
          const followed = await db.collection("follows").findOne({ follower_id: uid, followed_id: targetId, status: "following" });
          if (followed) return json({ status: "following" }, 200, request);
          const pending = await db.collection("follow_requests").findOne({ requester_id: uid, target_id: targetId });
          return json({ status: pending ? "pending" : "not_following" }, 200, request);
        }
        if (action === "posts" && request.method === "GET") {
          if (!(await canViewTarget())) return json({ detail: "Private profile" }, 403, request);
          const posts = await db.collection("posts").find({ author_id: targetId, repost_of: null, ...(!user ? {visibility:{$nin:["private","followers"]}} : {}), soft_deleted:{$ne:true}, is_draft:{$ne:true} }, { projection: { _id: 0 } }).sort(user ? { is_pinned: -1, created_at: -1 } : { created_at: -1 }).limit(user ? 200 : 5).toArray();
          const ids = posts.map((p:any) => p.id).filter(Boolean);
          const [liked, saved] = ids.length ? await Promise.all([
            db.collection("likes").find({ user_id: uid, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray(),
            db.collection("saved_posts").find({ user_id: uid, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray(),
          ]) : [[], []];
          const likedSet = new Set(liked.map((x:any) => x.post_id)), savedSet = new Set(saved.map((x:any) => x.post_id));
          return json(posts.map((p:any) => ({ ...p, is_liked: likedSet.has(p.id), is_saved: savedSet.has(p.id) })), 200, request);
        }
        if ((action === "reposts" || action === "mentions") && request.method === "GET") {
          if (!(await canViewTarget())) return json({ detail: "Private profile" }, 403, request);
          const query:any = action === "reposts"
            ? { author_id: targetId, repost_of: { $ne: null }, soft_deleted: { $ne: true } }
            : { mentioned_user_ids: targetId, repost_of: null };
          const posts = await db.collection("posts").find(query, { projection: { _id: 0 } }).sort({ created_at: -1 }).limit(50).toArray();
          const ids = posts.map((p:any) => p.id).filter(Boolean);
          const liked = ids.length ? await db.collection("likes").find({ user_id: uid, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray() : [];
          const likedSet = new Set(liked.map((x:any) => x.post_id));
          return json(posts.map((p:any) => ({ ...p, is_liked: likedSet.has(p.id), is_reposted: action === "reposts" && targetId === uid })), 200, request);
        }
        if (action === "follow" && request.method === "POST") {
          if (targetId === uid) return json({ detail: "Cannot follow yourself" }, 400, request);
          const existing = await db.collection("follows").findOne({ follower_id: uid, followed_id: targetId });
          if (existing) {
            await db.collection("follows").deleteOne({ _id: existing._id });
            await Promise.all([
              db.collection("users").updateOne({ id: uid }, { $inc: { following_count: -1 } }),
              db.collection("users").updateOne({ id: targetId }, { $inc: { followers_count: -1 } }),
            ]);
            return json({ following: false, status: "not_following" }, 200, request);
          }
          if (target.is_private) {
            const pending = await db.collection("follow_requests").findOne({ requester_id: uid, target_id: targetId });
            if (pending) {
              await Promise.all([db.collection("follow_requests").deleteOne({ _id: pending._id }), db.collection("notifications").deleteMany({ type: "follow_request", from_user_id: uid, user_id: targetId })]);
              return json({ following: false, status: "not_following" }, 200, request);
            }
            await db.collection("follow_requests").insertOne({ id: crypto.randomUUID(), requester_id: uid, target_id: targetId, created_at: new Date().toISOString() });
            await db.collection("notifications").updateOne({ type: "follow_request", user_id: targetId, from_user_id: uid }, { $set: { read: false }, $setOnInsert: { id: crypto.randomUUID(), from_username: user.username, from_profile_pic: user.profile_pic || null, created_at: new Date().toISOString() } }, { upsert: true });
            return json({ following: false, status: "pending" }, 200, request);
          }
          await db.collection("follows").insertOne({ id: crypto.randomUUID(), follower_id: uid, followed_id: targetId, status: "following", created_at: new Date().toISOString() });
          await Promise.all([
            db.collection("users").updateOne({ id: uid }, { $inc: { following_count: 1 } }),
            db.collection("users").updateOne({ id: targetId }, { $inc: { followers_count: 1 } }),
          ]);
          return json({ following: true, status: "following" }, 200, request);
        }
        if (action === "follow" && request.method === "DELETE") {
          const result = await db.collection("follows").deleteOne({ follower_id: uid, followed_id: targetId });
          if (result.deletedCount) {
            await Promise.all([
              db.collection("users").updateOne({ id: uid }, { $inc: { following_count: -1 } }),
              db.collection("users").updateOne({ id: targetId }, { $inc: { followers_count: -1 } }),
            ]);
          }
          await Promise.all([
            db.collection("follow_requests").deleteMany({ requester_id: uid, target_id: targetId }),
            db.collection("notifications").deleteMany({ type: "follow_request", from_user_id: uid, user_id: targetId }),
          ]);
          return json({ following: false, status: "not_following" }, 200, request);
        }
      }

      if (["/api/posts/feed","/api/feed/foryou","/api/posts"].includes(url.pathname) && request.method === "GET") {
        const skip=Math.max(0,Number(url.searchParams.get("skip")||0)),limit=Math.max(1,Math.min(30,Number(url.searchParams.get("limit")||10)));
        const follows=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1,following_id:1}}).toArray(),followingIds=[...new Set(follows.map((x:any)=>String(x.followed_id||x.following_id||"")).filter(Boolean))],reciprocal=followingIds.length?await db.collection("follows").find({follower_id:{$in:followingIds},followed_id:uid,status:"following"},{projection:{_id:0,follower_id:1}}).toArray():[],mutualIds=reciprocal.map((x:any)=>String(x.follower_id)),visibleUsers=await db.collection("users").find({$or:[{is_private:{$ne:true}},{id:uid},{id:{$in:followingIds}}]},{projection:{_id:0,id:1}}).toArray(),visibleIds=new Set(visibleUsers.map((x:any)=>String(x.id)));
        const excluded = new Set(await excludedAuthors());
        for (const id of excluded) visibleIds.delete(id);
        const hidden = await db.collection("hidden_posts").distinct("post_id",{user_id:uid});
        const query:any={id:{$nin:hidden},repost_of:{$nin:hidden},soft_deleted:{$ne:true},is_draft:{$ne:true},is_thread_child:{$ne:true}};
        if(url.pathname==="/api/posts/feed") query.author_id={$in:[uid,...followingIds].filter((id:string)=>visibleIds.has(id))};
        else query.author_id={$in:[...visibleIds]};
        if(user.hide_political===true) query.is_political={$ne:true};
        const tag = (url.searchParams.get("tag") || "").replace(/^#/, "").normalize("NFC");
        if (url.pathname === "/api/posts" && (!tag || tag.length > 275 || !/^[\p{L}\p{N}_]+$/u.test(tag))) return json({detail:"Hashtag invalide"},400,request);
        async function postsByHashtag() {
          const normalized = normalizeHashtag(tag);
          const filter = {...query, is_thread_child:{$ne:true}, repost_of:null, $or:[{author_id:uid},{visibility:{$nin:["private","followers"]}},{author_id:{$in:followingIds},visibility:"followers"}]};
          const collection = db.collection("posts");
          const cursor = collection.find(filter,{projection:{id:1,content:1,caption:1,hashtags:1}}).sort({created_at:-1,id:-1});
          const selected: string[] = [];
          let matches = 0;
          try {
            for await (const post of cursor) {
              const content = post.content || post.caption || "";
              if (isMutedForUser(content,user.muted_words) || !(post.hashtags || hashtagKeys(content)).includes(normalized)) continue;
              if (matches++ < skip) continue;
              selected.push(post.id);
              if (selected.length >= limit) break;
            }
          } finally { await cursor.close(); }
          return selected.length ? collection.find({...filter,id:{$in:selected,$nin:hidden}},{projection:{_id:0}}).sort({created_at:-1,id:-1}).toArray() : [];
        }
        const posts=url.pathname === "/api/posts" ? await postsByHashtag() : await db.collection("posts").find(query,{projection:{_id:0}}).sort({created_at:-1}).skip(skip).limit(limit).toArray(),visiblePosts=posts.filter((p:any)=>!isMutedForUser(`${p.content||""} ${p.caption||""}`,user.muted_words)),ids=visiblePosts.map((p:any)=>p.id).filter(Boolean);
        const [liked,saved]=ids.length?await Promise.all([db.collection("likes").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray(),db.collection("saved_posts").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray()]):[[],[]],likedIds=new Set(liked.map((x:any)=>x.post_id)),savedIds=new Set(saved.map((x:any)=>x.post_id));
        return json(visiblePosts.map((p:any)=>({...p,is_liked:likedIds.has(p.id),is_saved:savedIds.has(p.id)})),200,request);
      }

      if (url.pathname === "/api/stories/feed" && request.method === "GET") {
        const follows=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1}}).toArray();
        const excluded = new Set(await excludedAuthors());
        const allowed=[uid,...follows.map((x:any)=>x.followed_id)].filter((id) => !excluded.has(id)), cutoff=new Date(Date.now()-86400000).toISOString();
        const stories=await db.collection("stories").find({author_id:{$in:allowed},created_at:{$gte:cutoff}},{projection:{_id:0}}).sort({created_at:-1}).limit(500).toArray();
        const authorIds=[...new Set(stories.map((s:any)=>s.author_id).filter(Boolean))], users=authorIds.length?await db.collection("users").find({id:{$in:authorIds}},{projection:{_id:0,id:1,username:1,profile_pic:1,is_verified:1}}).toArray():[];
        const userMap=new Map(users.map((u:any)=>[u.id,u])), groups=new Map<string,any>();
        for(const s of stories){const found=userMap.has(s.author_id),a:any=userMap.get(s.author_id)||{};if(!groups.has(s.author_id))groups.set(s.author_id,{user_id:s.author_id,username:found?(a.username||""):(s.author_username||""),profile_pic:found?(a.profile_pic??null):(s.author_profile_pic||null),is_verified:Boolean(a.is_verified),stories:[],last_story_time:s.created_at});groups.get(s.author_id).stories.push(s);}
        const out=Array.from(groups.values());for(const g of out)g.stories.sort((a:any,b:any)=>String(a.created_at).localeCompare(String(b.created_at)));out.sort((a:any,b:any)=>a.user_id===uid?-1:b.user_id===uid?1:String(b.last_story_time).localeCompare(String(a.last_story_time)));
        return json(out,200,request);
      }
      if (url.pathname === "/api/search" && request.method === "GET") {
        const q=String(url.searchParams.get("q")||"").trim(),type=String(url.searchParams.get("type")||"all"),skip=Math.max(0,Number(url.searchParams.get("skip")||0)),limit=Math.max(1,Math.min(30,Number(url.searchParams.get("limit")||20)));
        if(!q)return json({users:[],posts:[],hashtags:[]},200,request);
        if(!["all","top","latest","people","media"].includes(type))return json({detail:"Type de recherche invalide"},400,request);
        const safeQ=q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),tagNeedle=q.replace(/^#/,"").toLowerCase();
        const followingRows=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1}}).toArray(),followingIds=followingRows.map((x:any)=>String(x.followed_id||"")).filter(Boolean),reciprocal=followingIds.length?await db.collection("follows").find({follower_id:{$in:followingIds},followed_id:uid,status:"following"},{projection:{_id:0,follower_id:1}}).toArray():[],visibleUsers=await db.collection("users").find({$or:[{is_private:{$ne:true}},{id:uid},{id:{$in:followingIds}}]},{projection:{_id:0,id:1}}).toArray(),visibleIds=visibleUsers.map((x:any)=>String(x.id));
        let users:any[]=[];
        if(type==="all"||type==="people"){
          const found=await db.collection("users").find({$and:[{id:{$nin:await excludedAuthors()}},{$or:[{username:{$regex:safeQ,$options:"i"}},{bio:{$regex:safeQ,$options:"i"}}]}]},{projection:{_id:0,password:0}}).skip(skip).limit(limit).toArray();
          const followed=new Set(followingIds);users=found.map((u:any)=>({id:u.id,username:u.username,bio:u.bio||"",profile_pic:u.profile_pic||null,followers_count:u.followers_count||0,following_count:u.following_count||0,is_following:followed.has(u.id),is_private:Boolean(u.is_private),created_at:u.created_at,is_verified:Boolean(u.is_verified),is_premium:hasPremium(u)}));
        }
        let posts:any[]=[];
        if(type!=="people"){
          const query:any={author_id:{$in:visibleIds},soft_deleted:{$ne:true},is_draft:{$ne:true},is_thread_child:{$ne:true},content:{$regex:safeQ,$options:"i"}};
          if(type==="media")query.media_url={$exists:true,$ne:null};
          const cursor=db.collection("posts").find(query,{projection:{_id:0}});
          if(type==="top")cursor.sort({likes_count:-1,comments_count:-1,created_at:-1});else cursor.sort({created_at:-1});
          posts=await cursor.skip(skip).limit(limit).toArray();
          const ids=posts.map((p:any)=>p.id).filter(Boolean),[liked,saved]=ids.length?await Promise.all([db.collection("likes").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray(),db.collection("saved_posts").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray()]):[[],[]],likedIds=new Set(liked.map((x:any)=>x.post_id)),savedIds=new Set(saved.map((x:any)=>x.post_id));
          posts=posts.map((p:any)=>({...p,is_liked:likedIds.has(p.id),is_saved:savedIds.has(p.id)}));
        }
        const hashtagRows=type==="all"?await db.collection("posts").find({author_id:{$in:visibleIds},soft_deleted:{$ne:true},is_thread_child:{$ne:true},content:{$regex:"#"+safeQ.replace(/^#/,""),$options:"i"}},{projection:{_id:0,content:1}}).limit(300).toArray():[],tagCounts=new Map<string,any>();
        for(const row of hashtagRows)for(const match of String(row.content||"").matchAll(/#([\p{L}0-9_]+)/gu)){const display=match[1],key=display.toLowerCase();if(!key.includes(tagNeedle))continue;const entry=tagCounts.get(key)||{tag:"#"+display,normalized:key,post_count:0};entry.post_count++;tagCounts.set(key,entry);}
        return json({users,posts,hashtags:Array.from(tagCounts.values()).sort((a:any,b:any)=>b.post_count-a.post_count).slice(0,10)},200,request);
      }
      if (url.pathname === "/api/users/search" && request.method === "GET") {
        const q=String(url.searchParams.get("q")||"").trim();if(!q)return json([],200,request);const safeQ=q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
        const users=await db.collection("users").find({id:{$nin:await excludedAuthors()},$or:[{username:{$regex:safeQ,$options:"i"}},{bio:{$regex:safeQ,$options:"i"}}]},{projection:{_id:0,password:0}}).limit(20).toArray(),ids=users.map((u:any)=>u.id).filter(Boolean);
        const follows=ids.length?await db.collection("follows").find({follower_id:uid,followed_id:{$in:ids},status:"following"},{projection:{_id:0,followed_id:1}}).toArray():[], following=new Set(follows.map((x:any)=>x.followed_id));
        return json(users.map((u:any)=>({id:u.id,username:u.username,bio:u.bio||"",profile_pic:u.profile_pic||null,followers_count:u.followers_count||0,following_count:u.following_count||0,is_following:following.has(u.id),is_private:Boolean(u.is_private),created_at:u.created_at,is_verified:Boolean(u.is_verified),is_premium:hasPremium(u)})),200,request);
      }
      if (url.pathname === "/api/trending/hashtags" && request.method === "GET") {
        const limit=Math.max(1,Math.min(50,Number(url.searchParams.get("limit")||10))),since=new Date(Date.now()-86400000).toISOString(),publicAuthors=await db.collection("users").distinct("id",{is_private:{$ne:true}}),posts=await db.collection("posts").find({author_id:{$in:publicAuthors},created_at:{$gte:since},visibility:{$nin:["private","followers"]},soft_deleted:{$ne:true},is_draft:{$ne:true},repost_of:null},{projection:{_id:0,content:1,caption:1,likes_count:1}}).sort({created_at:-1}).limit(3000).toArray(),stats=new Map<string,any>();
        for(const p of posts){const seen=new Set<string>();for(const display of extractHashtags(String(p.content||p.caption||""))){const key=normalizeHashtag(display);if(seen.has(key))continue;seen.add(key);const e=stats.get(key)||{display,count:0,likes:0};e.count++;e.likes+=Number(p.likes_count||0);stats.set(key,e);}}
        const trending=Array.from(stats.entries()).map(([key,e]:any)=>({tag:"#"+e.display,normalized:key,post_count:e.count,posts_24h:e.count,likes:e.likes,score:Math.round((e.count*3+e.likes*.1)*100)/100})).sort((a:any,b:any)=>b.score-a.score).slice(0,limit);return json({success:true,trending},200,request);
      }
      if (url.pathname === "/api/finance" && request.method === "GET") {
        const catalog:any={bitcoin:"Bitcoin",ethereum:"Ethereum",solana:"Solana",cardano:"Cardano",ripple:"XRP",dogecoin:"Dogecoin"},cfg:any=user.widget_stack_config||{},ids=(url.searchParams.get("ids")||"").split(",").map(x=>x.trim()).filter(Boolean),want=(ids.length?ids:(cfg.finance_assets||["bitcoin","ethereum","solana"])).filter((x:any)=>catalog[x]).slice(0,10);try{const r=await fetch("https://api.coingecko.com/api/v3/simple/price?ids="+encodeURIComponent(want.join(","))+"&vs_currencies=eur&include_24hr_change=true"),d:any=r.ok?await r.json():{};return json({assets:want.map((id:any)=>({id,name:catalog[id],price_eur:d[id]?.eur??null,change_24h:d[id]?.eur_24h_change??null})),catalog},200,request);}catch{return json({assets:[],catalog},200,request);}
      }
      if (url.pathname === "/api/wwe/events" && request.method === "GET") {
        const result = await wweEvents(db);
        return json(result, result.events.length ? 200 : 503, request);
      }
      if (url.pathname === "/api/users/me/sports-favorites" && request.method === "GET") {
        return json({leagues:Array.isArray(user.sports_favorite_leagues)?user.sports_favorite_leagues:[],teams:Array.isArray(user.sports_favorite_teams)?user.sports_favorite_teams:[]},200,request);
      }
      if (url.pathname === "/api/users/me/sports-favorites" && request.method === "PUT") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const clean=(value:any)=>[...new Set((Array.isArray(value)?value:[]).map(String).filter((x:string)=>x.length>0&&x.length<=80))].slice(0,100);
        const leagues=clean(b?.leagues),teams=clean(b?.teams);
        await db.collection("users").updateOne({id:uid},{$set:{sports_favorite_leagues:leagues,sports_favorite_teams:teams}});
        return json({success:true,leagues,teams},200,request);
      }
      if (url.pathname === "/api/users/me/sports-favorites/toggle" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const kind=b?.kind==="team"?"team":b?.kind==="league"?"league":null,id=String(b?.id||"").trim();
        if(!kind||!id||id.length>80)return json({detail:"Favori invalide"},400,request);
        const field=kind==="team"?"sports_favorite_teams":"sports_favorite_leagues",current=Array.isArray(user[field])?user[field].map(String):[],next=current.includes(id)?current.filter((x:string)=>x!==id):[...current,id].slice(-100);
        await db.collection("users").updateOne({id:uid},{$set:{[field]:next}});
        return json({success:true,kind,id,active:next.includes(id),leagues:kind==="league"?next:(Array.isArray(user.sports_favorite_leagues)?user.sports_favorite_leagues:[]),teams:kind==="team"?next:(Array.isArray(user.sports_favorite_teams)?user.sports_favorite_teams:[])},200,request);
      }
      if (url.pathname === "/api/livescores" && request.method === "GET") {
        const now=new Date(),from=new Date(now.getTime()-6*3600000).toISOString(),to=new Date(now.getTime()+48*3600000).toISOString();
        const rows=await db.collection("live_scores").find({$or:[{starts_at:{$gte:from,$lte:to}},{status:{$in:["live","in_progress"]}}]},{projection:{_id:0}}).sort({starts_at:1}).limit(100).toArray();
        return json({matches:rows,updated_at:now.toISOString(),source:rows.length?"cache":"none",favorites:{leagues:Array.isArray(user.sports_favorite_leagues)?user.sports_favorite_leagues:[],teams:Array.isArray(user.sports_favorite_teams)?user.sports_favorite_teams:[]}},200,request);
      }
      if (url.pathname === "/api/users/me/profile-views" && request.method === "GET") {
        const since=new Date(Date.now()-30*86400000).toISOString(),rows=await db.collection("profile_views").find({profile_id:uid,ts:{$gte:since}},{projection:{_id:0,viewer_id:1,ts:1}}).sort({ts:-1}).limit(500).toArray(),ordered:string[]=[],seen=new Set<string>();for(const x of rows)if(x.viewer_id&&!seen.has(x.viewer_id)){seen.add(x.viewer_id);ordered.push(x.viewer_id);}let visitors:any[]=[];if(hasPremium(user)&&ordered.length){const top=ordered.slice(0,12),us=await db.collection("users").find({id:{$in:top}},{projection:{_id:0,id:1,username:1,profile_pic:1,is_verified:1,is_premium:1,referral_premium_until:1 }}).toArray(),m=new Map(us.map((u:any)=>[u.id,u]));visitors=top.map(id=>m.get(id)).filter(Boolean);}return json({count:ordered.length,is_premium:hasPremium(user),visitors},200,request);
      }
      const authSessions = db.collection("sessions");
      const authSessionRoute = url.pathname.match(/^\/api\/users\/me\/sessions\/([^/]+)$/);
      if (url.pathname === "/api/users/me/sessions" && request.method === "GET") {
        const sessions = await authSessions.find({ user_id: uid, kind: "auth", is_active: true, expires_at: { $gt: new Date().toISOString() } },
          { projection: { _id: 0, id: 1, device_name: 1, device_type: 1, location: 1, created_at: 1, last_activity: 1 } })
          .sort({ last_activity: -1 }).toArray();
        return json({ sessions: sessions.map((session) => ({...session, is_current: session.id === user.currentSessionId})), can_logout_others: Boolean(user.currentSessionId) }, 200, request);
      }
      const logoutCurrent = url.pathname === "/api/users/me/sessions/logout" && request.method === "POST";
      const logoutOthers = url.pathname === "/api/users/me/sessions/logout-others" && request.method === "POST";
      if (logoutCurrent || logoutOthers || authSessionRoute && request.method === "DELETE") {
        if (logoutOthers && !user.currentSessionId) return json({detail:"Reconnectez-vous pour identifier cet appareil."},409,request);
        const id = logoutCurrent ? user.currentSessionId : authSessionRoute ? decodeURIComponent(authSessionRoute[1]) : "";
        if (logoutCurrent && !id) return json({success:true,revoked:0},200,request);
        const filter = {user_id:uid,kind:"auth",is_active:true,id:logoutOthers ? {$ne:user.currentSessionId} : id};
        const now = new Date().toISOString();
        const result = await authSessions.updateMany(filter, {$set:{is_active:false,revoked_at:now}});
        if (env.REALTIME) await env.REALTIME.get(env.REALTIME.idFromName(uid)).fetch("https://realtime.internal/revoke", {
          method:"POST", body:JSON.stringify(logoutOthers ? {except:user.currentSessionId} : {ids:[id]}),
        }).catch(() => undefined);
        return json({success:true,revoked:result.modifiedCount},200,request);
      }

      if (url.pathname === "/api/users/me/sessions/start" && request.method === "POST") {
        const now=new Date().toISOString();if(user.privacy_strict)return json({success:true,session_id:"",started_at:now,privacy_strict:true},200,request);const sessionId=crypto.randomUUID();await db.collection("users").updateOne({id:uid},{$set:{last_active:now,last_session_start:now}});await db.collection("sessions").insertOne({id:sessionId,user_id:uid,started_at:now,last_activity:now,is_active:true});return json({success:true,session_id:sessionId,started_at:now},200,request);
      }
      const sessionPingRoute = url.pathname.match(/^\/api\/users\/me\/sessions\/([^/]+)\/ping$/);      if (sessionPingRoute && request.method === "POST") {        const sessionId = decodeURIComponent(sessionPingRoute[1]);        const now = new Date().toISOString();        await db.collection("users").updateOne({id:uid},{$set:{last_active:now}});        await db.collection("sessions").updateOne({id:sessionId,user_id:uid,kind:{$ne:"auth"}},{$set:{last_activity:now}});        return json({success:true,session_id:sessionId},200,request);      }      if (url.pathname === "/api/users/me/sessions/ping" && request.method === "POST") {let b:any={};try{b=await request.json();}catch{}const now=new Date().toISOString();await db.collection("users").updateOne({id:uid},{$set:{last_active:now}});if(b?.session_id)await db.collection("sessions").updateOne({id:b.session_id,user_id:uid,kind:{$ne:"auth"}},{$set:{last_activity:now}});return json({success:true,session_id:b?.session_id||""},200,request);}
      const sessionEndRoute = url.pathname.match(/^\/api\/users\/me\/sessions\/([^/]+)\/end$/);
      if (sessionEndRoute && request.method === "POST") { const sessionId=decodeURIComponent(sessionEndRoute[1]); const now=new Date().toISOString(); await db.collection("sessions").updateOne({id:sessionId,user_id:uid,kind:{$ne:"auth"}},{$set:{is_active:false,ended_at:now,last_activity:now}}); return json({success:true,session_id:sessionId},200,request); }
      if (url.pathname === "/api/users/me/sessions/end" && request.method === "POST") {let b:any={};try{b=await request.json();}catch{}if(b?.session_id)await db.collection("sessions").updateOne({id:b.session_id,user_id:uid,kind:{$ne:"auth"}},{$set:{is_active:false,ended_at:new Date().toISOString(),duration:Math.max(0,Number(b.duration||0))}});return json({success:true,session_id:b?.session_id||""},200,request);}
      if (url.pathname === "/api/users/me/screen-time" && request.method === "GET") {const day=/^\d{4}-\d{2}-\d{2}$/.test(String(url.searchParams.get("day")||""))?String(url.searchParams.get("day")):new Date().toISOString().slice(0,10),row=await db.collection("screen_time").findOne({user_id:uid,day},{projection:{_id:0,seconds:1}});return json({day,seconds:Number(row?.seconds||0)},200,request);}      if (url.pathname === "/api/users/me/screen-time" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const day=/^\d{4}-\d{2}-\d{2}$/.test(String(b?.day||""))?String(b.day):new Date().toISOString().slice(0,10),delta=Math.max(0,Math.min(3600,Math.floor(Number(b?.delta_seconds??b?.seconds??0))));if(delta)await db.collection("screen_time").updateOne({user_id:uid,day},{$inc:{seconds:delta},$setOnInsert:{user_id:uid,day}},{upsert:true});const row=await db.collection("screen_time").findOne({user_id:uid,day},{projection:{_id:0,seconds:1}});return json({day,seconds:Number(row?.seconds||0)},200,request);}
      if (url.pathname === "/api/sessions/start" && request.method === "POST") {
        const user=await db.collection("users").findOne({id:uid},{projection:{_id:0,privacy_strict:1}}),now=new Date().toISOString();if(user?.privacy_strict)return json({success:true,session_id:"",started_at:now,privacy_strict:true},200,request);const sessionId=crypto.randomUUID();await db.collection("users").updateOne({id:uid},{$set:{last_active:now,last_session_start:now}});await db.collection("sessions").insertOne({id:sessionId,user_id:uid,started_at:now,last_activity:now,is_active:true});return json({success:true,session_id:sessionId,started_at:now},200,request);
      }
      if (url.pathname === "/api/sessions/ping" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const now=new Date().toISOString();await db.collection("users").updateOne({id:uid},{$set:{last_active:now}});if(b?.session_id)await db.collection("sessions").updateOne({id:b.session_id,user_id:uid,kind:{$ne:"auth"}},{$set:{last_activity:now}});return json({success:true,session_id:b?.session_id||""},200,request);}
      if (url.pathname === "/api/sessions/end" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}if(b?.session_id)await db.collection("sessions").updateOne({id:b.session_id,user_id:uid,kind:{$ne:"auth"}},{$set:{is_active:false,ended_at:new Date().toISOString(),duration:Math.max(0,Number(b.duration||0))}});return json({success:true,session_id:b?.session_id||""},200,request);}
      if (url.pathname === "/api/screen-time/add" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const day=/^\d{4}-\d{2}-\d{2}$/.test(String(b?.day||""))?String(b.day):new Date().toISOString().slice(0,10),delta=Math.max(0,Math.min(3600,Math.floor(Number(b?.delta_seconds||0))));if(delta)await db.collection("screen_time").updateOne({user_id:uid,day},{$inc:{seconds:delta},$setOnInsert:{user_id:uid,day}},{upsert:true});const row=await db.collection("screen_time").findOne({user_id:uid,day},{projection:{_id:0,seconds:1}});return json({day,seconds:Number(row?.seconds||0)},200,request);}
      if (["/api/analytics/stats","/api/analytics/me/stats"].includes(url.pathname) && request.method === "GET") {
        const today=new Date().toISOString().slice(0,10),posts=await db.collection("posts").find({author_id:uid},{projection:{_id:0,likes_count:1,comments_count:1,views:1,created_at:1}}).toArray(),[followers,following,newFollowers]=await Promise.all([db.collection("follows").countDocuments({followed_id:uid,status:"following"}),db.collection("follows").countDocuments({follower_id:uid,status:"following"}),db.collection("follows").countDocuments({followed_id:uid,status:"following",created_at:{$gte:today}})]),likes=posts.reduce((s:number,p:any)=>s+Number(p.likes_count||0),0),comments=posts.reduce((s:number,p:any)=>s+Number(p.comments_count||0),0),views=posts.reduce((s:number,p:any)=>s+Number(p.views||0),0);return json({total_posts:posts.length,posts_today:posts.filter((p:any)=>String(p.created_at||"")>=today).length,total_likes:likes,total_comments:comments,total_views:views,followers_count:followers,following_count:following,new_followers_today:newFollowers,engagement_rate:posts.length?Math.round(((likes+comments)/posts.length)*10)/10:0},200,request);
      }
      if (["/api/analytics/trends","/api/analytics/me/trends"].includes(url.pathname) && request.method === "GET") {
        const days=Math.max(1,Math.min(365,Number(url.searchParams.get("days")||30))),since=new Date(Date.now()-days*86400000).toISOString(),posts=await db.collection("posts").find({author_id:uid,created_at:{$gte:since}},{projection:{_id:0,id:1,created_at:1}}).toArray(),ids=posts.map((p:any)=>p.id),[likes,comments,followers]=await Promise.all([ids.length?db.collection("likes").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():Promise.resolve([]),ids.length?db.collection("comments").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():Promise.resolve([]),db.collection("follows").find({followed_id:uid,status:"following",created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray()]),count=(arr:any[])=>{const m:any={};for(const x of arr){const d=String(x.created_at||"").slice(0,10);m[d]=(m[d]||0)+1;}return m},pc=count(posts),lc=count(likes),cc=count(comments),fc=count(followers),out:any[]=[];for(let i=days-1;i>=0;i--){const d=new Date(Date.now()-i*86400000).toISOString().slice(0,10);out.push({date:d.slice(5),posts:pc[d]||0,likes:lc[d]||0,comments:cc[d]||0,followers:fc[d]||0});}return json(out,200,request);
      }
      if (url.pathname === "/api/analytics/me/top-posts" && request.method === "GET") {const limit=Math.max(1,Math.min(50,Number(url.searchParams.get("limit")||10))),rows=await db.collection("posts").find({author_id:uid},{projection:{_id:0,id:1,content:1,caption:1,likes_count:1,comments_count:1,views:1,created_at:1}}).sort({likes_count:-1,views:-1,created_at:-1}).limit(limit).toArray();return json(rows.map((p:any)=>({post_id:p.id,content:p.content||p.caption||"",likes_count:Number(p.likes_count||0),comments_count:Number(p.comments_count||0),views:Number(p.views||0),created_at:p.created_at||null})),200,request);}
      if (url.pathname === "/api/analytics/me/activity/hourly" && request.method === "GET") {const days=Math.max(1,Math.min(365,Number(url.searchParams.get("days")||30))),since=new Date(Date.now()-days*86400000).toISOString(),posts=await db.collection("posts").find({author_id:uid,created_at:{$gte:since}},{projection:{_id:0,id:1,created_at:1}}).toArray(),ids=posts.map((p:any)=>p.id),events:any[]=[...posts.map((p:any)=>({type:"posts",created_at:p.created_at})),...(ids.length?await db.collection("likes").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():[]).map((x:any)=>({type:"likes",created_at:x.created_at})),...(ids.length?await db.collection("comments").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():[]).map((x:any)=>({type:"comments",created_at:x.created_at}))],counts:any={};for(const e of events){const h=new Date(e.created_at||0).getUTCHours();if(Number.isFinite(h)){const k=`${h}:00|${e.type}`;counts[k]=(counts[k]||0)+1;}}return json(Object.entries(counts).map(([key,activity_count])=>{const [hour,type]=key.split("|");return{hour,type,activity_count};}),200,request);}

      if(url.pathname==="/api/messages/conversations"&&request.method==="GET"){
        const now=new Date().toISOString(),msgs=await db.collection("messages").find({$or:[{sender_id:uid},{recipient_id:uid}]},{projection:{_id:0,content:1,sender_id:1,recipient_id:1,created_at:1,media_type:1,expires_at:1,read:1}}).sort({created_at:-1}).limit(1000).toArray(),clears=await db.collection("conversation_clears").find({user_id:uid},{projection:{_id:0,peer_id:1,cleared_at:1}}).toArray(),prefs=await db.collection("conversation_prefs").find({user_id:uid},{projection:{_id:0}}).toArray(),clearMap=new Map(clears.map((x:any)=>[x.peer_id,x.cleared_at])),prefMap=new Map(prefs.map((x:any)=>[x.target_id,x])),latest=new Map<string,any>();
        for(const m of msgs){const peer=m.sender_id===uid?m.recipient_id:m.sender_id;if(latest.has(peer)||(m.expires_at&&m.expires_at<=now)||(clearMap.get(peer)&&String(m.created_at||"")<=String(clearMap.get(peer))))continue;latest.set(peer,m);}
        const ids=[...latest.keys()];if(!ids.length)return json([],200,request);const users=await db.collection("users").find({id:{$in:ids}},{projection:{_id:0,id:1,username:1,profile_pic:1,last_active:1,show_active_status:1}}).toArray(),userMap=new Map(users.map((x:any)=>[x.id,x])),unreads=await db.collection("messages").aggregate([{$match:{sender_id:{$in:ids},recipient_id:uid,read:false}},{$group:{_id:"$sender_id",n:{$sum:1}}}]).toArray(),unreadMap=new Map(unreads.map((x:any)=>[x._id,x.n])),cutoff=new Date(Date.now()-120000).toISOString(),out:any[]=[];
        for(const [peer,m] of latest){const u:any=userMap.get(peer);if(!u)continue;const p:any=prefMap.get(peer)||{},content=String(m.content||"");out.push({user_id:u.id,username:u.username,profile_pic:u.profile_pic||null,last_message:content?content.slice(0,120):(m.media_type==="audio"?"🎤 Message vocal":m.media_type?"📷 Photo":""),last_message_time:m.created_at,unread_count:Number(unreadMap.get(peer)||0),pinned:Boolean(p.pinned),muted:Boolean(p.muted),marked_unread:Boolean(p.marked_unread),is_online:u.show_active_status!==false&&String(u.last_active||"")>=cutoff});}return json(out,200,request);
      }
      if(url.pathname==="/api/notes"){
        if(request.method==="GET"){const now=new Date().toISOString(),following=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1,following_id:1}}).toArray(),followers=await db.collection("follows").find({$or:[{followed_id:uid},{following_id:uid}],status:"following"},{projection:{_id:0,follower_id:1}}).toArray(),a=new Set(following.map((x:any)=>x.followed_id||x.following_id).filter(Boolean)),b=new Set(followers.map((x:any)=>x.follower_id).filter(Boolean)),ids=[uid,...[...a].filter(x=>b.has(x))],notes=await db.collection("notes").find({user_id:{$in:ids},expires_at:{$gt:now}},{projection:{_id:0}}).sort({created_at:-1}).limit(100).toArray(),users=await db.collection("users").find({id:{$in:ids}},{projection:{_id:0,id:1,username:1,profile_pic:1}}).toArray(),um=new Map(users.map((x:any)=>[x.id,x]));const out=notes.map((n:any)=>{const u:any=um.get(n.user_id)||{};return{id:n.id,user_id:n.user_id,username:u.username,profile_pic:u.profile_pic||null,content:n.content||"",created_at:n.created_at,is_self:n.user_id===uid}}).sort((x:any,y:any)=>Number(y.is_self)-Number(x.is_self));return json({success:true,notes:out},200,request);}
        if(request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const content=String(b?.content||"").trim().slice(0,80);if(!content)return json({detail:"Note vide"},400,request);const now=new Date(),note={id:crypto.randomUUID(),user_id:uid,content,created_at:now.toISOString(),expires_at:new Date(now.getTime()+86400000).toISOString()};await db.collection("notes").deleteMany({user_id:uid});await db.collection("notes").insertOne(note);return json({success:true,note:{...note,username:user.username,profile_pic:user.profile_pic||null,is_self:true}},200,request);}
        if(request.method==="DELETE"){await db.collection("notes").deleteMany({user_id:uid});return json({success:true},200,request);}
      }
      const clearConversation=url.pathname.match(/^\/api\/messages\/conversations\/([^/]+)$/);
      if(clearConversation&&request.method==="DELETE"){await db.collection("conversation_clears").updateOne({user_id:uid,peer_id:decodeURIComponent(clearConversation[1])},{$set:{cleared_at:new Date().toISOString()}},{upsert:true});return json({success:true},200,request);}
      if(url.pathname==="/api/messages/groups-list"&&request.method==="GET"){const groups=await db.collection("group_chats").find({member_ids:uid},{projection:{_id:0}}).limit(100).toArray(),ids=groups.map((g:any)=>g.id),prefs=await db.collection("conversation_prefs").find({user_id:uid,target_id:{$in:ids}},{projection:{_id:0}}).toArray(),pm=new Map(prefs.map((p:any)=>[p.target_id,p]));const out=[];for(const g of groups){const last=await db.collection("group_messages").find({group_id:g.id,deleted_for:{$ne:uid}},{projection:{_id:0,content:1,media_urls:1,created_at:1,sender_username:1}}).sort({created_at:-1}).limit(1).next(),p:any=pm.get(g.id)||{};out.push({...g,last_message:last?(last.media_urls?.length?"📷 Photo":String(last.content||"").slice(0,120)):"",last_message_time:last?.created_at||g.created_at,pinned:Boolean(p.pinned),muted:Boolean(p.muted),marked_unread:Boolean(p.marked_unread)});}return json({success:true,groups:out},200,request);}
      if(url.pathname==="/api/messages/scheduled"){
        if(request.method==="GET"){const peer=url.searchParams.get("peer_id")||"",q:any={sender_id:uid,status:"pending"};if(peer)q.recipient_id=peer;const rows=await db.collection("scheduled_messages").find(q,{projection:{_id:0}}).sort({scheduled_at:1}).limit(100).toArray();return json(rows,200,request);}
        if(request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const recipientId=String(b?.recipient_id||"").trim(),content=String(b?.content||"").trim(),media=b?.media_url||null,when=new Date(String(b?.scheduled_at||""));if(!recipientId||(!content&&!media))return json({detail:"Destinataire et contenu requis"},400,request);if(Number.isNaN(when.getTime()))return json({detail:"Date de planification invalide"},400,request);const now=Date.now();if(when.getTime()<=now+30000)return json({detail:"Choisissez une heure dans le futur"},400,request);if(when.getTime()>now+30*86400000)return json({detail:"30 jours maximum"},400,request);const recipient=await db.collection("users").findOne({id:recipientId});if(!recipient)return json({detail:"Recipient not found"},404,request);if(!await messagingAllowed(db,user,recipient))return json({detail:"Messagerie indisponible. Un abonnement mutuel est requis pour les comptes mineurs."},403,request);const row={id:crypto.randomUUID(),sender_id:uid,recipient_id:recipientId,content:content.slice(0,10000),media_url:media,media_type:b?.media_type||null,scheduled_at:when.toISOString(),status:"pending",created_at:new Date().toISOString()};await db.collection("scheduled_messages").insertOne(row);return json({success:true,id:row.id,scheduled_at:row.scheduled_at},200,request);}
      }
      const scheduled=url.pathname.match(/^\/api\/messages\/scheduled\/([^/]+)(?:\/(send-now))?$/);
      if(scheduled){const id=decodeURIComponent(scheduled[1]),action=scheduled[2],s=await db.collection("scheduled_messages").findOne({id,sender_id:uid,status:"pending"});if(!s)return json({detail:"Message planifié introuvable"},404,request);if(request.method==="DELETE"&&!action){await db.collection("scheduled_messages").deleteOne({id,sender_id:uid,status:"pending"});return json({success:true},200,request);}if(request.method==="PUT"&&!action){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const when=new Date(String(b?.scheduled_at||"")),now=Date.now();if(Number.isNaN(when.getTime()))return json({detail:"Date invalide"},400,request);if(when.getTime()<=now+30000||when.getTime()>now+30*86400000)return json({detail:"Heure hors limites"},400,request);await db.collection("scheduled_messages").updateOne({id},{$set:{scheduled_at:when.toISOString()}});return json({success:true,scheduled_at:when.toISOString()},200,request);}if(request.method==="POST"&&action==="send-now"){const recipient=await db.collection("users").findOne({id:s.recipient_id});if(!recipient || !await messagingAllowed(db,user,recipient))return json({detail:"Envoi impossible"},409,request);const claim=await db.collection("scheduled_messages").updateOne({id,status:"pending"},{$set:{status:"sending"}});if(!claim.modifiedCount)return json({detail:"Envoi impossible"},409,request);const key=[uid,s.recipient_id].sort().join(":"),settings=await db.collection("conversation_settings").findOne({pair_key:key}),ttl=Number(settings?.ephemeral_ttl||0),now=new Date(),msg={id:crypto.randomUUID(),sender_id:uid,sender_username:user.username,sender_profile_pic:user.profile_pic||null,recipient_id:s.recipient_id,recipient_username:recipient.username,content:s.content||"",media_url:s.media_url||null,media_type:s.media_type||null,reply_to_id:null,expires_at:ttl>0?new Date(now.getTime()+ttl*1000).toISOString():null,read:false,created_at:now.toISOString()};await db.collection("messages").insertOne(msg);await db.collection("scheduled_messages").updateOne({id},{$set:{status:"sent",sent_at:now.toISOString(),message_id:msg.id}});await realtimeSend(env,String(s.recipient_id),{type:"new_message",data:msg});return json({success:true},200,request);}}
      const groupBase=url.pathname.match(/^\/api\/messages\/groups\/([^/]+)$/);
      if(groupBase){const gid=decodeURIComponent(groupBase[1]),g=await db.collection("group_chats").findOne({id:gid},{projection:{_id:0}});if(!g)return json({detail:"Group not found"},404,request);if(request.method==="GET"){if(!g.member_ids?.includes(uid))return json({detail:"Not a member"},403,request);return json({success:true,group:g},200,request);}if(request.method==="PUT"){if(!g.admin_ids?.includes(uid))return json({detail:"Seuls les admins peuvent modifier le groupe"},403,request);let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const update:any={updated_at:new Date().toISOString()};if("name" in b){const name=String(b.name||"").trim();if(!name)return json({detail:"Le nom du groupe doit être une chaîne non vide"},400,request);update.name=name;}if("avatar_url" in b)update.avatar_url=b.avatar_url||null;if(Object.keys(update).length===1)return json({detail:"Aucune donnée à mettre à jour"},400,request);await db.collection("group_chats").updateOne({id:gid},{$set:update});return json({success:true,group:await db.collection("group_chats").findOne({id:gid},{projection:{_id:0}})},200,request);}}
      if(url.pathname==="/api/messages/groups"&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const name=String(b?.name||"").trim(),members=Array.isArray(b?.member_ids)?b.member_ids:[];if(!name)return json({detail:"Le nom du groupe est requis"},400,request);if(members.length&&await db.collection("users").countDocuments({id:{$in:members}})!==new Set(members).size)return json({detail:"Certains utilisateurs n'existent pas"},400,request);const now=new Date().toISOString(),g={id:crypto.randomUUID(),name,avatar_url:b?.avatar_url||null,creator_id:uid,admin_ids:[uid],member_ids:[uid,...members.filter((x:any)=>x!==uid)],settings:{allow_members_to_add:b?.allow_members_to_add!==false,allow_members_to_send_media:b?.allow_members_to_send_media!==false},created_at:now,updated_at:now};await db.collection("group_chats").insertOne(g);return json({success:true,group:g},200,request);}
      const groupMsgs=url.pathname.match(/^\/api\/messages\/groups\/([^/]+)\/messages$/);
      if(groupMsgs){const gid=decodeURIComponent(groupMsgs[1]),g=await db.collection("group_chats").findOne({id:gid});if(!g)return json({detail:"Group not found"},404,request);if(!g.member_ids?.includes(uid))return json({detail:"Not a member"},403,request);if(request.method==="GET"){const limit=Math.min(Math.max(Number(url.searchParams.get("limit")||50),1),100),skip=Math.max(Number(url.searchParams.get("skip")||0),0),msgs=await db.collection("group_messages").find({group_id:gid,deleted_for:{$ne:uid}},{projection:{_id:0}}).sort({created_at:-1}).skip(skip).limit(limit).toArray();msgs.reverse();return json({success:true,messages:msgs},200,request);}if(request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const content=String(b?.content||"").trim(),media_urls=Array.isArray(b?.media_urls)?b.media_urls:[];if(!content&&!media_urls.length)return json({detail:"Le contenu du message est requis"},400,request);const peers=await db.collection("users").find({id:{$in:g.member_ids,$ne:uid}},{projection:{id:1,is_minor:1}}).toArray();for(const peer of peers)if(!await messagingAllowed(db,user,{id:peer.id,is_minor:peer.is_minor}))return json({detail:"Un abonnement mutuel est requis pour écrire aux membres mineurs ou depuis un compte mineur."},403,request);const msg={id:crypto.randomUUID(),group_id:gid,sender_id:uid,sender_username:user.username,sender_profile_pic:user.profile_pic||null,content:content.slice(0,10000),media_urls,reply_to_id:b?.reply_to_id||null,reactions:[],read_by:[uid],deleted_for:[],created_at:new Date().toISOString()};await db.collection("group_messages").insertOne(msg);for(const memberId of (g.member_ids||[]))if(memberId!==uid)await realtimeSend(env,memberId,{type:"group_message",data:msg});return json({success:true,message:msg},200,request);}}
      const groupMembers=url.pathname.match(/^\/api\/messages\/groups\/([^/]+)\/members$/);
      if(groupMembers){const gid=decodeURIComponent(groupMembers[1]),g=await db.collection("group_chats").findOne({id:gid});if(!g)return json({detail:"Group not found"},404,request);if(request.method==="GET"){if(!g.member_ids?.includes(uid))return json({detail:"Not a member"},403,request);const users=await db.collection("users").find({id:{$in:g.member_ids||[]}},{projection:{_id:0,id:1,username:1,profile_pic:1}}).toArray(),members=users.map((u:any)=>({...u,is_admin:g.admin_ids?.includes(u.id)||false,is_creator:u.id===g.creator_id})).sort((a:any,b:any)=>Number(b.is_creator)-Number(a.is_creator)||Number(b.is_admin)-Number(a.is_admin)||String(a.username||"").localeCompare(String(b.username||"")));return json({success:true,members,is_admin:g.admin_ids?.includes(uid)||false,creator_id:g.creator_id},200,request);}if(request.method==="POST"){if(!g.admin_ids?.includes(uid))return json({detail:"Admin only"},403,request);let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const member=String(b?.user_id||"");if(!await db.collection("users").findOne({id:member}))return json({detail:"User not found"},404,request);await db.collection("group_chats").updateOne({id:gid},{$addToSet:{member_ids:member},$set:{updated_at:new Date().toISOString()}});return json({success:true,message:"Member added"},200,request);}}
      const removeMember=url.pathname.match(/^\/api\/messages\/groups\/([^/]+)\/members\/([^/]+)$/);
      if(removeMember&&request.method==="DELETE"){const gid=decodeURIComponent(removeMember[1]),member=decodeURIComponent(removeMember[2]),g=await db.collection("group_chats").findOne({id:gid});if(!g)return json({detail:"Group not found"},404,request);const self=member===uid;if(!self&&!g.admin_ids?.includes(uid))return json({detail:"Seuls les admins peuvent retirer un membre"},403,request);if(member===g.creator_id&&!self)return json({detail:"Impossible de retirer le créateur du groupe"},400,request);const remaining=(g.member_ids||[]).filter((x:any)=>x!==member),admins=(g.admin_ids||[]).filter((x:any)=>x!==member);if(!remaining.length){await db.collection("group_chats").deleteOne({id:gid});await db.collection("group_messages").deleteMany({group_id:gid});return json({success:true,message:"Group deleted (last member left)"},200,request);}const set:any={member_ids:remaining,admin_ids:admins,updated_at:new Date().toISOString()};if(member===g.creator_id){const owner=admins[0]||remaining[0];set.creator_id=owner;if(!admins.includes(owner))set.admin_ids=[...admins,owner];}await db.collection("group_chats").updateOne({id:gid},{$set:set});return json({success:true,message:"Member removed"},200,request);}
      const groupAdmins=url.pathname.match(/^\/api\/messages\/groups\/([^/]+)\/admins(?:\/([^/]+))?$/);
      if(groupAdmins){const gid=decodeURIComponent(groupAdmins[1]),target=groupAdmins[2]?decodeURIComponent(groupAdmins[2]):null,g=await db.collection("group_chats").findOne({id:gid});if(!g)return json({detail:"Group not found"},404,request);if(!g.admin_ids?.includes(uid))return json({detail:"Admin only"},403,request);if(request.method==="POST"&&!target){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const member=String(b?.user_id||"");if(!g.member_ids?.includes(member))return json({detail:"Not a member"},400,request);await db.collection("group_chats").updateOne({id:gid},{$addToSet:{admin_ids:member},$set:{updated_at:new Date().toISOString()}});return json({success:true},200,request);}if(request.method==="DELETE"&&target){if(target===g.creator_id)return json({detail:"Impossible de rétrograder le créateur"},400,request);await db.collection("group_chats").updateOne({id:gid},{$pull:{admin_ids:target},$set:{updated_at:new Date().toISOString()}});return json({success:true},200,request);}}

      const messageStatus=url.pathname.match(/^\/api\/messages\/([^/]+)\/status$/);
      if(messageStatus&&request.method==="PUT"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const id=decodeURIComponent(messageStatus[1]),m=await db.collection("messages").findOne({id});if(!m)return json({detail:"Message not found"},404,request);if(m.recipient_id!==uid)return json({detail:"Not authorized"},403,request);const status=String(b?.status||""),now=new Date().toISOString();if(status==="read"&&user.read_receipts===false){await db.collection("messages").updateOne({id},{$set:{read:true,updated_at:now}});return json({success:true,status:"delivered"},200,request);}const update:any={status,updated_at:now};if(status==="delivered"&&!m.delivered_at)update.delivered_at=now;if(status==="read"){if(!m.read_at)update.read_at=now;update.read=true;if(!m.delivered_at)update.delivered_at=now;}await db.collection("messages").updateOne({id},{$set:update});return json({success:true,status},200,request);}
      const messageReact=url.pathname.match(/^\/api\/messages\/([^/]+)\/react$/);
      if(messageReact){const id=decodeURIComponent(messageReact[1]),m=await db.collection("messages").findOne({id});if(!m)return json({detail:"Message not found"},404,request);if(![m.sender_id,m.recipient_id].includes(uid))return json({detail:"Not authorized"},403,request);let reactions=Array.isArray(m.reactions)?m.reactions:[];if(request.method==="DELETE"){reactions=reactions.filter((r:any)=>r.user_id!==uid);await db.collection("messages").updateOne({id},{$set:{reactions}});return json({success:true,reactions},200,request);}if(request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const emoji=String(b?.emoji||"");if(!emoji)return json({detail:"Emoji requis"},400,request);const existing=reactions.find((r:any)=>r.user_id===uid),toggled_off=Boolean(existing&&existing.emoji===emoji);reactions=reactions.filter((r:any)=>r.user_id!==uid);if(!toggled_off)reactions.push({user_id:uid,emoji,created_at:new Date().toISOString()});await db.collection("messages").updateOne({id},{$set:{reactions}});if(!toggled_off&&m.sender_id!==uid){const n={id:crypto.randomUUID(),user_id:m.sender_id,type:"reaction",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,comment_content:emoji,read:false,created_at:new Date().toISOString()};await db.collection("notifications").insertOne(n);await realtimeSend(env,m.sender_id,{type:"notification",data:n});}return json({success:true,reactions,toggled_off},200,request);}}
      const deleteMessage=url.pathname.match(/^\/api\/messages\/([^/]+)$/);
      if(deleteMessage&&request.method==="DELETE"){const id=decodeURIComponent(deleteMessage[1]);let b:any={};try{b=await request.json();}catch{}const m=await db.collection("messages").findOne({id});if(!m)return json({detail:"Message not found"},404,request);if(![m.sender_id,m.recipient_id].includes(uid))return json({detail:"Not authorized"},403,request);if(b?.delete_for==="everyone"){if(m.sender_id!==uid)return json({detail:"Not authorized"},403,request);await db.collection("messages").deleteOne({id});return json({success:true,message:"Message deleted for everyone"},200,request);}await db.collection("messages").updateOne({id},{$addToSet:{deleted_by:uid}});return json({success:true,message:"Message deleted for you"},200,request);}

      const dmRoute=url.pathname.match(/^\/api\/messages\/([^/]+)$/);
      if(dmRoute&&request.method==="GET"){const peer=decodeURIComponent(dmRoute[1]),now=new Date().toISOString();await db.collection("messages").deleteMany({expires_at:{$ne:null,$lte:now},$or:[{sender_id:uid,recipient_id:peer},{sender_id:peer,recipient_id:uid}]});const clear=await db.collection("conversation_clears").findOne({user_id:uid,peer_id:peer}),q:any={deleted_by:{$ne:uid},$or:[{sender_id:uid,recipient_id:peer},{sender_id:peer,recipient_id:uid}],$and:[{$or:[{expires_at:null},{expires_at:{$gt:now}}]}]};if(clear?.cleared_at)q.created_at={$gt:clear.cleared_at};const msgs=await db.collection("messages").find(q,{projection:{_id:0}}).sort({created_at:-1}).limit(60).toArray();msgs.reverse();const reveal=user.read_receipts!==false,update:any=reveal?{read:true,status:"read",read_at:now}:{read:true};await db.collection("messages").updateMany({sender_id:peer,recipient_id:uid,read:false},{$set:update});return json(msgs,200,request);}
      if(url.pathname==="/api/messages"&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const recipientId=String(b?.recipient_id||""),recipient=await db.collection("users").findOne({id:recipientId},{projection:{_id:0,password:0}});if(!recipient)return json({detail:"Recipient not found"},404,request);const content=String(b?.content||"").trim();if(!content&&!b?.media_url)return json({detail:"Message vide"},400,request);if(!await messagingAllowed(db,user,recipient))return json({detail:"Messagerie indisponible. Un abonnement mutuel est requis pour les comptes mineurs."},403,request);const key=[uid,recipientId].sort().join(":"),settings=await db.collection("conversation_settings").findOne({pair_key:key}),ttl=Number(settings?.ephemeral_ttl||0),now=new Date(),msg={id:crypto.randomUUID(),sender_id:uid,sender_username:user.username,sender_profile_pic:user.profile_pic||null,recipient_id:recipientId,recipient_username:recipient.username,content:content.slice(0,10000),media_url:b?.media_url||null,media_type:b?.media_type||null,reply_to_id:b?.reply_to_id||null,expires_at:ttl>0?new Date(now.getTime()+ttl*1000).toISOString():null,read:false,created_at:now.toISOString()};await db.collection("messages").insertOne(msg);await realtimeSend(env,recipientId,{type:"new_message",data:msg});return json(msg,200,request);}
      const markRead=url.pathname.match(/^\/api\/messages\/mark-as-read\/([^/]+)$/);
      if(markRead&&request.method==="PUT"){const peer=decodeURIComponent(markRead[1]),now=new Date().toISOString(),reveal=user.read_receipts!==false,res=await db.collection("messages").updateMany({sender_id:peer,recipient_id:uid,read:false},{$set:reveal?{status:"read",read:true,read_at:now,updated_at:now}:{read:true,updated_at:now}});await db.collection("conversation_prefs").updateOne({user_id:uid,target_id:peer},{$set:{marked_unread:false}},{upsert:true});return json({success:true,marked_count:res.modifiedCount},200,request);}
      const eph=url.pathname.match(/^\/api\/messages\/conversations\/([^/]+)\/ephemeral$/);
      if(eph){const peer=decodeURIComponent(eph[1]),key=[uid,peer].sort().join(":");if(request.method==="GET"){const d=await db.collection("conversation_settings").findOne({pair_key:key});return json({ttl_seconds:Number(d?.ephemeral_ttl||0)},200,request);}if(request.method==="PUT"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const ttl=Number(b?.ttl_seconds||0);if(![0,300,3600,86400].includes(ttl))return json({detail:"Durée non autorisée"},400,request);await db.collection("conversation_settings").updateOne({pair_key:key},{$set:{ephemeral_ttl:ttl,updated_by:uid,updated_at:new Date().toISOString()}},{upsert:true});return json({success:true,ttl_seconds:ttl},200,request);}}
      const pref=url.pathname.match(/^\/api\/messages\/prefs\/([^/]+)$/);
      if(pref&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const update:any={updated_at:new Date().toISOString()};for(const k of ["pinned","muted","marked_unread"])if(k in b)update[k]=Boolean(b[k]);if(Object.keys(update).length===1)return json({detail:"Aucune préférence fournie"},400,request);await db.collection("conversation_prefs").updateOne({user_id:uid,target_id:decodeURIComponent(pref[1])},{$set:update},{upsert:true});const d=await db.collection("conversation_prefs").findOne({user_id:uid,target_id:decodeURIComponent(pref[1])});return json({success:true,pinned:Boolean(d?.pinned),muted:Boolean(d?.muted),marked_unread:Boolean(d?.marked_unread)},200,request);}

      if(url.pathname==="/api/posts/saved"&&request.method==="GET"){const saved=await db.collection("saved_posts").find({user_id:uid},{projection:{_id:0}}).sort({created_at:-1}).limit(200).toArray(),order=saved.map((x:any)=>x.post_id);if(!order.length)return json([],200,request);const posts=await db.collection("posts").find({id:{$in:order},soft_deleted:{$ne:true}},{projection:{_id:0}}).toArray(),byId=new Map(posts.map((p:any)=>[p.id,p])),likes=await db.collection("likes").find({post_id:{$in:order},user_id:uid},{projection:{_id:0,post_id:1}}).toArray(),liked=new Set(likes.map((x:any)=>x.post_id));return json(order.map((id:any)=>byId.get(id)).filter(Boolean).map((p:any)=>({...p,is_liked:liked.has(p.id),is_saved:true})),200,request);}
      const postAction=url.pathname.match(/^\/api\/posts\/([^/]+)\/(save|repost|vote)$/);
      if(postAction){const postId=decodeURIComponent(postAction[1]),action=postAction[2],original=await db.collection("posts").findOne({id:postId},{projection:{_id:0}});if(!original || original.soft_deleted || original.is_draft || !await canSeeAuthor(original.author_id))return json({detail:"Post not found"},404,request);
        if(action==="save"&&request.method==="POST"){const existing=await db.collection("saved_posts").findOne({post_id:postId,user_id:uid});if(existing){await db.collection("saved_posts").deleteOne({_id:existing._id});return json({saved:false},200,request);}await db.collection("saved_posts").insertOne({id:crypto.randomUUID(),post_id:postId,user_id:uid,created_at:new Date().toISOString()});return json({saved:true},200,request);}
        if(action==="repost"&&request.method==="POST"){if(original.author_id===uid)return json({detail:"Vous ne pouvez pas reposter votre propre publication"},400,request);if(await db.collection("posts").findOne({repost_of:postId,author_id:uid}))return json({detail:"Vous avez déjà reposté cette publication"},400,request);const repost={id:crypto.randomUUID(),author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content:original.content||"",media_type:original.media_type||null,media_url:original.media_url||null,media_urls:Array.isArray(original.media_urls)?original.media_urls:(original.media_url?[original.media_url]:[]),likes_count:0,comments_count:0,shares_count:0,repost_of:postId,original_author_username:original.author_username,original_author_id:original.author_id,original_author_profile_pic:original.author_profile_pic||null,original_author_is_verified:Boolean(original.author_is_verified),created_at:new Date().toISOString()};await db.collection("posts").insertOne(repost);await db.collection("posts").updateOne({id:postId},{$inc:{shares_count:1}});const rn={id:crypto.randomUUID(),user_id:original.author_id,type:"repost",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,post_id:postId,read:false,created_at:new Date().toISOString()};await db.collection("notifications").insertOne(rn);await realtimeSend(env,String(original.author_id),{type:"notification",data:rn});return json({...repost,is_liked:false,is_reposted:true},200,request);}
        if(action==="repost"&&request.method==="DELETE"){const existing=await db.collection("posts").findOne({repost_of:postId,author_id:uid});if(!existing)return json({detail:"Vous n'avez pas reposté cette publication"},404,request);await db.collection("posts").deleteOne({id:existing.id});await db.collection("posts").updateOne({id:postId,shares_count:{$gt:0}},{$inc:{shares_count:-1}});await db.collection("notifications").deleteMany({type:"repost",post_id:postId,from_user_id:uid});const updated=await db.collection("posts").findOne({id:postId},{projection:{_id:0,shares_count:1}});return json({reposted:false,shares_count:Number(updated?.shares_count||0)},200,request);}
        if(action==="vote"&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const optionId=String(b?.option_id||""),poll:any=original.poll;if(!poll)return json({detail:"Ce post ne contient pas de sondage"},400,request);const options=Array.isArray(poll.options)?poll.options.map((o:any)=>({...o})):[];if(!options.some((o:any)=>String(o.id)===optionId))return json({detail:"Option invalide"},400,request);const voters={...(poll.voters||{})},previous=voters[uid];if(previous!==optionId){for(const o of options){if(previous&&String(o.id)===String(previous))o.votes=Math.max(0,Number(o.votes||0)-1);if(String(o.id)===optionId)o.votes=Number(o.votes||0)+1;}voters[uid]=optionId;const updated={options,total_votes:Number(poll.total_votes||0)+(previous?0:1),voters};await db.collection("posts").updateOne({id:postId},{$set:{poll:updated}});original.poll=updated;}const liked=await db.collection("likes").findOne({post_id:postId,user_id:uid});return json({...original,is_liked:Boolean(liked),poll_user_vote:optionId},200,request);}
      }

      const softPost=url.pathname.match(/^\/api\/posts\/([^/]+)\/soft-delete$/);
      if(softPost&&request.method==="POST"){const postId=decodeURIComponent(softPost[1]),post=await db.collection("posts").findOne({id:postId});if(!post)return json({detail:"Post not found"},404,request);if(post.author_id!==uid)return json({detail:"Not authorized"},403,request);await db.collection("posts").updateOne({id:postId},{$set:{soft_deleted:true,deleted_at:new Date().toISOString()}});return json({success:true},200,request);}
      const softComment=url.pathname.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)\/soft-delete$/);
      if(softComment&&request.method==="POST"){const postId=decodeURIComponent(softComment[1]),commentId=decodeURIComponent(softComment[2]),comment=await db.collection("comments").findOne({id:commentId,post_id:postId});if(!comment)return json({detail:"Comment not found"},404,request);if(comment.author_id!==uid)return json({detail:"Not authorized"},403,request);await db.collection("comments").updateOne({id:commentId,post_id:postId},{$set:{soft_deleted:true,deleted_at:new Date().toISOString()}});return json({success:true},200,request);}
      const threadViewRoute=url.pathname.match(/^\/api\/posts\/([^/]+)\/thread$/);
      if(threadViewRoute&&request.method==="GET"){
        const requestedId=decodeURIComponent(threadViewRoute[1]);
        const root=await db.collection("posts").findOne({id:requestedId,soft_deleted:{$ne:true}},{projection:{_id:0}});
        if(!root || root.is_draft || !await canSeeAuthor(root.author_id))return json({detail:"Fil introuvable"},404,request);
        const author=await db.collection("users").findOne({id:root.author_id},{projection:{_id:0,id:1,is_private:1}});
        if(author?.is_private&&root.author_id!==uid&&!await db.collection("follows").findOne({follower_id:uid,followed_id:root.author_id,status:"following"}))return json({detail:"Fil privé"},403,request);
        if(!root.thread_id)return json({thread_id:null,posts:[root]},200,request);
        const posts=await db.collection("posts").find({thread_id:root.thread_id,soft_deleted:{$ne:true},is_draft:{$ne:true}},{projection:{_id:0}}).sort({thread_index:1}).toArray();
        return json({thread_id:root.thread_id,posts},200,request);
      }
      if(url.pathname==="/api/posts/thread"&&request.method==="POST"){
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const drafts=Array.isArray(b?.posts)?b.posts:[];
        if(drafts.length<2||drafts.length>20)return json({detail:"Un fil doit contenir entre 2 et 20 publications"},400,request);
        for(const draft of drafts){const text=String(draft?.content||"").trim();if(!text&&!draft?.attached_event_id)return json({detail:"Chaque publication du fil doit contenir du texte ou une sortie"},400,request);if(text.replace(/[\r\n]/g,"").length>275)return json({detail:"Chaque publication est limitée à 275 caractères"},400,request);}
        const threadId=crypto.randomUUID(),now=new Date().toISOString(),rootId=crypto.randomUUID(),posts:any[]=[];
        for(let index=0;index<drafts.length;index++){
          const draft:any=drafts[index],content=String(draft.content||"").trim(),rawUrls=Array.isArray(draft.media_urls)?draft.media_urls:[],mediaUrls=[...new Set(rawUrls.filter((x:any)=>typeof x==="string"&&x.length>0).slice(0,4))],id=index===0?rootId:crypto.randomUUID(),replyPolicy=["everyone","following","mutual","mentioned","verified"].includes(String(draft?.reply_policy))?String(draft.reply_policy):"everyone";
          const attachment = await attachedEvent(draft?.attached_event_id);
          if (draft?.attached_event_id && !attachment) return json({detail:"Sortie indisponible"},400,request);
          posts.push({id,attached_event_id:attachment?.id,attached_event:attachment,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content,hashtags:hashtagKeys(content),media_type:mediaUrls.length?"image":(draft?.media_type||null),media_url:mediaUrls[0]||draft?.media_url||null,media_urls:mediaUrls,likes_count:0,comments_count:0,shares_count:0,poll:null,affiliate_link:null,affiliate_clicks:0,mentioned_user_ids:[],reply_policy:replyPolicy,thread_id:threadId,thread_root_id:rootId,thread_index:index,thread_count:drafts.length,is_thread_child:index>0,reply_to_post_id:index?posts[index-1].id:null,created_at:now});
        }
        await db.collection("posts").insertMany(posts);
        return json({success:true,thread_id:threadId,posts:posts.map((p:any)=>({...p,is_liked:false,poll_user_vote:null}))},201,request);
      }
      const postRoute=url.pathname.match(/^\/api\/posts\/([^/]+)(?:\/(like|comments|view))?$/);
      if(postRoute){
        let postId=decodeURIComponent(postRoute[1]),action=postRoute[2]||"post";
        const requestedPostId=postId;
        const raw=await db.collection("posts").findOne({id:postId},{projection:{_id:0}});
        if(!raw || raw.soft_deleted || raw.is_draft || !await canSeeAuthor(raw.author_id) || ((!user || url.searchParams.get("public") === "1") && ["private","followers"].includes(raw.visibility)))return json({detail:"Post not found"},404,request);
        if (action === "post" && request.method === "PATCH") {
          if (raw.repost_of || raw.author_id !== uid) return json({detail:"Seul l’auteur peut modifier cette publication."},403,request);
          const now = new Date(), created = Date.parse(raw.created_at);
          if (user.is_admin !== true && (!Number.isFinite(created) || created > +now || +now - created >= 900000)) return json({detail:"Le délai de modification de 15 minutes est écoulé."},403,request);
          const body = await request.json().catch(() => null) as {content?:unknown} | null;
          if (typeof body?.content !== "string" || Object.keys(body).some(key => key !== "content")) return json({detail:"Seul le texte peut être modifié."},400,request);
          const content = body.content.trim();
          if (content.replace(/[\r\n]/g,"").length > 275 || (!content && !raw.media_url && !raw.media_urls?.length && !raw.poll && !raw.attached_event_id && !raw.quoted_post)) return json({detail:"Texte vide ou supérieur à 275 caractères."},400,request);
          const changes = {content,hashtags:hashtagKeys(content),edited_at:now.toISOString()};
          const result = await db.collection("posts").updateOne({id:requestedPostId,author_id:uid,soft_deleted:{$ne:true},is_draft:{$ne:true}},{$set:changes,$unset:{caption:""}});
          return result.matchedCount ? json(changes,200,request) : json({detail:"Publication introuvable."},404,request);
        }
        if(action==="post"&&request.method==="DELETE"){if(raw.author_id!==uid)return json({detail:"Not authorized"},403,request);await Promise.all([db.collection("posts").deleteOne({id:requestedPostId}),db.collection("likes").deleteMany({post_id:requestedPostId}),db.collection("comments").deleteMany({post_id:requestedPostId})]);if(raw.repost_of)await db.collection("posts").updateOne({id:raw.repost_of,shares_count:{$gt:0}},{$inc:{shares_count:-1}});return json({message:"Post deleted successfully"},200,request);}
        if(raw.repost_of){const orig=await db.collection("posts").findOne({id:raw.repost_of},{projection:{_id:0}});if(!orig || orig.soft_deleted || orig.is_draft || !await canSeeAuthor(orig.author_id) || ((!user || url.searchParams.get("public") === "1") && ["private","followers"].includes(orig.visibility)))return json({detail:"Post not found"},404,request);postId=String(raw.repost_of);Object.assign(raw,orig);}
        if (raw.media_type === "video" && !await accessibleClip(raw)) return json({detail:"Clip indisponible"},404,request);
        if(action==="post"&&request.method==="GET"){const liked=await db.collection("likes").findOne({post_id:postId,user_id:uid});return json({...raw,...(raw.media_type === "video" ? {media_url:clipSource(raw)} : {}),is_liked:Boolean(liked)},200,request);}
        if(action==="view"&&request.method==="POST"){
          if (raw.author_id !== uid) {
            const viewed = await db.collection("post_views").updateOne({ _id: uid + ":" + postId } as any, { $setOnInsert: { user_id: uid, post_id: postId, created_at: new Date().toISOString() } }, { upsert: true });
            if (viewed.upsertedCount) await db.collection("posts").updateOne({ id: postId }, { $inc: { views: 1 } });
          }
          return json({ success: true }, 200, request);
        }
        if(action==="like"&&request.method==="POST"){const existing=await db.collection("likes").findOne({post_id:postId,user_id:uid});if(existing){await db.collection("likes").deleteOne({_id:existing._id});await db.collection("posts").updateOne({id:postId,likes_count:{$gt:0}},{$inc:{likes_count:-1}});return json({liked:false},200,request);}await db.collection("likes").insertOne({id:crypto.randomUUID(),post_id:postId,user_id:uid,created_at:new Date().toISOString()});await db.collection("posts").updateOne({id:postId},{$inc:{likes_count:1}});if(raw.author_id!==uid){const n={id:crypto.randomUUID(),user_id:raw.author_id,type:"like",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,post_id:postId,read:false,created_at:new Date().toISOString()};await db.collection("notifications").insertOne(n);await realtimeSend(env,raw.author_id,{type:"notification",data:n});}return json({liked:true},200,request);}
        if(action==="comments"&&request.method==="GET"){const comments=await db.collection("comments").find({post_id:postId,soft_deleted:{$ne:true}},{projection:{_id:0}}).sort({created_at:-1}).limit(100).toArray(),ids=comments.map((x:any)=>x.id),authorIds=[...new Set(comments.map((x:any)=>x.author_id).filter(Boolean))],users=authorIds.length?await db.collection("users").find({id:{$in:authorIds}},{projection:{_id:0,id:1,username:1,profile_pic:1,is_verified:1,display_name:1,name:1,first_name:1,last_name:1}}).toArray():[],authors=new Map(users.map((x:any)=>[x.id,x])),likes=ids.length?await db.collection("comment_likes").find({comment_id:{$in:ids},user_id:uid},{projection:{_id:0,comment_id:1}}).toArray():[],liked=new Set(likes.map((x:any)=>x.comment_id));return json(comments.map((x:any)=>{const author:any=authors.get(x.author_id);const username=author?.username ?? x.author_username ?? "";const profile_pic=author ? author.profile_pic ?? null : x.profile_pic ?? x.author_profile_pic ?? null;return{...x,username,profile_pic,name:author?.display_name || author?.name || [author?.first_name,author?.last_name].filter(Boolean).join(" ") || x.name || username,author_username:author?.username??x.author_username,author_profile_pic:profile_pic,author_is_verified:author?Boolean(author.is_verified):Boolean(x.author_is_verified),is_liked:liked.has(x.id)};}),200,request);}
        if(action==="comments"&&request.method==="POST"){if(raw.allow_comments===false)return json({detail:"Les commentaires sont désactivés pour ce clip."},403,request);let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const policy=raw.reply_policy||"everyone";if(uid!==raw.author_id&&policy!=="everyone"){const [authorFollowsUser,userFollowsAuthor]=await Promise.all([db.collection("follows").findOne({follower_id:raw.author_id,followed_id:uid,status:"following"}),db.collection("follows").findOne({follower_id:uid,followed_id:raw.author_id,status:"following"})]);const allowed=policy==="following"?Boolean(authorFollowsUser):policy==="mutual"?Boolean(authorFollowsUser&&userFollowsAuthor):policy==="mentioned"?Array.isArray(raw.mentioned_user_ids)&&raw.mentioned_user_ids.includes(uid):policy==="verified"?Boolean(user.is_verified):false;if(!allowed)return json({detail:"L'auteur de cette publication limite les réponses."},403,request);}const content=String(b?.content||"").trim();if(!content)return json({detail:"Comment content is required"},400,request);const comment={id:crypto.randomUUID(),post_id:postId,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content,created_at:new Date().toISOString()};await db.collection("comments").insertOne(comment);await db.collection("posts").updateOne({id:postId},{$inc:{comments_count:1}});if(raw.author_id!==uid){const n={id:crypto.randomUUID(),user_id:raw.author_id,type:"comment",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,post_id:postId,comment_content:content,read:false,created_at:new Date().toISOString()};await db.collection("notifications").insertOne(n);await realtimeSend(env,raw.author_id,{type:"notification",data:n});}return json(comment,200,request);}
      }
      const commentRoute=url.pathname.match(/^\/api\/posts\/([^/]+)\/comments\/([^/]+)$/);
      if(commentRoute&&request.method==="DELETE"){const postId=decodeURIComponent(commentRoute[1]),commentId=decodeURIComponent(commentRoute[2]),comment=await db.collection("comments").findOne({id:commentId,post_id:postId});if(!comment)return json({detail:"Comment not found"},404,request);if(comment.author_id!==uid)return json({detail:"Not authorized"},403,request);await Promise.all([db.collection("comments").deleteOne({id:commentId}),db.collection("comment_replies").deleteMany({parent_comment_id:commentId}),db.collection("comment_likes").deleteMany({comment_id:commentId})]);await db.collection("posts").updateOne({id:postId,comments_count:{$gt:0}},{$inc:{comments_count:-1}});return json({message:"Comment deleted successfully"},200,request);}
      const commentLike=url.pathname.match(/^\/api\/comments\/([^/]+)\/like$/);
      if(commentLike&&request.method==="POST"){const commentId=decodeURIComponent(commentLike[1]),comment=await db.collection("comments").findOne({id:commentId});if(!comment)return json({detail:"Comment not found"},404,request);const existing=await db.collection("comment_likes").findOne({comment_id:commentId,user_id:uid});if(existing){await db.collection("comment_likes").deleteOne({_id:existing._id});return json({liked:false},200,request);}await db.collection("comment_likes").insertOne({id:crypto.randomUUID(),comment_id:commentId,user_id:uid,created_at:new Date().toISOString()});return json({liked:true},200,request);}

      if (url.pathname === "/api/feed/following" && request.method === "GET") {
        const skip=Math.max(0,Number(url.searchParams.get("skip")||0)),limit=Math.max(1,Math.min(30,Number(url.searchParams.get("limit")||10)));
        const follows=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1,following_id:1}}).toArray(),authorIds=[uid,...follows.map((x:any)=>x.followed_id||x.following_id).filter(Boolean)];
        const excluded = new Set(await excludedAuthors());
        const hidden = await db.collection("hidden_posts").distinct("post_id",{user_id:uid});
        const query:any={id:{$nin:hidden},repost_of:{$nin:hidden},author_id:{$in:authorIds.filter((id) => !excluded.has(id))},soft_deleted:{$ne:true},is_thread_child:{$ne:true}};if(user.hide_political===true)query.is_political={$ne:true};
        const posts=await db.collection("posts").find(query,{projection:{_id:0}}).sort({created_at:-1}).skip(skip).limit(limit).toArray(),ids=posts.map((p:any)=>p.id).filter(Boolean);
        const [liked,saved]=ids.length?await Promise.all([db.collection("likes").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray(),db.collection("saved_posts").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray()]):[[],[]],ls=new Set(liked.map((x:any)=>x.post_id)),ss=new Set(saved.map((x:any)=>x.post_id));
        return json(posts.map((p:any)=>({...p,is_liked:ls.has(p.id),is_saved:ss.has(p.id)})),200,request);
      }
      if (url.pathname === "/api/feed/foryou" && request.method === "GET") {
        const skip=Math.max(0,Number(url.searchParams.get("skip")||0)),limit=Math.max(1,Math.min(30,Number(url.searchParams.get("limit")||10)));
        const query:any={soft_deleted:{$ne:true},is_thread_child:{$ne:true}}; if(user.hide_political===true)query.is_political={$ne:true};
        const posts=await db.collection("posts").find(query,{projection:{_id:0}}).sort({created_at:-1}).skip(skip).limit(limit).toArray();
        const ids=posts.map((p:any)=>p.id).filter(Boolean);
        const [liked,saved]=ids.length?await Promise.all([db.collection("likes").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray(),db.collection("saved_posts").find({user_id:uid,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray()]):[[],[]];
        const ls=new Set(liked.map((x:any)=>x.post_id)),ss=new Set(saved.map((x:any)=>x.post_id));
        return json(posts.map((p:any)=>({...p,is_liked:ls.has(p.id),is_saved:ss.has(p.id)})),200,request);
      }
      const storyReply=url.pathname.match(/^\/api\/stories\/([^/]+)\/reply$/);
      if(storyReply&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const content=String(b?.content||"").trim(),storyId=decodeURIComponent(storyReply[1]);if(!content)return json({detail:"Message vide"},400,request);const story=await db.collection("stories").findOne({id:storyId,expires_at:{$gt:new Date().toISOString()}},{projection:{_id:0}});if(!story || !await canSeeAuthor(story.author_id))return json({detail:"Story introuvable ou expirée"},404,request);if(String(story.author_id)===uid)return json({detail:"Vous ne pouvez pas répondre à votre propre story"},400,request);const author=await db.collection("users").findOne({id:story.author_id},{projection:{_id:0,id:1,username:1,allow_story_replies:1,is_private:1,is_minor:1}});if(!author)return json({detail:"Auteur introuvable"},404,request);if(!await messagingAllowed(db,user,{id:author.id,is_minor:author.is_minor}))return json({detail:"Messagerie indisponible"},403,request);if(author.allow_story_replies===false)return json({detail:"Les réponses aux stories sont désactivées"},403,request);if(author.is_private&&!await db.collection("follows").findOne({follower_id:uid,followed_id:author.id,status:"following"}))return json({detail:"Story privée"},403,request);const now=new Date().toISOString(),message={id:crypto.randomUUID(),sender_id:uid,sender_username:user.username,sender_profile_pic:user.profile_pic||null,recipient_id:author.id,recipient_username:author.username||"",content:content.slice(0,10000),media_url:null,media_type:null,reply_to_id:null,story_id:storyId,expires_at:null,read:false,created_at:now};await db.collection("messages").insertOne(message);const notification={id:crypto.randomUUID(),user_id:author.id,type:"story_reply",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,story_id:storyId,read:false,created_at:now};await db.collection("notifications").insertOne(notification);await Promise.all([realtimeSend(env,String(author.id),{type:"new_message",data:message}),realtimeSend(env,String(author.id),{type:"notification",data:notification})]);return json({success:true,message},200,request);}
      if(url.pathname==="/api/posts/thread"&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const drafts=Array.isArray(b?.posts)?b.posts:[];if(drafts.length<2||drafts.length>20)return json({detail:"Un fil doit contenir entre 2 et 20 publications"},400,request);for(const draft of drafts){const text=String(draft?.content||"").trim();if(!text)return json({detail:"Chaque publication du fil doit contenir du texte"},400,request);if(text.replace(/[\r\n]/g,"").length>275)return json({detail:"Chaque publication est limitée à 275 caractères"},400,request);}const threadId=crypto.randomUUID(),now=new Date().toISOString(),rootId=crypto.randomUUID(),posts:any[]=[];for(let index=0;index<drafts.length;index++){const draft:any=drafts[index],content=String(draft.content||"").trim(),rawUrls=Array.isArray(draft.media_urls)?draft.media_urls:[],mediaUrls=[...new Set(rawUrls.filter((x:any)=>typeof x==="string"&&x.length>0).slice(0,4))],id=index===0?rootId:crypto.randomUUID(),replyPolicy=["everyone","following","mutual","mentioned","verified"].includes(String(draft?.reply_policy))?String(draft.reply_policy):"everyone";posts.push({id,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content,hashtags:hashtagKeys(content),media_type:mediaUrls.length?"image":(draft?.media_type||null),media_url:mediaUrls[0]||draft?.media_url||null,media_urls:mediaUrls,likes_count:0,comments_count:0,shares_count:0,poll:null,affiliate_link:null,affiliate_clicks:0,mentioned_user_ids:[],reply_policy:replyPolicy,thread_id:threadId,thread_root_id:rootId,thread_index:index,thread_count:drafts.length,is_thread_child:index>0,reply_to_post_id:index?posts[index-1].id:null,created_at:now});}await db.collection("posts").insertMany(posts);return json({success:true,thread_id:threadId,posts:posts.map((p:any)=>({...p,is_liked:false,poll_user_vote:null}))},201,request);}
      if (url.pathname === "/api/posts/scheduled" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const scheduledAt=new Date(String(b?.scheduled_at||"")),content=String(b?.content||"").trim(),characterCount=content.replace(/[\r\n]/g,"").length,rawUrls=Array.isArray(b?.media_urls)?b.media_urls:[],mediaUrls=[...new Set(rawUrls.filter((x:any)=>typeof x==="string"&&x.length>0).slice(0,4))],mediaUrl=mediaUrls[0]||b?.media_url||null;
        const attachment = await attachedEvent(b?.attached_event_id, Number.isFinite(+scheduledAt) ? scheduledAt.toISOString() : undefined);
        if (b?.attached_event_id && !attachment) return json({detail:"Sortie indisponible"},400,request);
        if(Number.isNaN(scheduledAt.getTime())||scheduledAt.getTime()<=Date.now()+30000)return json({detail:"Choisissez une date et une heure à venir."},400,request);if(scheduledAt.getTime()>Date.now()+365*86400000)return json({detail:"Une publication peut être programmée au maximum un an à l'avance."},400,request);if(!content&&!mediaUrl&&!attachment&&!b?.quoted_post_id&&!(Array.isArray(b?.poll_options)&&b.poll_options.filter((value:unknown)=>typeof value==="string"&&value.trim()).length>=2))return json({detail:"Post vide"},400,request);if(characterCount>275)return json({detail:"Une publication est limitée à 275 caractères (retours à la ligne exclus)."},400,request);if(rawUrls.length>4)return json({detail:"4 images maximum par publication"},400,request);if(mediaUrl!==null&&typeof mediaUrl!=="string")return json({detail:"Format de média non autorisé"},400,request);if(mediaUrls.some((x:string)=>!x.startsWith("data:image/")&&!/^https:\/\//i.test(x)))return json({detail:"Format d'image non autorisé"},400,request);
        const quoteId=typeof b?.quoted_post_id==="string"?b.quoted_post_id:"",quoteSource=quoteId?await db.collection("posts").findOne({id:quoteId,soft_deleted:{$ne:true}},{projection:{_id:0}}):null,quoteAuthor=quoteSource?await db.collection("users").findOne({id:quoteSource.author_id},{projection:{_id:0,is_private:1}}):null;if(quoteId&&!quoteSource)return json({detail:"Publication à citer introuvable"},404,request);if(quoteSource&&quoteAuthor?.is_private&&quoteSource.author_id!==uid&&!await db.collection("follows").findOne({follower_id:uid,followed_id:quoteSource.author_id,status:"following"}))return json({detail:"Vous ne pouvez pas citer une publication privée"},403,request);const quotedPost=quoteSource?{id:quoteSource.id,author_id:quoteSource.author_id,author_username:quoteSource.author_username,author_profile_pic:quoteSource.author_profile_pic||null,content:quoteSource.content||"",media_url:quoteSource.media_url||null,media_type:quoteSource.media_type||null}:null,location=typeof b?.location==="string"?b.location.trim().slice(0,160):null,replyPolicy=["everyone","following","mutual","mentioned","verified"].includes(String(b?.reply_policy))?String(b.reply_policy):"everyone",safeLink=typeof b?.affiliate_link==="string"&&/^https?:\/\//i.test(b.affiliate_link)?b.affiliate_link:null,mentioned=[...new Set([...content.matchAll(/@([A-Za-z0-9_.-]{1,40})/g)].map((m:any)=>m[1]))],mentionedUsers=mentioned.length?await db.collection("users").find({username:{$in:mentioned}},{projection:{_id:0,id:1,allow_mentions:1}}).toArray():[],mentionedIds=mentionedUsers.filter((x:any)=>x.id!==uid&&x.allow_mentions!==false).map((x:any)=>x.id),opts=Array.isArray(b?.poll_options)?b.poll_options.map((x:any)=>String(x||"").trim()).filter(Boolean).slice(0,6):[],poll=opts.length>=2?{options:opts.map((text:string)=>({id:crypto.randomUUID(),text,votes:0})),total_votes:0,voters:{}}:null,postId=crypto.randomUUID(),now=new Date().toISOString(),post:any={id:postId,attached_event_id:attachment?.id,attached_event:attachment,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content,hashtags:hashtagKeys(content),media_type:mediaUrls.length?"image":(b?.media_type||null),media_url:mediaUrl,media_urls:mediaUrls,likes_count:0,comments_count:0,shares_count:0,poll,affiliate_link:safeLink,affiliate_clicks:0,mentioned_user_ids:mentionedIds,reply_policy:replyPolicy,location,quoted_post:quotedPost,paid_partnership:b?.paid_partnership===true,ai_generated:b?.ai_generated===true,created_at:null};
        const scheduled={id:crypto.randomUUID(),author_id:uid,post,scheduled_at:scheduledAt.toISOString(),status:"pending",created_at:now};await db.collection("scheduled_posts").insertOne(scheduled);return json({success:true,id:scheduled.id,scheduled_at:scheduled.scheduled_at},201,request);
      }
      if (url.pathname === "/api/posts" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}
        const content=String(b?.content||"").trim(),characterCount=content.replace(/[\r\n]/g,"").length,rawUrls=Array.isArray(b?.media_urls)?b.media_urls:[],mediaUrls=[...new Set(rawUrls.filter((x:any)=>typeof x==="string"&&x.length>0).slice(0,4))],mediaUrl=mediaUrls[0]||b?.media_url||null;
        const attachment = await attachedEvent(b?.attached_event_id, undefined);
        if (b?.attached_event_id && !attachment) return json({detail:"Sortie indisponible"},400,request);
        if(!content&&!mediaUrl&&!attachment&&!b?.quoted_post_id&&!(Array.isArray(b?.poll_options)&&b.poll_options.filter((value:unknown)=>typeof value==="string"&&value.trim()).length>=2))return json({detail:"Post vide"},400,request);if(characterCount>275)return json({detail:"Une publication est limitée à 275 caractères (retours à la ligne exclus)."},400,request);if(rawUrls.length>4)return json({detail:"4 images maximum par publication"},400,request);if(mediaUrl!==null&&typeof mediaUrl!=="string")return json({detail:"Format de média non autorisé"},400,request);if(mediaUrls.some((x:string)=>!x.startsWith("data:image/")&&!/^https:\/\//i.test(x)))return json({detail:"Format d'image non autorisé"},400,request);
        const quoteId=typeof b?.quoted_post_id==="string"?b.quoted_post_id:"",quoteSource=quoteId?await db.collection("posts").findOne({id:quoteId,soft_deleted:{$ne:true}},{projection:{_id:0}}):null,quoteAuthor=quoteSource?await db.collection("users").findOne({id:quoteSource.author_id},{projection:{_id:0,is_private:1}}):null;if(quoteId&&!quoteSource)return json({detail:"Publication à citer introuvable"},404,request);if(quoteSource&&quoteAuthor?.is_private&&quoteSource.author_id!==uid&&!await db.collection("follows").findOne({follower_id:uid,followed_id:quoteSource.author_id,status:"following"}))return json({detail:"Vous ne pouvez pas citer une publication privée"},403,request);const quotedPost=quoteSource?{id:quoteSource.id,author_id:quoteSource.author_id,author_username:quoteSource.author_username,author_profile_pic:quoteSource.author_profile_pic||null,content:quoteSource.content||"",media_url:quoteSource.media_url||null,media_type:quoteSource.media_type||null}:null,location=typeof b?.location==="string"?b.location.trim().slice(0,160):null,replyPolicy=["everyone","following","mutual","mentioned","verified"].includes(String(b?.reply_policy))?String(b.reply_policy):"everyone",safeLink=typeof b?.affiliate_link==="string"&&/^https?:\/\//i.test(b.affiliate_link)?b.affiliate_link:null,mentioned=[...new Set([...content.matchAll(/@([A-Za-z0-9_.-]{1,40})/g)].map((m:any)=>m[1]))],mentionedUsers=mentioned.length?await db.collection("users").find({username:{$in:mentioned}},{projection:{_id:0,id:1,allow_mentions:1}}).toArray():[],mentionedIds=mentionedUsers.filter((x:any)=>x.id!==uid&&x.allow_mentions!==false).map((x:any)=>x.id),opts=Array.isArray(b?.poll_options)?b.poll_options.map((x:any)=>String(x||"").trim()).filter(Boolean).slice(0,6):[],poll=opts.length>=2?{options:opts.map((text:string)=>({id:crypto.randomUUID(),text,votes:0})),total_votes:0,voters:{}}:null,id=crypto.randomUUID(),now=new Date().toISOString(),post:any={id,attached_event_id:attachment?.id,attached_event:attachment,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content,hashtags:hashtagKeys(content),media_type:mediaUrls.length?"image":(b?.media_type||null),media_url:mediaUrl,media_urls:mediaUrls,likes_count:0,comments_count:0,shares_count:0,poll,affiliate_link:safeLink,affiliate_clicks:0,mentioned_user_ids:mentionedIds,reply_policy:replyPolicy,location,quoted_post:quotedPost,paid_partnership:b?.paid_partnership===true,ai_generated:b?.ai_generated===true,created_at:now};
        await db.collection("posts").insertOne(post);for(const target of mentionedIds){const mn={id:crypto.randomUUID(),user_id:target,type:"mention",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,post_id:id,read:false,created_at:now};await db.collection("notifications").insertOne(mn).then(()=>realtimeSend(env,String(target),{type:"notification",data:mn})).catch(()=>console.warn("Post mention delivery failed"));}return json({...post,is_liked:false,poll_user_vote:null},200,request);
      }
      const affiliateClick=url.pathname.match(/^\/api\/posts\/([^/]+)\/affiliate-click$/);if(affiliateClick&&request.method==="POST"){const r=await db.collection("posts").updateOne({id:decodeURIComponent(affiliateClick[1]),affiliate_link:{$ne:null}},{$inc:{affiliate_clicks:1}});return r.matchedCount?json({success:true},200,request):json({detail:"Lien affilié introuvable"},404,request);}
      if (url.pathname === "/api/notifications" && request.method === "GET") {const skip=Math.max(0,Number(url.searchParams.get("skip")||0)),limit=Math.max(1,Math.min(50,Number(url.searchParams.get("limit")||30)));return json(await db.collection("notifications").find({user_id:uid},{projection:{_id:0}}).sort({created_at:-1}).skip(skip).limit(limit).toArray(),200,request);}
      if (url.pathname === "/api/notifications/read-all" && request.method === "PUT") {await db.collection("notifications").updateMany({user_id:uid,read:false},{$set:{read:true}});return json({success:true},200,request);}
      if (url.pathname === "/api/notifications" && request.method === "DELETE") {await db.collection("notifications").deleteMany({user_id:uid});return json({success:true},200,request);}
      const notifRoute=url.pathname.match(/^\/api\/notifications\/([^/]+)$/);if(notifRoute&&request.method==="DELETE"){const r=await db.collection("notifications").deleteOne({id:decodeURIComponent(notifRoute[1]),user_id:uid});return r.deletedCount?json({success:true},200,request):json({detail:"Notification not found"},404,request);}
      const notifRead=url.pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);if(notifRead&&request.method==="PUT"){const r=await db.collection("notifications").updateOne({id:decodeURIComponent(notifRead[1]),user_id:uid},{$set:{read:true}});return r.matchedCount?json({message:"Notification marked as read"},200,request):json({detail:"Notification not found"},404,request);}
      const notifTypes=["like","comment","follow","follow_request","mention","repost","message"];
      if (url.pathname === "/api/notifications/settings" && request.method === "GET") {const p=await db.collection("notification_prefs").findOne({user_id:uid},{projection:{_id:0}});return json({types:notifTypes,disabled_types:p?.disabled_types||[],muted_accounts:p?.muted_accounts||[]},200,request);}
      if (url.pathname === "/api/notifications/settings" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const disabled=Array.isArray(b?.disabled_types)?b.disabled_types.filter((x:any)=>notifTypes.includes(String(x))):[];await db.collection("notification_prefs").updateOne({user_id:uid},{$set:{disabled_types:disabled}},{upsert:true});return json({success:true},200,request);}
      if (url.pathname === "/api/notifications/preferences" && request.method === "GET") {const p:any=user.notif_prefs||{},out:any={};for(const t of notifTypes)out[t]=p[t]!==false;return json(out,200,request);}
      if (url.pathname === "/api/notifications/preferences" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const src=b?.prefs||{},clean:any={};for(const t of notifTypes)if(t in src)clean[t]=Boolean(src[t]);await db.collection("users").updateOne({id:uid},{$set:{notif_prefs:clean}});return json({success:true,prefs:clean},200,request);}
      const muteNotif=url.pathname.match(/^\/api\/notifications\/mute\/([^/]+)$/);if(muteNotif&&request.method==="POST"){const target=decodeURIComponent(muteNotif[1]),p=await db.collection("notification_prefs").findOne({user_id:uid}),muted=new Set<string>(p?.muted_accounts||[]);let state;if(muted.has(target)){muted.delete(target);state=false;}else{muted.add(target);state=true;}await db.collection("notification_prefs").updateOne({user_id:uid},{$set:{muted_accounts:[...muted]}},{upsert:true});return json({success:true,muted:state},200,request);}
      if (url.pathname === "/api/push/vapid-public-key" && request.method === "GET") return json({public_key:"",enabled:false},200,request);
      if (url.pathname === "/api/push/subscribe" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const sub=b?.subscription||b,endpoint=String(sub?.endpoint||"");if(!endpoint)return json({detail:"Abonnement invalide"},400,request);await db.collection("push_subscriptions").updateOne({endpoint},{$set:{user_id:uid,subscription:sub,endpoint,updated_at:new Date().toISOString()}},{upsert:true});return json({success:true},200,request);}
      if (url.pathname === "/api/push/unsubscribe" && request.method === "POST") {let b:any={};try{b=await request.json();}catch{}const endpoint=String((b?.subscription||b)?.endpoint||"");if(endpoint)await db.collection("push_subscriptions").deleteOne({endpoint,user_id:uid});return json({success:true},200,request);}
      if (url.pathname === "/api/users/me/referrals" && request.method === "GET") {
        const count=Number(user.referral_count||0),perReward=3;
        return json({code:String(user.username||""),count,per_reward:perReward,to_next:perReward-(count%perReward),rewards_granted:Number(user.referral_rewards||0),premium_until:user.referral_premium_until||null},200,request);
      }
      const creatorStatsRoute=url.pathname.match(/^\/api\/users\/([^/]+)\/creator-stats$/);
      if (creatorStatsRoute && request.method === "GET") {
        const targetId=decodeURIComponent(creatorStatsRoute[1]);
        const clips=await db.collection("posts").find({author_id:targetId,$or:[{media_type:"video"},{is_clip:true}]},{projection:{_id:0,views:1,views_count:1,likes_count:1}}).limit(500).toArray();
        const views=clips.reduce((sum:number,p:any)=>sum+Number(p.views??p.views_count??0),0),likes=clips.reduce((sum:number,p:any)=>sum+Number(p.likes_count||0),0);
        return json({clips:clips.length,views,likes,avg_views:clips.length?Math.round(views/clips.length):0},200,request);
      }
      if (url.pathname === "/api/verify/email/send" && request.method === "POST") {
        if (user.email_verified) return json({ success: true, already_verified: true }, 200, request);
        const codes = db.collection("verification_codes");
        const key = { user_id: uid, kind: "email_verify" };
        const now = Date.now();
        await codes.createIndex({ user_id: 1, kind: 1 }, { unique: true });
        const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
        const codeHash = await otpHash(env.OTP_HMAC_KEY || env.SECRET_KEY!, uid, "email_verify", code);
        try {
          await codes.updateOne(
            { ...key, $or: [{ sent_at: { $exists: false } }, { sent_at: { $lte: new Date(now - 60000).toISOString() } }] },
            { $set: { code_hash: codeHash, expires_at: new Date(now + 600000).toISOString(), sent_at: new Date(now).toISOString(), attempts: 0 } },
            { upsert: true },
          );
        } catch (error) {
          if ((error as { code?: number }).code === 11000) return json({ detail: "Attends une minute avant de demander un autre code." }, 429, request);
          throw error;
        }
        try { await sendBrevoEmail(env, String(user.email), code); }
        catch (error) {
          await codes.deleteOne({ ...key, code_hash: codeHash });
          console.warn("Verification email unavailable", { type: error instanceof Error ? error.name : "Unknown" });
          return json({ detail: "Le code n’a pas pu être envoyé. Tu peux réessayer sans recréer ton compte." }, 503, request);
        }
        return json({ success: true }, 200, request);
      }
      if (url.pathname === "/api/verify/email/confirm" && request.method === "POST") {
        const body = await request.json().catch(() => null) as { code?: string } | null;
        const code = typeof body?.code === "string" ? body.code.trim() : "";
        if (!/^\d{6}$/.test(code)) return json({ detail: "Saisis les six chiffres du code." }, 400, request);
        if (user.email_verified) return json({ success: true, email_verified: true }, 200, request);
        const session = client.startSession();
        try {
          const verified = await session.withTransaction(async () => {
            const codes = db.collection("verification_codes");
            const active = { user_id: uid, kind: "email_verify", expires_at: { $gt: new Date().toISOString() }, attempts: { $lt: 5 } };
            const result = await codes.deleteOne({ ...active, code_hash: await otpHash(env.OTP_HMAC_KEY || env.SECRET_KEY!, uid, "email_verify", code) }, { session });
            if (!result.deletedCount) {
              await codes.updateOne(active, { $inc: { attempts: 1 } }, { session });
              return false;
            }
            await db.collection("users").updateOne({ id: uid }, { $set: { email_verified: true } }, { session });
            await creditReferral(db, uid, session);
            return true;
          });
          return verified ? json({ success: true, email_verified: true, ...(!user.currentSessionId && env.SECRET_KEY ? { token: await issueToken(env.SECRET_KEY, uid, db, request) } : {}) }, 200, request)
            : json({ detail: "Code invalide, expiré ou trop de tentatives. Tu peux demander un nouveau code." }, 400, request);
        } finally { await session.endSession(); }
      }
      if (url.pathname === "/api/users/me/preferences" && request.method === "GET") return json(user.preferences||{},200,request);
      if (url.pathname === "/api/users/me/preferences" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const current:any=user.preferences||{},next={...current,...b},set:any={preferences:next};for(const key of ["show_active_status","read_receipts"])if(key in b)set[key]=Boolean(b[key]);await db.collection("users").updateOne({id:uid},{$set:set});return json({...next,show_active_status:"show_active_status" in b?Boolean(b.show_active_status):user.show_active_status!==false,read_receipts:"read_receipts" in b?Boolean(b.read_receipts):user.read_receipts!==false},200,request);}
      if (url.pathname === "/api/users/me/smart-notif-prefs" && request.method === "GET") return json(user.smart_notif_prefs||user.preferences?.smart_notif_prefs||{},200,request);
      if (url.pathname === "/api/users/me/smart-notif-prefs" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}await db.collection("users").updateOne({id:uid},{$set:{smart_notif_prefs:b,"preferences.smart_notif_prefs":b}});return json(b,200,request);}
      const followListRoute=url.pathname.match(/^\/api\/users\/([^/]+)\/(followers|following)$/);
      if (followListRoute && request.method === "GET") {
        const requested = decodeURIComponent(followListRoute[1]);
        const targetId = requested === "me" ? uid : requested;
        if (!await canSeeAuthor(targetId)) return json({ detail: "Profil privé" }, 403, request);
        const kind = followListRoute[2] === "followers" ? "followers" : "following";
        const rows = await db.collection("follows").aggregate([
          ...activeFollowUsers(targetId, kind),
          { $sort: { "account.username": 1, _id: 1 } },
          { $limit: 500 },
          { $project: { _id: 0, id: "$_id", username: "$account.username", name: "$account.name",
            display_name: "$account.display_name", first_name: "$account.first_name", last_name: "$account.last_name",
            bio: "$account.bio", profile_pic: "$account.profile_pic" } },
        ]).toArray();
        const ids = rows.map((row) => row.id);
        const followed = new Set(ids.length ? await db.collection("follows").distinct("followed_id", {
          follower_id: uid, followed_id: { $in: ids }, status: "following",
        }) : []);
        return json(rows.map((row) => ({
          id: row.id,
          username: row.username,
          name: row.name || row.display_name || [row.first_name, row.last_name].filter(Boolean).join(" ") || row.username,
          bio: row.bio || "",
          profile_pic: typeof row.profile_pic === "string" ? row.profile_pic : null,
          is_self: row.id === uid,
          is_following: followed.has(row.id),
        })), 200, request);
      }
      if (url.pathname === "/api/users/me/ad-targeting" && user.is_minor) return request.method === "GET" ? json({ads_allowed:false,personalized_ads:false,third_party_data:false,geo_targeting:false},200,request) : json({detail:"Les réglages publicitaires sont indisponibles pour les mineurs."},403,request);
      if (url.pathname === "/api/users/me/ad-targeting" && request.method === "GET") return json({ads_allowed:user.is_minor === false,personalized_ads:Boolean(user.ad_targeting?.personalized_ads),third_party_data:Boolean(user.ad_targeting?.third_party_data),geo_targeting:Boolean(user.ad_targeting?.geo_targeting)},200,request);
      if (url.pathname === "/api/users/me/ad-targeting" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const current:any=user.ad_targeting||{},next={...current};let updated=false;for(const key of ["personalized_ads","third_party_data","geo_targeting"])if(key in b){next[key]=Boolean(b[key]);updated=true;}if(!updated)return json({detail:"No supported ad targeting field"},400,request);await db.collection("users").updateOne({id:uid},{$set:{ad_targeting:next}});return json(next,200,request);}
      if (url.pathname === "/api/users/me/settings" && request.method === "GET") {const profile=publicUser(user as Record<string,any>),privacy={is_private:Boolean(user.is_private),allow_story_replies:user.allow_story_replies!==false,allow_mentions:user.allow_mentions!==false,hide_political:Boolean(user.hide_political),privacy_strict:Boolean(user.privacy_strict)},adTargeting={personalized_ads:Boolean(user.ad_targeting?.personalized_ads),third_party_data:Boolean(user.ad_targeting?.third_party_data),geo_targeting:Boolean(user.ad_targeting?.geo_targeting)};return json({profile,privacy,ad_targeting:adTargeting,time_limit_enabled:Boolean(user.time_limit_enabled),is_premium:hasPremium(user)},200,request);}
      if (url.pathname === "/api/users/me/stats" && request.method === "GET") {const [posts,followers,following]=await Promise.all([db.collection("posts").countDocuments({author_id:uid}),countActiveFollows(db, uid, "followers"),countActiveFollows(db, uid, "following")]);return json({posts_count:posts,followers_count:followers,following_count:following},200,request);}
      if (url.pathname === "/api/users/me/privacy" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const allowed=["is_private","allow_story_replies","allow_mentions","hide_political","privacy_strict","muted_words"],set:any={};for(const k of allowed)if(k in b)set[k]=k==="muted_words"?(Array.isArray(b[k])?b[k].filter((x:any)=>typeof x==="string").map((x:string)=>x.slice(0,80)).slice(0,100):[]):Boolean(b[k]);if(user.is_minor && set.is_private===false)return json({detail:"Les comptes mineurs restent privés."},403,request);if(!Object.keys(set).length)return json({detail:"No supported privacy field"},400,request);await db.collection("users").updateOne({id:uid},{$set:set});return json({success:true,...set},200,request);}
      if (url.pathname === "/api/users/me/data-export" && request.method === "GET") {const [posts,comments,messages,follows,likes,saved,history,account,sessions,rsvps]=await Promise.all([db.collection("posts").find({author_id:uid},{projection:{_id:0}}).toArray(),db.collection("comments").find({author_id:uid},{projection:{_id:0}}).toArray(),db.collection("messages").find({$or:[{sender_id:uid},{recipient_id:uid}]},{projection:{_id:0}}).toArray(),db.collection("follows").find({$or:[{follower_id:uid},{followed_id:uid}]},{projection:{_id:0}}).toArray(),db.collection("likes").find({user_id:uid},{projection:{_id:0}}).toArray(),db.collection("saved_posts").find({user_id:uid},{projection:{_id:0}}).toArray(),db.collection("watch_history").find({user_id:uid},{projection:{_id:0}}).toArray(),db.collection("users").findOne({id:uid},{projection:{_id:0,id:1,email:1,username:1,first_name:1,last_name:1,display_name:1,bio:1,location:1,profile_pic:1,cover_pic:1,is_minor:1,is_private:1,email_verified:1,created_at:1,terms_accepted_at:1,allow_story_replies:1,allow_mentions:1,privacy_strict:1,muted_words:1,ad_targeting:1,widget_stack_config:1,notif_prefs:1}}),db.collection("sessions").find({user_id:uid,kind:"auth",is_active:true,expires_at:{$gt:new Date().toISOString()}},{projection:{_id:0,device_name:1,device_type:1,location:1,created_at:1,last_activity:1}}).sort({last_activity:-1}).toArray(),db.collection("event_rsvps").find({user_id:uid},{projection:{_id:0,event_id:1,status:1,created_at:1}}).toArray()]);const response = json(sanitizeExport({exported_at:new Date().toISOString(),account,posts,comments,messages,follows,likes,saved_posts:saved,watch_history:history,active_sessions:sessions,saved_outings:rsvps}),200,request);response.headers.set("Cache-Control","private, no-store");return response;}
      if (url.pathname === "/api/users/me/deletion-request" && request.method === "POST") {
        const body = await request.json().catch(() => null) as {confirm?:boolean} | null;
        if (body?.confirm !== true) return json({detail:"Confirmation requise"},400,request);
        const now = new Date().toISOString();
        await db.collection("deletion_requests").updateOne({user_id:uid},{$set:{user_id:uid,confirmed_at:now},$setOnInsert:{status:"requested",requested_at:now}},{upsert:true});
        await db.collection("users").updateOne({id:uid},{$set:{erasure_confirmed_at:now}});
        await db.collection("sessions").updateMany({user_id:uid},{$set:{is_active:false,revoked_at:now}});
        return json({success:true,status:"requested"},202,request);
      }
      if (url.pathname === "/api/users/me/show-sports" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const set:any={};if("show_sports" in b)set.show_sports=Boolean(b.show_sports);if("show_mma" in b)set.show_mma=Boolean(b.show_mma);await db.collection("users").updateOne({id:uid},{$set:set});return json({success:true,...set},200,request);}
      if (url.pathname === "/api/users/me/watch-history" && request.method === "GET") {const limit=Math.max(1,Math.min(100,Number(url.searchParams.get("limit")||40))),rows=await db.collection("watch_history").find({user_id:uid},{projection:{_id:0}}).sort({watched_at:-1,created_at:-1}).limit(limit).toArray(),refs=rows.map((row:any)=>String(row.post_id||row.clip_id||row.content_id||row.item_id||row.post?.id||row.content?.id||"")).filter(Boolean);if(!refs.length)return json([],200,request);const posts=await db.collection("posts").find({id:{$in:refs},soft_deleted:{$ne:true},is_draft:{$ne:true}},{projection:{_id:0}}).toArray(),byId=new Map(posts.map((post:any)=>[String(post.id),post]));return json(rows.map((row:any)=>{const id=String(row.post_id||row.clip_id||row.content_id||row.item_id||row.post?.id||row.content?.id||"");const post=byId.get(id);return post?{...post,watched_at:row.watched_at||row.created_at||null,history_id:row.id||null}:null;}).filter(Boolean),200,request);}
      if (url.pathname === "/api/users/me/watch-history" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const postId=String(b?.post_id||b?.clip_id||"").trim();if(!postId)return json({detail:"post_id requis"},400,request);const post=await db.collection("posts").findOne({id:postId,soft_deleted:{$ne:true},is_draft:{$ne:true}},{projection:{_id:0,id:1}});if(!post)return json({detail:"Publication introuvable"},404,request);const now=new Date().toISOString();await db.collection("watch_history").updateOne({user_id:uid,post_id:postId},{$set:{watched_at:now,content_type:b?.content_type==="clip"?"clip":"post"},$setOnInsert:{id:crypto.randomUUID(),user_id:uid,post_id:postId,created_at:now}},{upsert:true});return json({success:true,post_id:postId,watched_at:now},200,request);}
      if (url.pathname === "/api/users/me/watch-history" && request.method === "DELETE") {await db.collection("watch_history").deleteMany({user_id:uid});return json({success:true},200,request);}
      if (url.pathname === "/api/users/me/close-friends" && request.method === "GET") {const ids=(user.close_friends||[]).map(String);if(!ids.length)return json([],200,request);const rows=await db.collection("users").find({id:{$in:ids}},{projection:{_id:0,id:1,username:1,profile_pic:1,is_verified:1}}).toArray();return json(rows,200,request);}
      if (url.pathname === "/api/users/me/sport-alerts" && request.method === "GET") {const a:any=user.sport_alerts||{};return json({goals:a.goals!==false,match:Boolean(a.match),mma:a.mma!==false},200,request);}
      if (url.pathname === "/api/users/me/sport-alerts" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const allowed=["goals","match","mma"],set:any={};for(const k of allowed)if(k in b)set["sport_alerts."+k]=Boolean(b[k]);if(Object.keys(set).length)await db.collection("users").updateOne({id:uid},{$set:set});return json({success:true},200,request);}
      if (url.pathname === "/api/billing/create-checkout-session" && request.method === "POST") return json({detail:"Paiement Premium temporairement indisponible."},503,request);
      if (url.pathname === "/api/users/me/tips" && request.method === "GET") {const tips=await db.collection("tips").find({recipient_id:uid},{projection:{_id:0}}).sort({created_at:-1}).limit(100).toArray();return json({total_amount:tips.reduce((sum:number,t:any)=>sum+Number(t.amount||0),0),count:tips.length,tips},200,request);}
      if (url.pathname === "/api/billing/status" && request.method === "GET") return json({enabled:false,paid_gifts:false},200,request);
      if (url.pathname === "/api/link-preview" && request.method === "GET") {const raw=String(url.searchParams.get("url")||"");let target:URL;try{target=new URL(raw);}catch{return json({detail:"Invalid URL"},400,request);}if(!["http:","https:"].includes(target.protocol))return json({detail:"Unsupported URL"},400,request);try{const response=await fetch(target.toString(),{headers:{Accept:"text/html,application/xhtml+xml"}});const html=(await response.text()).slice(0,300000),meta=(key:string)=>{const m=html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${key}["']`,"i"));return (m?.[1]||m?.[2]||"").trim();},title=meta("og:title")||((html.match(/<title[^>]*>([^<]*)<\/title>/i)||[])[1]||"").trim(),description=meta("og:description")||meta("description"),image=meta("og:image");return json({url:target.toString(),site_name:meta("og:site_name")||target.hostname,title,description,image},200,request);}catch{return json({url:target.toString(),site_name:target.hostname},200,request);}}
      if (url.pathname === "/api/billing/connect/status" && request.method === "GET") return json({enabled:false,connected:false,charges_enabled:false},200,request);
      if (url.pathname === "/api/billing/paypal/status" && request.method === "GET") return json({enabled:false,connected:false,receivable:false},200,request);
      if (url.pathname === "/api/users/me/widget-stack") {
        const cfg = user.widget_stack_config || {};
        if (request.method === "GET") return json(cfg, 200, request);
        if (request.method === "PUT") {
          const body = await request.json().catch(() => null) as Record<string, unknown> | null;
          if (!body || typeof body !== "object" || Array.isArray(body)) return json({detail:"Invalid JSON"},400,request);
          const patch: Record<string, unknown> = {};
          for (const [key, values] of Object.entries(widgetLists)) {
            const list = body[key];
            if (Array.isArray(list)) patch[key] = [...new Set(list.filter((value) => typeof value === "string" && values.includes(value)))];
          }
          if (typeof body.smart_rotate === "boolean") patch.smart_rotate = body.smart_rotate;
          if (Object.keys(patch).length) await db.collection("users").updateOne({id:uid}, [{$set:{widget_stack_config:{$mergeObjects:["$widget_stack_config",{$literal:patch}]}}}]);
          return json({...cfg,...patch},200,request);
        }
      }
      if (url.pathname === "/api/instants/inbox" && request.method === "GET") {const now=new Date().toISOString(),seen=await db.collection("instant_views").find({user_id:uid},{projection:{_id:0,instant_id:1}}).toArray(),seenIds=new Set(seen.map((x:any)=>x.instant_id)),rows=await db.collection("instants").find({recipient_ids:uid,canceled:{$ne:true},expires_at:{$gt:now}},{projection:{_id:0}}).sort({created_at:-1}).limit(500).toArray();return json(rows.filter((x:any)=>!seenIds.has(x.id)).map((x:any)=>({id:x.id,author_id:x.author_id,author_username:x.author_username,author_avatar:x.author_avatar||null,created_at:x.created_at})),200,request);}
      if (url.pathname === "/api/instants/archive" && request.method === "GET") {const now=new Date().toISOString(),rows=await db.collection("instants").find({author_id:uid,archive_expires_at:{$gt:now}},{projection:{_id:0}}).sort({created_at:-1}).limit(500).toArray(),ids=rows.map((x:any)=>x.id),views=ids.length?await db.collection("instant_views").find({instant_id:{$in:ids}},{projection:{_id:0}}).toArray():[],by=new Map<string,any[]>();for(const v of views){const a=by.get(v.instant_id)||[];a.push(v);by.set(v.instant_id,a);}return json(rows.map((x:any)=>{const vs=by.get(x.id)||[];return{id:x.id,media_url:x.media_url,caption:x.caption||"",audience:x.audience,created_at:x.created_at,expires_at:x.expires_at,canceled:Boolean(x.canceled),recipients:(x.recipient_ids||[]).length,seen:vs.length,reactions:vs.filter((v:any)=>v.reaction).map((v:any)=>({user_id:v.user_id,emoji:v.reaction})),active:!x.canceled&&x.expires_at>now};}),200,request);}
      if (url.pathname === "/api/instants/close-friends" && request.method === "GET") {const ids=user.close_friends||[];if(!ids.length)return json([],200,request);return json(await db.collection("users").find({id:{$in:ids}},{projection:{_id:0,id:1,username:1,profile_pic:1}}).toArray(),200,request);}
      if (url.pathname === "/api/instants/close-friends" && request.method === "PUT") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const ids=[...new Set((Array.isArray(b?.ids)?b.ids:[]).map(String).filter((x:string)=>x&&x!==uid))].slice(0,500);await db.collection("users").updateOne({id:uid},{$set:{close_friends:ids}});return json({success:true,count:ids.length},200,request);}
      if (url.pathname === "/api/instants" && request.method === "POST") {let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const media=String(b?.media||"").trim();if(!/^https:\/\/res\.cloudinary\.com\//i.test(media))return json({detail:"URL média non autorisée."},400,request);const audience=["close_friends","mutuals","manual"].includes(b?.audience)?b.audience:"mutuals";let recipients:string[]=[];if(audience==="manual")recipients=(b.recipient_ids||[]).map(String).filter((x:string)=>x&&x!==uid);else if(audience==="close_friends")recipients=(user.close_friends||[]).filter((x:string)=>x!==uid);else{const mine=await db.collection("follows").find({follower_id:uid,status:"following"},{projection:{_id:0,followed_id:1}}).toArray(),incoming=await db.collection("follows").find({followed_id:uid,status:"following"},{projection:{_id:0,follower_id:1}}).toArray(),inc=new Set(incoming.map((x:any)=>x.follower_id));recipients=mine.map((x:any)=>x.followed_id).filter((x:string)=>inc.has(x));}recipients=[...new Set(recipients)];if(recipients.length){const valid=await db.collection("users").find({id:{$in:recipients}},{projection:{_id:0,id:1}}).toArray(),ok=new Set(valid.map((x:any)=>x.id));recipients=recipients.filter(x=>ok.has(x));}const now=new Date(),id=crypto.randomUUID(),doc:any={id,author_id:uid,author_username:user.username,author_avatar:user.profile_pic||null,media_url:media,caption:String(b?.caption||"").trim().slice(0,280),audience,recipient_ids:recipients,created_at:now.toISOString(),expires_at:new Date(now.getTime()+86400000).toISOString(),archive_expires_at:new Date(now.getTime()+365*86400000).toISOString(),canceled:false};await db.collection("instants").insertOne(doc);for(const rid of recipients){const n={id:crypto.randomUUID(),user_id:rid,type:"instant",from_user_id:uid,from_username:user.username,from_profile_pic:user.profile_pic||null,read:false,created_at:now.toISOString()};await db.collection("notifications").insertOne(n);await realtimeSend(env,rid,{type:"notification",data:n});}return json({success:true,instant:{id,caption:doc.caption,audience,created_at:doc.created_at,expires_at:doc.expires_at},recipients:recipients.length},200,request);}
      const instantView=url.pathname.match(/^\/api\/instants\/([^/]+)\/view$/);if(instantView&&request.method==="POST"){const id=decodeURIComponent(instantView[1]),d=await db.collection("instants").findOne({id},{projection:{_id:0}}),now=new Date().toISOString();if(!d)return json({detail:"Instantané introuvable."},404,request);if(!(d.recipient_ids||[]).includes(uid))return json({detail:"Non autorisé."},403,request);if(d.canceled||d.expires_at<=now)return json({detail:"Cet instantané a disparu."},410,request);if(await db.collection("instant_views").findOne({instant_id:id,user_id:uid}))return json({detail:"Déjà vu — un instantané n'est visible qu'une fois."},410,request);await db.collection("instant_views").insertOne({id:crypto.randomUUID(),instant_id:id,user_id:uid,viewed_at:now,reaction:null});return json({id:d.id,media_url:d.media_url,caption:d.caption||"",author_id:d.author_id,author_username:d.author_username,author_avatar:d.author_avatar||null,created_at:d.created_at},200,request);}
      const instantReact=url.pathname.match(/^\/api\/instants\/([^/]+)\/react$/);if(instantReact&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const id=decodeURIComponent(instantReact[1]),emoji=String(b?.emoji||"").trim().slice(0,8);if(!emoji)return json({detail:"Emoji requis."},400,request);const v=await db.collection("instant_views").findOne({instant_id:id,user_id:uid});if(!v)return json({detail:"Vous devez d'abord voir l'instantané."},403,request);await db.collection("instant_views").updateOne({instant_id:id,user_id:uid},{$set:{reaction:emoji,reacted_at:new Date().toISOString()}});const d=await db.collection("instants").findOne({id},{projection:{_id:0,author_id:1}});if(d){const n={id:crypto.randomUUID(),user_id:d.author_id,type:"instant_reaction",from_user_id:uid,from_username:user.username,read:false,created_at:new Date().toISOString()};await db.collection("notifications").insertOne(n);await realtimeSend(env,d.author_id,{type:"notification",data:n});}return json({success:true,emoji},200,request);}
      const instantReply=url.pathname.match(/^\/api\/instants\/([^/]+)\/reply$/);if(instantReply&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const content=String(b?.content||"").trim(),id=decodeURIComponent(instantReply[1]);if(!content)return json({detail:"Message vide."},400,request);const d=await db.collection("instants").findOne({id},{projection:{_id:0}});if(!d)return json({detail:"Instantané introuvable."},404,request);if(!(d.recipient_ids||[]).includes(uid))return json({detail:"Non autorisé."},403,request);const author=await db.collection("users").findOne({id:d.author_id},{projection:{_id:0,username:1}}),now=new Date().toISOString(),msg={id:crypto.randomUUID(),sender_id:uid,sender_username:user.username,sender_profile_pic:user.profile_pic||null,recipient_id:d.author_id,recipient_username:author?.username||"",content,media_url:null,media_type:null,reply_to_id:null,instant_id:id,expires_at:null,read:false,created_at:now};await db.collection("messages").insertOne(msg);await realtimeSend(env,d.author_id,{type:"new_message",data:msg});return json({success:true},200,request);}
      const instantDelete=url.pathname.match(/^\/api\/instants\/([^/]+)$/);if(instantDelete&&request.method==="DELETE"){const id=decodeURIComponent(instantDelete[1]),r=await db.collection("instants").updateOne({id,author_id:uid},{$set:{canceled:true}});return r.matchedCount?json({success:true},200,request):json({detail:"Instantané introuvable."},404,request);}
      async function publicOriginalAudio(id: string) {
        const source = await db.collection("posts").findOne({
          id, media_type:"video", audio_id:null, repost_of:null, soft_deleted:{$ne:true}, is_draft:{$ne:true},
          ...clipAudience(request,user,[],true),
        }, {projection:{_id:0,id:1,author_id:1,media_url:1,video_url:1,url:1,cover_url:1}});
        if (!source || !clipSource(source) || await isBlocked(source.author_id)) return null;
        const author = await db.collection("users").findOne({id:source.author_id,is_private:{$ne:true}},{projection:{_id:0,id:1,username:1,profile_pic:1}});
        return author ? {id,author,media_url:clipSource(source),cover_url:source.cover_url || author.profile_pic || null} : null;
      }
      if (audioRoute && (request.method === "GET" && !audioRoute[2] || request.method === "PUT" && audioRoute[2])) {
        const id = audioRoute[1];
        const audio = await publicOriginalAudio(id);
        if (!audio) return json({detail:"Audio indisponible"},404,request);
        const collection = db.collection<{_id:string;user_id:string;audio_id:string}>("saved_clip_audio");
        const savedKey = uid ? JSON.stringify([uid,id]) : "";
        if (request.method === "PUT") {
          const body = await request.json().catch(()=>null) as {saved?:boolean}|null;
          if (typeof body?.saved !== "boolean") return json({detail:"Choix invalide"},400,request);
          if (body.saved) await collection.updateOne({_id:savedKey},{$setOnInsert:{user_id:uid,audio_id:id}},{upsert:true});
          else await collection.deleteOne({_id:savedKey});
          return json({saved:body.saved},200,request);
        }
        if (url.searchParams.get("metadata") === "1") return json(audio,200,request);
        const excluded = await excludedAuthors();
        const authors = await db.collection("users").distinct("id",{is_private:{$ne:true},id:{$nin:excluded}});
        const skip = Math.min(10000,Math.max(0,parseInt(url.searchParams.get("skip") || "",10) || 0));
        const clips = await db.collection("posts").find({
          media_type:"video", repost_of:null, soft_deleted:{$ne:true}, is_draft:{$ne:true},author_id:{$in:authors},
          ...clipAudience(request,user,[],true),
          $and:[{$or:[{audio_id:id},{id}]},{$or:clipSourceFields.map(field=>({[field]:{$type:"string",$regex:clipMediaUrl}}))}],
        },{projection:{_id:0,id:1,media_url:1,video_url:1,url:1,cover_url:1,views:1}}).sort({created_at:-1,id:-1}).skip(skip).limit(25).toArray();
        return json({...audio,saved:Boolean(uid && await collection.findOne({_id:savedKey})),has_more:clips.length>24,
          clips:clips.slice(0,24).map(clip=>({id:clip.id,cover_url:clip.cover_url,media_url:clipSource(clip)?.startsWith("https:") ? clipSource(clip) : undefined,views:clip.views || 0}))},200,request);
      }
      if(["/api/clips/external","/api/clips"].includes(url.pathname)&&request.method==="POST"){let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400,request);}const attachment=await attachedEvent(b?.attached_event_id);if(b?.attached_event_id&&!attachment)return json({detail:"Cette sortie n’est plus disponible."},400,request);const audioId = typeof b?.audio_id === "string" ? b.audio_id : null;
        if (audioId && !await publicOriginalAudio(audioId)) return json({detail:"Audio indisponible"},400,request);
        const mediaUrl=ownedClipMedia(b?.media_url ?? b?.video_url,env.CLOUDINARY_CLOUD_NAME,uid,"video");
        if(!mediaUrl)return json({detail:"URL média non autorisée"},400,request);
        // Delivery headers are advisory after the account, folder and video path have been validated.
        const media = await fetch(mediaUrl, {
          method:"HEAD", redirect:"error", headers:{"User-Agent":"NexusSocial-MediaCheck/1.0"},
          signal:AbortSignal.timeout(2500),
        }).catch(()=>null);
        const contentType = media?.ok ? media.headers.get("content-type")?.split(";")[0].trim().toLowerCase() : undefined;
        if (contentType && contentType !== "application/octet-stream" && !contentType.startsWith("video/")) {
          return json({detail:"Le média Cloudinary doit être une vidéo."},400,request);
        }
        const photoClip = b?.photo_clip;
        if (photoClip != null && (!Array.isArray(photoClip.durations) || photoClip.durations.length < 1 || photoClip.durations.length > 12 ||
          !photoClip.durations.every((value:unknown)=>[5,10,15,30].includes(value as number)) || photoClip.durations.reduce((sum:number,value:number)=>sum+value,0)>120 ||
          !["fade","slide","zoom","none"].includes(photoClip.transition) || !["blur","solid"].includes(photoClip.background) ||
          typeof photoClip.has_audio !== "boolean" || !Number.isFinite(photoClip.audio_start) || photoClip.audio_start < 0 || photoClip.audio_start > 86400 ||
          !Number.isFinite(photoClip.audio_volume) || photoClip.audio_volume < 0 || photoClip.audio_volume > 1)) return json({detail:"Montage photo invalide."},400,request);
        const montage = photoClip ? {durations:photoClip.durations,transition:photoClip.transition,background:photoClip.background,has_audio:photoClip.has_audio,audio_start:photoClip.audio_start,audio_volume:photoClip.audio_volume} : undefined;
        const id=crypto.randomUUID(),now=new Date().toISOString(),post:any={id,author_id:uid,author_username:user.username,author_profile_pic:user.profile_pic||null,author_is_verified:Boolean(user.is_verified),content:String(b?.caption||"").trim(),...(montage ? {photo_clip:montage} : {}),...(audioId ? {audio_id:audioId} : {}),attached_event_id:attachment?.id,attached_event:attachment,media_type:"video",media_url:mediaUrl,likes_count:0,comments_count:0,shares_count:0,views:0,repost_of:null,eu_blocked:Boolean(b?.eu_blocked),visibility:["public","followers","private"].includes(b?.visibility)?b.visibility:"public",location:String(b?.location||"").slice(0,160),link:/^https?:\/\//i.test(String(b?.link||""))?String(b.link):null,cover_url:ownedClipMedia(b?.cover_url,env.CLOUDINARY_CLOUD_NAME,uid,"image"),allow_comments:b?.allow_comments!==false,allow_remix:Boolean(b?.allow_remix),mature:Boolean(b?.mature),ai_generated:Boolean(b?.ai_generated),is_draft:Boolean(b?.is_draft),duration:typeof b?.duration==="number"&&Number.isFinite(b.duration)&&b.duration>0?b.duration:null,created_at:now};await db.collection("posts").insertOne(post);return json({...post,is_liked:false,is_saved:false},200,request);}
      if (clipDetail) {
        const id = decodeURIComponent(url.pathname.split("/").pop()!);
        const post = await db.collection("posts").findOne({id,repost_of:null},{projection:{_id:0}});
        if (!await accessibleClip(post)) return json({detail:"Clip indisponible"},404,request);
        const [like, saved, following, pending] = uid ? await Promise.all([
          db.collection("likes").findOne({user_id:uid,post_id:id}),
          db.collection("saved_posts").findOne({user_id:uid,post_id:id}),
          db.collection("follows").findOne({follower_id:uid,followed_id:post!.author_id,status:"following"}),
          db.collection("follow_requests").findOne({requester_id:uid,target_id:post!.author_id}),
        ]) : [null,null,null,null];
        const response = json({...post,media_url:clipSource(post!),is_liked:Boolean(like),is_saved:Boolean(saved),is_following:Boolean(following),follow_requested:Boolean(pending)},200,request);
        response.headers.set("Cache-Control","private, no-store");
        return response;
      }
      if (request.method === "GET" && ["/api/clips","/api/clips/search","/api/clips/search/suggest"].includes(url.pathname)) {
        const feed = url.pathname === "/api/clips";
        const followingFeed = feed && url.searchParams.get("feed") === "following";
        const skip = Math.min(10000, Math.max(0,parseInt(url.searchParams.get("skip") || "",10) || 0));
        const limit = Math.min(40, Math.max(1,parseInt(url.searchParams.get("limit") || "",10) || 20));
        const [following, excluded, hidden] = await Promise.all([clipFollowing(),excludedAuthors(),db.collection("hidden_posts").distinct("post_id",{user_id:uid})]);
        const visible = await db.collection("users").distinct("id",{
          id:{$nin:excluded}, $or:feed ? [{is_private:{$ne:true}},{id:{$in:[uid,...following]}}] : [{is_private:{$ne:true}}]
        });
        const query = {media_type:"video", $and:[{$or:clipSourceFields.map(field=>({[field]:{$type:"string",$regex:clipMediaUrl}}))}],repost_of:null,soft_deleted:{$ne:true},is_draft:{$ne:true},
          author_id:{$in:followingFeed ? visible.filter(id=>following.includes(id)) : visible},id:{$nin:hidden},...clipAudience(request,user,following,!feed),...(followingFeed ? {visibility:{$in:["public","followers",null]}} : {}),...(user.hide_political ? {is_political:{$ne:true}} : {})};
        if (!feed) return json(await searchClips(db,query,url,url.pathname.endsWith("/suggest"),clipSource),200,request);
        const rows = await db.collection("posts").find(query,{projection:{_id:0}}).sort({created_at:-1,id:-1}).skip(skip).limit(limit).toArray();
        const ids = rows.map(row=>row.id);
        const [liked,saved,requests] = await Promise.all([
          db.collection("likes").distinct("post_id",{user_id:uid,post_id:{$in:ids}}),
          db.collection("saved_posts").distinct("post_id",{user_id:uid,post_id:{$in:ids}}),
          db.collection("follow_requests").distinct("target_id",{requester_id:uid,target_id:{$in:rows.map(row=>row.author_id)}})
        ]);
        return json(rows.map(post=>({...post,media_url:clipSource(post),is_liked:liked.includes(post.id),is_saved:saved.includes(post.id),is_following:following.includes(post.author_id),follow_requested:requests.includes(post.author_id)})),200,request);
      }
      const clipMetric = url.pathname.match(/^\/api\/clips\/([^/]+)\/(view|watch)$/);
      if (clipMetric && request.method === "POST") {
        const id = decodeURIComponent(clipMetric[1]);
        const post = await db.collection("posts").findOne({id,repost_of:null});
        if (!post || !await accessibleClip(post)) return json({detail:"Clip indisponible"},404,request);
        if (clipMetric[2] === "view") {
          const counted = await recordClipMetric(db,client,id,uid,"view",{}, {views:1});
          return json({success:true,counted},200,request);
        }
        const body = await request.json().catch(()=>null) as {event_id?:string;watched_ms?:number|null;duration_ms?:number|null}|null;
        if (!body || typeof body !== "object" || Array.isArray(body)) return json({detail:"Mesure de lecture invalide"},400,request);
        const watchedMs = body.watched_ms ?? 0, durationMs = body.duration_ms ?? 0;
        if (!Number.isFinite(watchedMs) || !Number.isFinite(durationMs) || watchedMs < 0 || watchedMs > 600000 || durationMs < 0 || durationMs > 86400000) {
          return json({detail:"Durée invalide"},400,request);
        }
        const watched = Math.floor(watchedMs), duration = Math.floor(durationMs);
        if (watched < 300 || typeof body.event_id !== "string" || !/^[a-f0-9-]{36}$/i.test(body.event_id)) {
          return json({success:true,counted:false},200,request);
        }
        const completion = duration > 0 ? Math.min(1,watched/duration) : 0;
        const counted = await recordClipMetric(db,client,id,uid,"watch",{watched_ms:watched,duration_ms:duration,completion,completed:completion>=0.9},{watch_ms_total:watched,watch_sessions:1,completion_total:completion},body.event_id);
        return json({success:true,counted},200,request);
      }
      if (url.pathname === "/api/badges" && request.method === "GET") {
        const [messages,notifications,instants]=await Promise.all([db.collection("messages").countDocuments({recipient_id:uid,read:false}),db.collection("notifications").countDocuments({user_id:uid,read:false}),db.collection("instants").countDocuments({recipient_ids:uid,canceled:{$ne:true},expires_at:{$gt:new Date().toISOString()}})]);
        return json({messages,notifications,instants},200,request);
      }
      if (url.pathname === "/api/live/active" && request.method === "GET") {
        const f=await db.collection("follows").find({follower_id:uid},{projection:{_id:0,followed_id:1}}).toArray(),allowed=[uid,...f.map((x:any)=>x.followed_id)],cutoff=new Date(Date.now()-12*3600000).toISOString();
        return json(await db.collection("live_sessions").find({active:true,host_id:{$in:allowed},started_at:{$gte:cutoff}},{projection:{_id:0}}).toArray(),200,request);
      }

      if (url.pathname === "/health/mongodb") {
        await client.db("admin").command({ ping: 1 });
        const collections = await db.listCollections({}, { nameOnly: true }).toArray();
        return json({ status: "ok", connected: true, database: dbName, collection_count: collections.length });
      }

      if (url.pathname.startsWith("/internal/")) return json({detail:"Not found"},404,request);      if (url.pathname === "/internal/auth/verify" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }

        const email = String(body?.email || "").trim().toLowerCase();
        const password = String(body?.password || "");
        if (!email || !password) return json({ detail: "Email and password are required" }, 400);

        const user = await db.collection("users").findOne({ email });
        const hash = typeof user?.password === "string" ? user.password : "";
        const valid = hash ? await bcrypt.compare(password, hash) : false;

        if (!user || !valid) return json({ authenticated: false }, 401);
        if (user.age_blocked) return json({ authenticated: false, age_blocked: true }, 403);
        // Never bypass an existing second factor during the migration.
        if (user.twofa_enabled) return json({ authenticated: false, twofa_required: true, email: user.email }, 428);

        return json({ authenticated: true, user: publicUser(user as Record<string, any>) });
      }

      if (url.pathname === "/internal/auth/otp/issue" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const email = String(body?.email || "").trim().toLowerCase();
        const kind = String(body?.kind || "");
        const codeHash = String(body?.code_hash || "");
        const expiresAt = String(body?.expires_at || "");
        if (!email || !["2fa", "reset", "email"].includes(kind) || !codeHash || !expiresAt) {
          return json({ detail: "Invalid OTP request" }, 400);
        }
        const user = await db.collection("users").findOne({ email }, { projection: { _id: 0, id: 1, email: 1, twofa_enabled: 1, age_blocked: 1 } });
        if (!user) return json({ found: false }, 404);
        if (kind === "2fa" && !user.twofa_enabled) return json({ detail: "2FA is not enabled" }, 409);
        if (user.age_blocked) return json({ detail: "Account blocked" }, 403);
        await db.collection("verification_codes").updateOne(
          { user_id: user.id, kind },
          { $set: { code_hash: codeHash, expires_at: expiresAt, attempts: 0 } },
          { upsert: true },
        );
        return json({ issued: true, user_id: user.id, email: user.email });
      }

      if (url.pathname === "/internal/auth/otp/verify" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const email = String(body?.email || "").trim().toLowerCase();
        const kind = String(body?.kind || "");
        const codeHash = String(body?.code_hash || "");
        if (!email || !["2fa", "reset", "email"].includes(kind) || !codeHash) return json({ detail: "Invalid OTP request" }, 400);
        const user = await db.collection("users").findOne({ email });
        if (!user) return json({ valid: false }, 400);
        const rec = await db.collection("verification_codes").findOne({ user_id: user.id, kind });
        const now = new Date().toISOString();
        if (!rec || String(rec.expires_at || "") < now || Number(rec.attempts || 0) >= 5) return json({ valid: false }, 400);
        if (String(rec.code_hash || "") !== codeHash) {
          await db.collection("verification_codes").updateOne({ user_id: user.id, kind }, { $inc: { attempts: 1 } });
          return json({ valid: false }, 400);
        }
        await db.collection("verification_codes").deleteOne({ user_id: user.id, kind });
        return json({ valid: true, user: publicUser(user as Record<string, any>) });
      }

      if (url.pathname === "/internal/feed/foryou" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim();
        const skip = Math.max(0, Number(body?.skip || 0));
        const limit = Math.max(1, Math.min(30, Number(body?.limit || 10)));
        if (!userId) return json({ detail: "User id is required" }, 400);
        const viewer = await db.collection("users").findOne({ id: userId });
        if (!viewer) return json({ detail: "User not found" }, 404);
        const query: any = {};
        if (viewer.hide_political === true) query.is_political = { $ne: true };
        const posts = await db.collection("posts").find(query, { projection: { _id: 0 } })
          .sort({ created_at: -1 }).skip(skip).limit(limit).toArray();
        const ids = posts.map((p: any) => p.id).filter(Boolean);
        const liked = ids.length ? await db.collection("likes").find({ user_id: userId, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray() : [];
        const saved = ids.length ? await db.collection("saved_posts").find({ user_id: userId, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray() : [];
        const likedSet = new Set(liked.map((x: any) => x.post_id));
        const savedSet = new Set(saved.map((x: any) => x.post_id));
        return json(posts.map((p: any) => ({ ...p, is_liked: likedSet.has(p.id), is_saved: savedSet.has(p.id) })));
      }

      if (url.pathname === "/internal/feed/following" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim();
        const skip = Math.max(0, Number(body?.skip || 0));
        const limit = Math.max(1, Math.min(30, Number(body?.limit || 10)));
        if (!userId) return json({ detail: "User id is required" }, 400);
        const follows = await db.collection("follows").find({ follower_id: userId, status: "following" }, { projection: { _id: 0, followed_id: 1, following_id: 1 } }).toArray();
        const authorIds = follows.map((x: any) => x.followed_id || x.following_id).filter(Boolean);
        authorIds.push(userId);
        const posts = await db.collection("posts").find({ author_id: { $in: authorIds }, soft_deleted:{$ne:true} }, { projection: { _id: 0 } })
          .sort({ created_at: -1 }).skip(skip).limit(limit).toArray();
        const ids = posts.map((p: any) => p.id).filter(Boolean);
        const liked = ids.length ? await db.collection("likes").find({ user_id: userId, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray() : [];
        const saved = ids.length ? await db.collection("saved_posts").find({ user_id: userId, post_id: { $in: ids } }, { projection: { _id: 0, post_id: 1 } }).toArray() : [];
        const likedSet = new Set(liked.map((x: any) => x.post_id));
        const savedSet = new Set(saved.map((x: any) => x.post_id));
        return json(posts.map((p: any) => ({ ...p, is_liked: likedSet.has(p.id), is_saved: savedSet.has(p.id) })));
      }

      if (url.pathname === "/internal/stories/feed" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim();
        if (!userId) return json({ detail: "User id is required" }, 400);
        const follows = await db.collection("follows").find({ follower_id: userId }, { projection: { _id: 0, followed_id: 1, following_id: 1 } }).toArray();
        const authorIds = follows.map((x: any) => x.followed_id || x.following_id).filter(Boolean);
        authorIds.push(userId);
        const now = new Date().toISOString();
        const stories = await db.collection("stories").find({ author_id: { $in: authorIds }, expires_at: { $gt: now } }, { projection: { _id: 0 } }).sort({ created_at: -1 }).limit(1000).toArray();
        const ids = stories.map((s: any) => s.id).filter(Boolean);
        const views = ids.length ? await db.collection("story_views").find({ user_id: userId, story_id: { $in: ids } }, { projection: { _id: 0, story_id: 1 } }).toArray() : [];
        const viewed = new Set(views.map((v: any) => v.story_id));
        const groups = new Map<string, any>();
        for (const s of stories) {
          const aud = s.audience || "everyone";
          if (s.author_id !== userId && aud === "custom" && !(s.recipient_ids || []).includes(userId)) continue;
          if (s.author_id !== userId && aud === "close_friends") {
            const author = await db.collection("users").findOne({ id: s.author_id }, { projection: { close_friends: 1 } });
            if (!(author?.close_friends || []).includes(userId)) continue;
          }
          const item = { ...s, has_viewed: viewed.has(s.id), is_mine: s.author_id === userId };
          if (!groups.has(s.author_id)) groups.set(s.author_id, { user_id: s.author_id, username: s.author_username, profile_pic: s.author_profile_pic ?? null, stories: [], last_story_time: s.created_at });
          groups.get(s.author_id).stories.push(item);
        }
        const out = Array.from(groups.values());
        for (const g of out) g.stories.sort((a: any,b: any) => String(a.created_at).localeCompare(String(b.created_at)));
        out.sort((a: any,b: any) => (a.user_id === userId ? -1 : b.user_id === userId ? 1 : String(b.last_story_time).localeCompare(String(a.last_story_time))));
        return json(out);
      }

      if (url.pathname === "/internal/badges" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim();
        if (!userId) return json({ detail: "User id is required" }, 400);
        const [messages, notifications] = await Promise.all([
          db.collection("messages").countDocuments({ recipient_id: userId, read: false }),
          db.collection("notifications").countDocuments({ user_id: userId, read: false }),
        ]);
        return json({ messages, notifications });
      }

      if (url.pathname === "/internal/users/profile" && request.method === "POST") {
        let b:any; try { b = await request.json(); } catch { return json({detail:"Invalid JSON"},400); }
        const userId=String(b?.user_id||"").trim(), viewerId=String(b?.viewer_id||"").trim();
        const user=await db.collection("users").findOne({id:userId},{projection:{_id:0,password:0}});
        if(!user)return json({detail:"User not found"},404);
        if(viewerId && viewerId!==userId) {
          await db.collection("profile_views").insertOne({profile_id:userId,viewer_id:viewerId,ts:new Date().toISOString()}).catch(()=>undefined);
        }
        return json(publicUser(user as Record<string,any>));
      }

      if (url.pathname === "/internal/users/stats" && request.method === "POST") {
        let b:any; try { b = await request.json(); } catch { return json({detail:"Invalid JSON"},400); }
        const userId=String(b?.user_id||"").trim();
        const user=await db.collection("users").findOne({id:userId},{projection:{_id:0,id:1}});
        if(!user)return json({detail:"User not found"},404);
        const [followers,following,posts]=await Promise.all([
          db.collection("follows").countDocuments({followed_id:userId}),
          db.collection("follows").countDocuments({follower_id:userId}),
          db.collection("posts").countDocuments({author_id:userId})
        ]);
        return json({followers,following,posts});
      }

      if (url.pathname === "/internal/users/posts" && request.method === "POST") {
        let b:any; try { b = await request.json(); } catch { return json({detail:"Invalid JSON"},400); }
        const userId=String(b?.user_id||"").trim(), viewerId=String(b?.viewer_id||"").trim();
        const user=await db.collection("users").findOne({id:userId},{projection:{_id:0,is_private:1}});
        if(!user)return json({detail:"User not found"},404);
        if(user.is_private && viewerId!==userId) {
          const follow=await db.collection("follows").findOne({follower_id:viewerId,followed_id:userId,status:"following"});
          if(!follow)return json({detail:"Private profile"},403);
        }
        const posts=await db.collection("posts").find({author_id:userId,soft_deleted:{$ne:true},is_thread_child:{$ne:true}},{projection:{_id:0}}).sort({created_at:-1}).limit(200).toArray();
        const ids=posts.map((p:any)=>p.id).filter(Boolean);
        const [liked,saved]=ids.length ? await Promise.all([
          db.collection("likes").find({user_id:viewerId,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray(),
          db.collection("saved_posts").find({user_id:viewerId,post_id:{$in:ids}},{projection:{_id:0,post_id:1}}).toArray()
        ]) : [[],[]];
        const ls=new Set(liked.map((x:any)=>x.post_id)), ss=new Set(saved.map((x:any)=>x.post_id));
        return json(posts.map((p:any)=>({...p,is_liked:ls.has(p.id),is_saved:ss.has(p.id)})));
      }


      if (url.pathname === "/internal/users/search" && request.method === "POST") {
        let body: any; try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim(), q = String(body?.q || "").trim();
        if (!q) return json([]);
        const users = await db.collection("users").find({ $or: [{ username: { $regex: q, $options: "i" } }, { bio: { $regex: q, $options: "i" } }] }, { projection: { _id: 0, password: 0 } }).limit(20).toArray();
        const ids = users.map((u: any) => u.id).filter(Boolean);
        const follows = ids.length ? await db.collection("follows").find({ follower_id: userId, followed_id: { $in: ids } }, { projection: { _id: 0, followed_id: 1 } }).toArray() : [];
        const following = new Set(follows.map((x: any) => x.followed_id));
        return json(users.map((u: any) => ({ id:u.id, username:u.username, bio:u.bio||"", profile_pic:u.profile_pic||null, followers_count:u.followers_count||0, following_count:u.following_count||0, is_following:following.has(u.id), created_at:u.created_at, is_verified:Boolean(u.is_verified), is_premium:hasPremium(u) })));
      }

      if (url.pathname === "/internal/users/profile-views" && request.method === "POST") {
        let body: any; try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }
        const userId = String(body?.user_id || "").trim();
        const user = await db.collection("users").findOne({ id: userId }, { projection: { _id:0, is_premium:1 } });
        if (!user) return json({ detail:"User not found" },404);
        const since = new Date(Date.now()-30*86400000).toISOString();
        const rows = await db.collection("profile_views").find({ profile_id:userId, ts:{ $gte:since } }, { projection:{ _id:0, viewer_id:1, ts:1 } }).sort({ts:-1}).limit(500).toArray();
        const ordered:string[]=[]; const seen=new Set<string>();
        for(const x of rows) if(x.viewer_id&&!seen.has(x.viewer_id)){seen.add(x.viewer_id);ordered.push(x.viewer_id);}
        let visitors:any[]=[]; const premium=hasPremium(user);
        if(premium&&ordered.length){const top=ordered.slice(0,12);const us=await db.collection("users").find({id:{$in:top}},{projection:{_id:0,id:1,username:1,profile_pic:1,is_verified:1,is_premium:1,referral_premium_until:1 }}).toArray();const m=new Map(us.map((u:any)=>[u.id,u]));visitors=top.map(id=>m.get(id)).filter(Boolean);}
        return json({count:ordered.length,is_premium:premium,visitors});
      }

      if (url.pathname === "/internal/trending/hashtags" && request.method === "POST") {
        let body:any; try{body=await request.json();}catch{return json({detail:"Invalid JSON"},400);}
        const limit=Math.max(1,Math.min(50,Number(body?.limit||10))), since=new Date(Date.now()-86400000).toISOString();
        const posts=await db.collection("posts").find({created_at:{$gte:since},media_type:{$ne:"video"}},{projection:{_id:0,content:1,likes_count:1}}).sort({created_at:-1}).limit(3000).toArray();
        const stats=new Map<string,any>();
        for(const p of posts){const seen=new Set<string>();for(const m of String(p.content||"").matchAll(/#(\w+)/gu)){const display=m[1],key=display.toLowerCase();if(seen.has(key))continue;seen.add(key);const e=stats.get(key)||{display,count:0,likes:0};e.count++;e.likes+=Number(p.likes_count||0);stats.set(key,e);}}
        const trending=Array.from(stats.entries()).map(([key,e]:any)=>({tag:"#"+e.display,normalized:key,post_count:e.count,posts_24h:e.count,likes:e.likes,score:Math.round((e.count*3+e.likes*.1)*100)/100})).sort((a:any,b:any)=>b.score-a.score).slice(0,limit);
        return json({success:true,trending});
      }

      if (url.pathname === "/internal/sessions/start" && request.method === "POST") {
        let body:any;try{body=await request.json();}catch{return json({detail:"Invalid JSON"},400);} const userId=String(body?.user_id||"").trim();
        const user=await db.collection("users").findOne({id:userId},{projection:{_id:0,privacy_strict:1}});if(!user)return json({detail:"User not found"},404);
        const now=new Date().toISOString();if(user.privacy_strict)return json({success:true,session_id:"",started_at:now,privacy_strict:true});
        const sessionId=crypto.randomUUID();await db.collection("users").updateOne({id:userId},{$set:{last_active:now,last_session_start:now}});await db.collection("sessions").insertOne({id:sessionId,user_id:userId,started_at:now,last_activity:now,is_active:true});
        return json({success:true,session_id:sessionId,started_at:now});
      }
      if (url.pathname === "/internal/sessions/ping" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}const now=new Date().toISOString();await db.collection("users").updateOne({id:b.user_id},{$set:{last_active:now}});await db.collection("sessions").updateOne({id:b.session_id,user_id:b.user_id,kind:{$ne:"auth"}},{$set:{last_activity:now}});return json({success:true,session_id:b.session_id});
      }
      if (url.pathname === "/internal/sessions/end" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}await db.collection("sessions").updateOne({id:b.session_id,user_id:b.user_id,kind:{$ne:"auth"}},{$set:{is_active:false,ended_at:new Date().toISOString(),duration:Math.max(0,Number(b.duration||0))}});return json({success:true,session_id:b.session_id});
      }
      if (url.pathname === "/internal/screen-time/add" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}const userId=String(b?.user_id||"").trim(),day=/^\d{4}-\d{2}-\d{2}$/.test(String(b?.day||""))?String(b.day):new Date().toISOString().slice(0,10),delta=Math.max(0,Math.min(3600,Math.floor(Number(b?.delta_seconds||0))));
        if(delta)await db.collection("screen_time").updateOne({user_id:userId,day},{$inc:{seconds:delta},$setOnInsert:{user_id:userId,day}},{upsert:true});const row=await db.collection("screen_time").findOne({user_id:userId,day},{projection:{_id:0,seconds:1}});return json({day,seconds:Number(row?.seconds||0)});
      }

      if (url.pathname === "/internal/analytics/stats" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}const uid=String(b?.user_id||""),today=new Date().toISOString().slice(0,10);
        const posts=await db.collection("posts").find({author_id:uid},{projection:{_id:0,likes_count:1,comments_count:1,views:1,created_at:1}}).toArray();
        const followers=await db.collection("follows").countDocuments({followed_id:uid}),following=await db.collection("follows").countDocuments({follower_id:uid}),newFollowers=await db.collection("follows").countDocuments({followed_id:uid,created_at:{$gte:today}});
        const likes=posts.reduce((s:number,p:any)=>s+Number(p.likes_count||0),0),comments=posts.reduce((s:number,p:any)=>s+Number(p.comments_count||0),0),views=posts.reduce((s:number,p:any)=>s+Number(p.views||0),0);
        return json({total_posts:posts.length,posts_today:posts.filter((p:any)=>String(p.created_at||"")>=today).length,total_likes:likes,total_comments:comments,total_views:views,followers_count:followers,following_count:following,new_followers_today:newFollowers,engagement_rate:posts.length?Math.round(((likes+comments)/posts.length)*10)/10:0});
      }
      if (url.pathname === "/internal/analytics/trends" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}const uid=String(b?.user_id||""),days=Math.max(1,Math.min(365,Number(b?.days||30))),since=new Date(Date.now()-days*86400000).toISOString(),start=since.slice(0,10);
        const posts=await db.collection("posts").find({author_id:uid,created_at:{$gte:since}},{projection:{_id:0,id:1,created_at:1}}).toArray(),ids=posts.map((p:any)=>p.id);
        const likes=ids.length?await db.collection("likes").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():[],comments=ids.length?await db.collection("comments").find({post_id:{$in:ids},created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray():[],followers=await db.collection("follows").find({followed_id:uid,created_at:{$gte:since}},{projection:{_id:0,created_at:1}}).toArray();
        const count=(arr:any[])=>{const m:any={};for(const x of arr){const d=String(x.created_at||"").slice(0,10);m[d]=(m[d]||0)+1;}return m},pc=count(posts),lc=count(likes),cc=count(comments),fc=count(followers),out:any[]=[];
        for(let i=days-1;i>=0;i--){const d=new Date(Date.now()-i*86400000).toISOString().slice(0,10);out.push({date:d.slice(5),posts:pc[d]||0,likes:lc[d]||0,comments:cc[d]||0,followers:fc[d]||0});}return json(out);
      }
      if (url.pathname === "/internal/live/active" && request.method === "POST") {
        let b:any;try{b=await request.json();}catch{return json({detail:"Invalid JSON"},400);}const uid=String(b?.user_id||""),f=await db.collection("follows").find({follower_id:uid},{projection:{_id:0,followed_id:1}}).toArray(),allowed=[uid,...f.map((x:any)=>x.followed_id)],cutoff=new Date(Date.now()-12*3600000).toISOString();
        const rows=await db.collection("live_sessions").find({active:true,host_id:{$in:allowed},started_at:{$gte:cutoff}},{projection:{_id:0,host_id:1,host_username:1,host_profile_pic:1,room_id:1,started_at:1}}).toArray();return json(rows);
      }
      if (url.pathname === "/internal/auth/user-by-id" && request.method === "POST") {
        let body: any;
        try { body = await request.json(); } catch { return json({ detail: "Invalid JSON" }, 400); }

        const id = String(body?.id || "").trim();
        if (!id) return json({ detail: "User id is required" }, 400);

        const user = await db.collection("users").findOne(
          { id },
          { projection: { _id: 0, password: 0 } },
        );
        if (!user) return json({ found: false }, 404);
        return json({ found: true, user: publicUser(user as Record<string, any>) });
      }

      return json({ error: "Not found" }, 404, request);
      };
      const response = await dispatch();
      const avatarRoute = /^\/api\/(posts|feed|users|messages|events|venues|search|clips|stories)(\/|$)/.test(url.pathname);
      if (request.method !== "GET" || !avatarRoute || !response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
      const data = await response.clone().json();
      const contentRoute = /^\/api\/(?:posts|feed|clips|search|users|stories)(?:\/|$)/.test(url.pathname);
      if (contentRoute) {
        const authorIds = new Set<string>();
        function scan(value: any) {
          if (!value || typeof value !== "object") return;
          for (const key of ["author_id", "original_author_id"]) if (typeof value[key] === "string") authorIds.add(value[key]);
          Object.values(value).forEach(scan);
        }
        scan(data);
        if (authorIds.size) {
        const accounts = await db.collection("users").find({ id: { $in: [...authorIds] } }, { projection: { id: 1, is_private: 1 } }).toArray();
        const accepted = new Set(viewerId && url.searchParams.get("public") !== "1" ? await db.collection("follows").distinct("followed_id", { follower_id: viewerId, followed_id: { $in: [...authorIds] }, status: "following" }) : []);
        const blocked = new Set(viewerId ? (await db.collection("blocked_users").find({ $or: [{ user_id: viewerId }, { target_id: viewerId }] }).toArray()).map((edge) => edge.user_id === viewerId ? edge.target_id : edge.user_id) : []);
        const visible = new Set(accounts.filter((account) => !blocked.has(account.id) && (!account.is_private || accepted.has(account.id) || account.id === viewerId && url.searchParams.get("public") !== "1")).map((account) => account.id));
        function filter(value: any): any {
          if (Array.isArray(value)) return value.map(filter).filter((item) => item !== undefined);
          if (!value || typeof value !== "object") return value;
          if (["author_id", "original_author_id"].some((key) => typeof value[key] === "string" && !visible.has(value[key]))) return undefined;
          if (value.media_type === "video" && (value.is_draft || value.soft_deleted || value.mature === true && viewerIsMinor || value.eu_blocked === true && "eu_blocked" in clipAudience(request,null,[]))) return undefined;
          if (value.author_id && value.author_id !== viewerId && (value.visibility === "private" || value.visibility === "followers" && !accepted.has(value.author_id))) return undefined;
          for (const key of Object.keys(value)) {
            const item = filter(value[key]);
            if (item === undefined) delete value[key];
            else value[key] = item;
          }
          return value;
        }
        if (filter(data) === undefined) return json({ detail: "Publication indisponible" }, 404, request);
        }
      }

      const fields = [
        ["author_id", "author_profile_pic"], ["original_author_id", "original_author_profile_pic"],
        ["sender_id", "sender_profile_pic"], ["recipient_id", "recipient_profile_pic"],
        ["from_user_id", "from_profile_pic"],
      ];
      const updates: Array<{ row: Record<string, unknown>; field: string; id: string }> = [];
      function collect(value: unknown) {
        if (Array.isArray(value)) { value.forEach(collect); return; }
        if (!value || typeof value !== "object") return;
        const row = value as Record<string, unknown>;
        for (const [key, field] of fields) {
          if (typeof row[key] === "string" && row[key]) updates.push({ row, field, id: row[key] as string });
        }
        Object.values(row).forEach(collect);
      }
      collect(data);
      if (!updates.length) return contentRoute ? new Response(JSON.stringify(data), { status: response.status, headers: response.headers }) : response;
      const ids = [...new Set(updates.map(({ id }) => id))];
      const users = await db.collection("users").find({ id: { $in: ids } }, { projection: { id: 1, profile_pic: 1 } }).toArray();
      const pictures = new Map(users.map((row) => [row.id, row.profile_pic || null]));
      for (const { row, field, id } of updates) if (pictures.has(id)) row[field] = pictures.get(id);
      return new Response(JSON.stringify(data), { status: response.status, headers: response.headers });
    } catch (error) {
      return json({
        status: "error",
        connected: false,
        database: dbName,
        error_type: error instanceof Error ? error.name : "UnknownError",
        detail: error instanceof Error ? error.message.slice(0, 500) : "Unexpected database error",
      }, 503, request);
    } finally {
      await client.close().catch(() => undefined);
    }
}

async function scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const mongoUrl = env.MONGODB_URI || env.MONGO_URL;
    if (!mongoUrl) return;
    const client = new MongoClient(mongoUrl);
    try {
      await client.connect();
      const db = client.db(env.DB_NAME || "nexus_db");
      await db.collection("users").updateMany({is_minor:true,is_private:{$ne:true}},{$set:{is_private:true}});
      const erasures = await db.collection("deletion_requests").find({confirmed_at:{$exists:true},status:{$in:["requested","retry","processing"]},$or:[{lease_until:{$exists:false}},{lease_until:{$lte:new Date().toISOString()}}]}).limit(2).toArray();
      for (const job of erasures) await eraseAccount(db,env,job.user_id);
      if (_controller.cron === "0 */6 * * *") {
        console.info("OpenAgenda sync", await syncEvents(db, env.EVENT_CITIES));
        return;
      }
      const now = new Date().toISOString();
      const due = await db.collection("scheduled_posts").find({ status: "pending", scheduled_at: { $lte: now } }, { projection: { _id: 0 } }).sort({ scheduled_at: 1 }).limit(25).toArray();
      for (const item of due) {
        const claim = await db.collection("scheduled_posts").updateOne({ id: item.id, status: "pending" }, { $set: { status: "publishing", publishing_at: now } });
        if (!claim.modifiedCount) continue;
        try {
          const post = { ...item.post, created_at: now };
          if (!await db.collection("posts").findOne({ id: post.id })) await db.collection("posts").insertOne(post);
          for (const target of (post.mentioned_user_ids || [])) {
            const notification = { id: crypto.randomUUID(), user_id: target, type: "mention", from_user_id: post.author_id, from_username: post.author_username, from_profile_pic: post.author_profile_pic || null, post_id: post.id, read: false, created_at: now };
            await db.collection("notifications").insertOne(notification);
            await realtimeSend(env, String(target), { type: "notification", data: notification });
          }
          await db.collection("scheduled_posts").updateOne({ id: item.id }, { $set: { status: "published", published_at: now, post_id: post.id } });
        } catch {
          await db.collection("scheduled_posts").updateOne({ id: item.id, status: "publishing" }, { $set: { status: "pending" }, $unset: { publishing_at: "" } });
        }
      }
    } finally {
      await client.close().catch(() => undefined);
    }
}
