import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";

export default function EmbedPostPage() {
  const { postId } = useParams();
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    axios.get(API + "/posts/" + encodeURIComponent(postId) + "?public=1", { signal: controller.signal }).then(({ data }) => setResult({ post: data })).catch(() => { if (!controller.signal.aborted) setResult({}); });
    return () => controller.abort();
  }, [postId]);
  const post = result?.post;
  return <main className="min-h-screen bg-black p-5 text-white">
    {post ? <article className="space-y-3">
      <Link to={"/profile/" + encodeURIComponent(post.author_id)} target="_blank" rel="noopener" className="font-bold">@{post.author_username}</Link>
      <p className="whitespace-pre-wrap break-words">{post.content}</p>
      {post.media_url && (post.media_type === "video" ? <video className="max-h-64 w-full rounded-xl" controls src={post.media_url} /> : <img alt="" className="max-h-64 rounded-xl" src={post.media_url} />)}
      <Link to={"/post/" + encodeURIComponent(postId)} target="_blank" rel="noopener" className="text-sm text-sky-300">Voir sur Nexus Social</Link>
    </article> : <p>{result ? "Publication indisponible." : "Chargement…"}</p>}
  </main>;
}
