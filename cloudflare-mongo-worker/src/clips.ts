import type { Db, MongoClient } from "mongodb";
import { extractHashtags, normalizeHashtag } from "./hashtags";

const europeanCountries = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO".split(" "));

export function clipAudience(request: Request, viewer: {id?:string;is_minor?:boolean} | null, following: string[], publicOnly = false) {
  const country = (request as Request & {cf?:{country?:string}}).cf?.country;
  const audience: object[] = [{visibility:{$in:["public",null]}}];
  if (!publicOnly && viewer?.id) {
    audience.push({author_id:viewer.id}, {visibility:"followers",author_id:{$in:following}});
  }
  return {
    $or:audience,
    ...(!viewer || viewer.is_minor !== false ? {mature:{$ne:true}} : {}),
    ...(!country || europeanCountries.has(country) ? {eu_blocked:{$ne:true}} : {}),
  };
}

export function ownedClipMedia(value: unknown, cloud: string | undefined, userId: string, type: "video" | "image") {
  if (typeof value !== "string" || !cloud) return null;
  try {
    const url = new URL(value);
    if (url.origin !== "https://res.cloudinary.com" || url.username || url.password || url.search || url.hash) return null;
    const parts = decodeURIComponent(url.pathname).split("/");
    const [, name, resource, delivery, version, root, owner, filename] = parts;
    if (parts.length !== 8 || name !== cloud || resource !== type || delivery !== "upload" || !/^v\d+$/.test(version) || root !== "nexus-social" || owner !== userId) return null;
    return (type === "video" ? /^[\w-]+\.(?:mp4|mov|webm|m4v|avi|mkv|mpeg|mpg|ogv|3gp)$/i : /^[\w-]+\.(?:png|jpe?g|webp|avif)$/i).test(filename) ? url.href : null;
  } catch { return null; }
}

export async function recordClipMetric(db: Db, client: MongoClient, clipId: string, uid: string, kind: "view" | "watch", payload: Record<string, unknown>, increments: Record<string, number>, eventId = "") {
  const session = client.startSession();
  try {
    return await session.withTransaction(async () => {
      const key = kind === "view" ? {clip_id:clipId,user_id:uid} : {clip_id:clipId,user_id:uid,id:eventId};
      const collection = db.collection<{_id:string}>(kind === "view" ? "clip_views" : "clip_watch_events");
      if (await collection.findOne(key,{session,projection:{_id:1}})) return false;
      const result = await collection.updateOne({_id:JSON.stringify([clipId,uid,eventId])},{$setOnInsert:{...key,...payload,created_at:new Date().toISOString()}},{upsert:true,session});
      if (!result.upsertedCount) return false;
      await db.collection("posts").updateOne({id:clipId},{$inc:increments},{session});
      return true;
    });
  } catch (error) {
    if ((error as {code?:number}).code === 11000) return false;
    throw error;
  } finally { await session.endSession(); }
}

export async function searchClips(db: Db, filter: object, url: URL, suggest: boolean, source: (post:Record<string,unknown>)=>string | undefined) {
  const query = (url.searchParams.get("q") || "").trim().slice(0,100);
  const key = normalizeHashtag(query.replace(/^[@#]/,""));
  const videos = [], hashtags = new Map<string,{tag:string;post_count:number}>(), creators = new Set<string>();
  const skip = Math.min(10000, Math.max(0, parseInt(url.searchParams.get("skip") || "",10) || 0));
  const limit = suggest ? 8 : Math.min(40, Math.max(1, parseInt(url.searchParams.get("limit") || "",10) || 20));
  const type = url.searchParams.get("type");
  if (key) {
    const creatorRows = await db.collection("users").find({is_private:{$ne:true},id:{$in:await db.collection("posts").distinct("author_id",filter)}},{projection:{_id:0,id:1,username:1,profile_pic:1,followers_count:1,bio:1}}).toArray();
    const users = creatorRows.filter(user => normalizeHashtag(String(user.username || "")).includes(key));
    users.forEach(user => creators.add(user.id));
    if (type !== "users" || suggest) {
      let matched = 0;
      for await (const post of db.collection("posts").find(filter,{projection:{_id:0,id:1,author_id:1,author_username:1,cover_url:1,video_url:1,media_url:1,url:1,content:1,caption:1,likes_count:1}}).sort({created_at:-1,id:-1})) {
        const content = String(post.content || post.caption || "");
        const tags = extractHashtags(content);
        const exact = tags.some(tag => normalizeHashtag(tag) === key);
        if (query.startsWith("#") ? exact : query.startsWith("@") ? creators.has(post.author_id) : normalizeHashtag(content).includes(key) || creators.has(post.author_id)) {
          if (matched++ >= skip && videos.length < limit) videos.push({...post,media_url:source(post)});
        }
        for (const tag of new Set(tags)) {
          const normalized = normalizeHashtag(tag);
          if (!normalized.includes(key)) continue;
          const entry = hashtags.get(normalized) || {tag:"#"+tag,post_count:0};
          entry.post_count++;
          hashtags.set(normalized,entry);
        }
      }
    }
    const tags = [...hashtags.values()].sort((a,b)=>b.post_count-a.post_count).slice(0,limit);
    if (suggest) return {suggestions:[...users.map(user=>({type:"user",value:"@"+user.username})),...tags.map(tag=>({type:"hashtag",value:tag.tag}))].slice(0,limit)};
    return {videos,users:users.slice(skip,skip+limit),hashtags:tags,posts:[],lives:[]};
  }
  return suggest ? {suggestions:[]} : {videos:[],users:[],hashtags:[],posts:[],lives:[]};
}
