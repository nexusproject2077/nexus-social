import type { Db } from "mongodb";
import type { Env } from "./index";

export async function eraseAccount(db: Db, env: Env, uid: string) {
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(uid)) throw new Error("Invalid account identifier");
  const jobs = db.collection("deletion_requests");
  const users = db.collection("users");
  const now = new Date().toISOString();
  const lease = await jobs.updateOne({user_id:uid,confirmed_at:{$exists:true},status:{$in:["requested","retry","processing"]},$or:[{lease_until:{$exists:false}},{lease_until:{$lte:now}}]},{$set:{status:"processing",lease_until:new Date(Date.now()+300000).toISOString()}});
  if (!lease.modifiedCount) return false;
  try {
    await users.updateOne({id:uid},{$set:{erasure_confirmed_at:now}});
    await db.collection("sessions").updateMany({user_id:uid},{$set:{is_active:false,revoked_at:now}});
    await env.REALTIME?.get(env.REALTIME.idFromName(uid)).fetch("https://realtime.internal/revoke",{method:"POST",body:JSON.stringify({except:"deleted-account"})}).catch(()=>undefined);
    if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) throw new Error("Cloudinary configuration missing");
    const cloud = "https://api.cloudinary.com/v1_1/" + encodeURIComponent(env.CLOUDINARY_CLOUD_NAME);
    const headers = {Authorization:"Basic " + btoa(env.CLOUDINARY_API_KEY + ":" + env.CLOUDINARY_API_SECRET)};
    const folder = "nexus-social/" + uid;
    // Dynamic folders can contain assets whose public IDs have no folder prefix.
    const options = {headers, signal:AbortSignal.timeout(10000)};
    const folderParams = new URLSearchParams({asset_folder:folder,max_results:"100"});
    const folderUrl = cloud + "/resources/by_asset_folder?" + folderParams;
    let listing = await fetch(folderUrl,options);
    while (listing.ok) {
      const page = await listing.json() as {resources:{asset_id:string;asset_folder:string}[]};
      const ids = page.resources.filter(asset => asset.asset_folder === folder).map(asset => asset.asset_id);
      if (!ids.length) break;
      const params = new URLSearchParams({invalidate:"true"});
      ids.forEach(id => params.append("asset_ids[]",id));
      const response = await fetch(cloud + "/resources?" + params,{method:"DELETE",headers,signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw new Error("Cloudinary asset deletion HTTP " + response.status);
      const result = await response.json() as {deleted?:Record<string,string>};
      if (!Object.values(result.deleted || {}).some(status => status === "deleted")) throw new Error("Cloudinary folder deletion made no progress");
      listing = await fetch(folderUrl,{headers,signal:AbortSignal.timeout(10000)});
    }
    if (!listing.ok && listing.status !== 400 && listing.status !== 404) throw new Error("Cloudinary folder lookup HTTP " + listing.status);
    for (const kind of ["image","video","raw"]) {
      let cursor: string | undefined;
      do {
        const params = new URLSearchParams({prefix:"nexus-social/"+uid+"/",invalidate:"true"});
        if (cursor) params.set("next_cursor",cursor);
        const response = await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)+"/resources/"+kind+"/upload?"+params,{
          method:"DELETE", headers:{Authorization:"Basic "+btoa(env.CLOUDINARY_API_KEY+":"+env.CLOUDINARY_API_SECRET)},signal:AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error("Cloudinary deletion HTTP "+response.status);
        const result = await response.json() as {next_cursor?:string;partial?:boolean};
        cursor = result.next_cursor;
        if (result.partial && !cursor) throw new Error("Cloudinary partial deletion");
      } while(cursor);
    }
    const postIds = await db.collection("posts").distinct("id",{author_id:uid});
    const eventIds = await db.collection("events").distinct("id",{creator_id:uid});
    const storyIds = await db.collection("stories").distinct("id",{author_id:uid});
    const commentIds = await db.collection("comments").distinct("id",{$or:[{author_id:uid},{post_id:{$in:postIds}}]});
    const fields: Record<string,string[]> = {
      sessions:["user_id"], posts:["author_id"], comments:["author_id"], messages:["sender_id","recipient_id"], conversations:["user_id","participant_ids","participants","sender_id","recipient_id"], follows:["follower_id","followed_id","following_id"], follow_requests:["requester_id","target_id"], notifications:["user_id","from_user_id"], event_rsvps:["user_id"], events:["creator_id"], widget_stacks:["user_id"], screen_time:["user_id"], profile_views:["viewer_id","profile_id"], hidden_posts:["user_id"], muted_users:["user_id","target_id"], blocked_users:["user_id","target_id"], verification_codes:["user_id"], push_subscriptions:["user_id"], likes:["user_id"], saved_posts:["user_id"], saved_clip_audio:["user_id"], watch_history:["user_id"], clip_views:["user_id"], clip_watch_events:["user_id"], post_views:["user_id"], comment_likes:["user_id"], comment_replies:["author_id"], conversation_clears:["user_id","peer_id"], conversation_prefs:["user_id","peer_id"], conversation_settings:["user_id","peer_id"], group_messages:["sender_id","author_id"], scheduled_posts:["author_id"], scheduled_messages:["sender_id","recipient_id"], stories:["author_id"], story_views:["user_id","viewer_id"], instants:["author_id"], instant_views:["viewer_id","user_id"], notes:["user_id","author_id"], live_sessions:["host_id"], match_room_messages:["author_id"], notification_prefs:["user_id"], referral_credits:["child_id","sponsor_id"]
    };
    const related: Record<string,object[]> = {
      posts:[{repost_of:{$in:postIds}}], clip_views:[{clip_id:{$in:postIds}}], clip_watch_events:[{clip_id:{$in:postIds}}], post_views:[{post_id:{$in:postIds}}], watch_history:[{post_id:{$in:postIds}}], notifications:[{post_id:{$in:postIds}},{story_id:{$in:storyIds}}], comments:[{post_id:{$in:postIds}}], event_rsvps:[{event_id:{$in:eventIds}}],
      likes:[{post_id:{$in:postIds}}],saved_posts:[{post_id:{$in:postIds}}], saved_clip_audio:[{audio_id:{$in:postIds}}],hidden_posts:[{post_id:{$in:postIds}}],
      story_views:[{story_id:{$in:storyIds}}],comment_likes:[{comment_id:{$in:commentIds}}],comment_replies:[{comment_id:{$in:commentIds}}],
    };
    // Delete dependent records first so a retry can still discover their parent IDs.
    for (const [collection, keys] of Object.entries(fields).sort(([a],[b])=>Number(["posts","events","stories","comments"].includes(a))-Number(["posts","events","stories","comments"].includes(b)))) {
      await db.collection(collection).deleteMany({$or:[...keys.map((key)=>({[key]:uid})),...(related[collection]||[])]});
    }
    await db.collection("group_chats").updateMany({member_ids:uid},{$pull:{member_ids:uid,admin_ids:uid}} as any);
    await db.collection("group_chats").updateMany({creator_id:uid},{$unset:{creator_id:""}});
    await users.updateMany({referred_by:uid},{$unset:{referred_by:""}});
    await db.collection("posts").updateMany({"quoted_post.author_id":uid},{$unset:{quoted_post:"",quoted_post_id:""}});
    await db.collection("cookie_consent_events").updateMany({user_id:uid},{$unset:{user_id:""}});
    await db.collection("reports").updateMany({reporter_id:uid},{$unset:{reporter_id:""}});
    await users.deleteOne({id:uid});
    await jobs.deleteOne({user_id:uid});
    return true;
  } catch(error) {
    await jobs.updateOne({user_id:uid},{$set:{status:"retry",lease_until:new Date(Date.now()+60000).toISOString()}});
    console.error("Account erasure deferred",error instanceof Error ? error.message : "unknown");
    return false;
  }
}
