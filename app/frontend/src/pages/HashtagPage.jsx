import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import PostCard from "@/components/PostCard";
import Layout from "@/components/Layout";

const pageSize = 20;

export default function HashtagPage({ user }) {
  const { tag } = useParams();
  const [offset, setOffset] = useState(0);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    axios.get(API + "/posts", { params: { tag, skip: offset, limit: pageSize }, signal: controller.signal })
      .then(({ data }) => {
        setPosts(previous => offset ? [...new Map([...previous, ...data].map(post => [post.id, post])).values()] : data);
        setHasMore(data.length === pageSize);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [tag, offset, attempt]);

  return <Layout user={user}><main className="mx-auto max-w-2xl bg-black px-4 py-6 text-white">
    <h1 className="break-all text-2xl font-bold">#{tag}</h1>
    {posts.map(post => <PostCard key={post.id} post={post} currentUser={user} onDelete={() => setPosts(previous => previous.filter(item => item.id !== post.id))} />)}
    {loading && <p role="status" className="py-4 text-zinc-400">Recherche des publications…</p>}
    {error && <button className="py-4 text-sky-400" onClick={() => setAttempt(value => value + 1)}>Chargement impossible. Réessayer</button>}
    {!loading && !error && !posts.length && <p className="py-4 text-zinc-400">Aucune publication avec ce hashtag.</p>}
    {!loading && !error && hasMore && <button className="py-4 text-sky-400" onClick={() => setOffset(value => value + pageSize)}>Afficher plus</button>}
  </main></Layout>;
}
