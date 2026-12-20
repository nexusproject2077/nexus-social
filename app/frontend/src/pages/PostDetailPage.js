import PublicPreview, { loginFor } from "@/components/PublicPreview";
import { useState, useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import Layout from "@/components/Layout";
import PostCard from "@/components/PostCard";
import CommentCard from "@/components/CommentCard";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

export default function PostDetailPage({ user, setUser }) {
  const navigate = useNavigate();
  const Shell = user ? Layout : PublicPreview;
  const [follow, setFollow] = useState("not_following");
  const { t } = useTranslation();
  const { postId } = useParams();
  const [post, setPost] = useState(null);
  const [threadPosts, setThreadPosts] = useState([]);
  const [comments, setComments] = useState([]);
  const [commentContent, setCommentContent] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchPost();
    if (user) fetchComments();
  }, [postId, user?.id]);

  const fetchPost = async () => {
    try {
      const primary = await axios.get(`${API}/posts/${encodeURIComponent(postId)}`);
      setPost(primary.data);
      if (!user) return;
      axios.post(`${API}/posts/${encodeURIComponent(postId)}/view`).catch(() => {});
      if (primary.data.author_id !== user.id) axios.get(`${API}/users/${encodeURIComponent(primary.data.author_id)}/follow-status`).then(({data}) => setFollow(data.status)).catch(() => {});
      const response = await axios.get(`${API}/posts/${encodeURIComponent(postId)}/thread`);
      const posts = Array.isArray(response.data?.posts) ? response.data.posts : [];

      setThreadPosts(posts.filter((item) => item.id !== primary.data.id));
      axios.post(`${API}/users/me/watch-history`, { post_id: postId, content_type: "post" }).catch(() => {});
    } catch (error) {
      toast.error(t("postdetail.err_load_post"));
    } finally {
      setLoading(false);
    }
  };

  const fetchComments = async () => {
    try {
      const response = await axios.get(`${API}/posts/${postId}/comments`);
      setComments(response.data);
    } catch (error) {
      toast.error(t("postdetail.err_load_comments"));
    }
  };

  const handlePostComment = async (e) => {
    e.preventDefault();
    if (!user || !commentContent.trim()) return;

    try {
      const response = await axios.post(`${API}/posts/${postId}/comments`, {
        content: commentContent,
      });
      setComments([response.data, ...comments]);
      setCommentContent("");
      // Update post comments count
      setPost({ ...post, comments_count: post.comments_count + 1 });
      toast.success(t("postdetail.comment_posted"));
    } catch (error) {
      toast.error(t("postdetail.err_post_comment"));
    }
  };

  const handlePostUpdate = (updatedPost) => {
    setPost(updatedPost);
  };

  if (loading) {
    return (
      <Shell user={user} setUser={setUser} title="Rejoignez la conversation" author={post && {id:post.author_id,username:post.author_username}}>
        <div className="flex justify-center items-center h-screen">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500"></div>
        </div>
      </Shell>
    );
  }

  if (!post) {
    return (
      <Shell user={user} setUser={setUser} title="Rejoignez la conversation" author={post && {id:post.author_id,username:post.author_username}}>
        <div className="text-center py-12 text-slate-400">
          <p>{t("postdetail.not_found")}</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell user={user} setUser={setUser} title="Rejoignez la conversation" author={post && {id:post.author_id,username:post.author_username}}>
      <div className="max-w-2xl mx-auto">
        <div className="sticky top-[env(safe-area-inset-top)] z-10 flex items-center gap-3 border-b border-white/10 bg-black/95 p-4 backdrop-blur">
          <button type="button" aria-label="Retour" onClick={() => window.history.length > 1 ? navigate(-1) : navigate("/feed")}>←</button><h1 className="flex-1 text-lg font-bold">Publication</h1>
          {user?.id !== post.author_id && (!user ? <Link to={loginFor(window.location.pathname)} className="rounded-full bg-white px-3 py-1 text-black">Suivre</Link> : <button type="button" className="rounded-full border border-white/20 px-3 py-1" onClick={async () => {
            try {
              const endpoint = API + "/users/" + encodeURIComponent(post.author_id) + "/follow";
              const {data} = await (follow === "following" || follow === "pending" ? axios.delete(endpoint) : axios.post(endpoint));
              setFollow(data.status);
            } catch { toast.error("Impossible de modifier l’abonnement."); }
          }}>{follow === "following" ? "Abonné" : follow === "pending" ? "Demandé" : "Suivre"}</button>)}

        </div>

        <div className="p-4">
          <PostCard
            post={post}
            currentUser={user}
            onUpdate={handlePostUpdate}
            onDelete={() => navigate("/feed")}
            showFullContent
          />

          {threadPosts.map((threadPost) => (
            <div key={threadPost.id} className="relative pl-7">
              <span className="absolute left-4 top-0 bottom-0 w-px bg-slate-700" aria-hidden="true" />
              <PostCard post={threadPost} currentUser={user} />
            </div>
          ))}

          {/* Composer de réponse EN LIGNE (style X) : avatar · champ transparent
              · capsule « Répondre » qui s'illumine dès qu'on écrit. */}
          {user && <form onSubmit={handlePostComment} className="flex items-start gap-3 py-3 mt-2 border-b border-slate-800">
            {user?.profile_pic ? (
              <img src={user.profile_pic} alt="" className="w-10 h-10 rounded-full object-cover flex-shrink-0" />
            ) : (
              <div className="w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center text-sm font-bold text-white"
                style={{ background: "linear-gradient(135deg,#3b82f6,#22d3ee)" }}>
                {(user?.username || "?").slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <textarea
                data-testid="comment-input"
                value={commentContent}
                onChange={(e) => {
                  setCommentContent(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                placeholder={t("postdetail.reply_placeholder")}
                rows={1}
                className="w-full bg-transparent border-none outline-none resize-none text-white placeholder:text-slate-500 text-[15px] leading-6 py-1.5"
                style={{ minHeight: 36 }}
              />
              <div className="flex justify-end mt-1">
                <button
                  data-testid="post-comment-button"
                  type="submit"
                  disabled={!commentContent.trim()}
                  className="px-4 py-1.5 rounded-full text-sm font-bold transition-all active:scale-95 disabled:cursor-not-allowed"
                  style={{
                    background: commentContent.trim() ? "var(--nexus-accent, #22d3ee)" : "#1e293b",
                    color: commentContent.trim() ? "#04121a" : "#64748b",
                  }}
                >
                  {t("postdetail.reply")}
                </button>
              </div>
            </div>
          </form>}

          {user && (comments.length === 0 ? (
            <div className="text-center py-10">
              <p className="text-sm text-slate-500">{t("postdetail.be_first")}</p>
            </div>
          ) : (
            <div className="pb-6">
              {comments.map((comment) => (
                <CommentCard key={comment.id} comment={comment} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </Shell>
  );
}
