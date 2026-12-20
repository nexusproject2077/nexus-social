import type { Db, MongoClient } from "mongodb";

const pending = {status:{$in:["pending",null]}};
const target = (report: Record<string, any>) => ({
  collection: (report.content_type || report.type) === "comment" ? "comments" : "posts",
  id: report.reported_content_id || report.post_id,
});

export async function moderationRequest(db: Db, client: MongoClient, request: Request, adminId: string): Promise<Response> {
  const url = new URL(request.url);
  const reports = db.collection("reports");
  if (request.method === "GET") {
    const rows = await reports.find(pending).sort({created_at:-1}).limit(100).toArray();
    return Response.json(await Promise.all(rows.map(async report => {
      const {collection,id} = target(report);
      const item = typeof id === "string" ? await db.collection(collection).findOne({id},{projection:{content:1,caption:1,soft_deleted:1}}) : null;
      return {id:report.id, type:report.content_type || report.type, target_id:id, reason:report.reason, created_at:report.created_at,
        preview:String(item?.content || item?.caption || "").slice(0,500), available:Boolean(item && !item.soft_deleted)};
    })));
  }
  const id = url.pathname.split("/").pop();
  const body = await request.json().catch(() => null) as {action?:string;reason?:string} | null;
  const action = body?.action;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!id || !action || !["hide","delete","dismiss"].includes(action) || !reason || reason.length > 1000)
    return Response.json({detail:"Action invalide ou motif absent (1 à 1 000 caractères)."}, {status:400});
  const session = client.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const at = new Date().toISOString();
      const report = await reports.findOneAndUpdate({id,...pending},{$set:{status:"resolved",decision:action,decision_reason:reason,decided_at:at,decided_by:adminId}},{session,returnDocument:"after"});
      if (!report) return false;
      const item = target(report);
      if (action !== "dismiss" && typeof item.id === "string") {
        const collection = db.collection(item.collection);
        if (action === "delete") await collection.deleteOne({id:item.id},{session});
        else await collection.updateOne({id:item.id},{$set:{soft_deleted:true,moderated_at:at}},{session});
        if (item.collection === "posts") {
          await collection.updateMany({repost_of:item.id},{$set:{soft_deleted:true}},{session});
          await collection.updateMany({"quoted_post.id":item.id},{$unset:{quoted_post:"",quoted_post_id:""}},{session});
        }
      }
      if (report.reporter_id) {
        const decision = {hide:"Le contenu a été masqué.",delete:"Le contenu a été supprimé.",dismiss:"Le dossier a été classé sans retrait."}[action];
        await db.collection("notifications").insertOne({id:crypto.randomUUID(),user_id:report.reporter_id,type:"moderation",report_id:id,
          comment_content: decision + " Motif : " + reason + " Pour demander un réexamen, contactez merickoken54@gmail.com en indiquant le dossier " + id + ".",
          read:false,created_at:at},{session});
      }
      return true;
    });
    return result ? Response.json({success:true}) : Response.json({detail:"Signalement introuvable ou déjà traité."},{status:409});
  } finally { await session.endSession(); }
}
