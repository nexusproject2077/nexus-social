import HashtagText from "./HashtagText";
import PostMenu from "./PostMenu";
import { loginFor } from "./PublicPreview";
import OutingAttachment from "./OutingAttachment";
import { useState, useRef, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import axios from "axios";
import { API } from "@/App";
import { toast } from "sonner";
import CommentsSection from "./CommentsSection";
import TipModal from "./TipModal";

const C = {
  surface:    "#0b1326",
  container:  "#171f33",
  high:       "#222a3d",
  cyan:       (typeof window !== "undefined" && window.localStorage.getItem("nexus_accent")) || "#22d3ee",
  onPrimary:  "#00363e",
  outline:    "#859397",
  idleIcon: "#a1a1aa",
  onSurface:  "#dae2fd",
  onVariant:  "#bbc9cd",
};

/**
 * Vidéo du fil d'accueil : lecture automatique (muette) dès qu'elle est visible
 * à l'écran, mise en pause quand elle en sort (façon X / Instagram). Un bouton
 * son permet de réactiver l'audio ; les contrôles natifs restent disponibles.
 */
function FeedVideo({ src }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const speedTimer = useRef(null);
  const speedUsed = useRef(false);
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(true);
  const [progress, setProgress] = useState(0);
  const [speeding, setSpeeding] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          video.play().catch(() => {});
        } else {
          video.pause();
        }
      },
      { threshold: [0, 0.6, 1] }
    );
    io.observe(video);
    return () => io.disconnect();
  }, []);

  const togglePlay = () => {
    const video = ref.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  };
  // Appui long sur les deux zones latérales : x2 tant que le doigt/la souris
  // reste enfoncé. Une courte temporisation laisse le tap simple au play/pause.
  const startSpeed = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = event.clientX - bounds.left;
    const isSide = position < bounds.width * 0.34 || position > bounds.width * 0.66;
    if (!isSide) return;
    speedUsed.current = false;
    speedTimer.current = setTimeout(() => {
      const video = ref.current;
      if (!video) return;
      video.playbackRate = 2;
      video.play().catch(() => {});
      speedUsed.current = true;
      setSpeeding(true);
    }, 280);
  };
  const stopSpeed = () => {
    if (speedTimer.current) { clearTimeout(speedTimer.current); speedTimer.current = null; }
    const video = ref.current;
    if (video && video.playbackRate !== 1) video.playbackRate = 1;
    setSpeeding(false);
  };
  useEffect(() => () => { if (speedTimer.current) clearTimeout(speedTimer.current); }, []);

  return (
    <div className="relative mt-2.5 w-full overflow-hidden rounded-xl border border-zinc-800 select-none sm:rounded-2xl">
      <video
        ref={ref}
        src={src}
        // rounded-2xl DIRECTEMENT sur la vidéo : sur iOS, le <video> ne se
        // découpe pas selon le border-radius du parent (coins du haut « pointus »).
        // L'arrondir lui-même corrige les 4 coins.
        className="w-full max-h-[560px] bg-black rounded-2xl"
        muted={muted}
        loop
        playsInline
        preload="metadata"
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onTimeUpdate={(event) => { const video = event.currentTarget; if (video.duration) setProgress((video.currentTime / video.duration) * 100); }}
        onPointerDown={startSpeed}
        onPointerUp={stopSpeed}
        onPointerCancel={stopSpeed}
        onPointerLeave={stopSpeed}
        onClick={() => { if (speedUsed.current) { speedUsed.current = false; return; } togglePlay(); }}
      />
      <div className="absolute inset-0 pointer-events-none" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.35), transparent 42%)" }} />
      {paused && <div className="absolute inset-0 pointer-events-none flex items-center justify-center"><span className="material-symbols-outlined text-white" style={{ fontSize: 42, filter: "drop-shadow(0 2px 8px #000)" }}>play_circle</span></div>}
      {speeding && <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none rounded-full px-3 py-1 text-xs font-black text-white" style={{ background: "rgba(0,0,0,0.65)" }}>Lecture x2</div>}
      <div className="absolute bottom-0 left-0 right-0 h-1 pointer-events-none" style={{ background: "rgba(255,255,255,0.25)" }}><div className="h-full" style={{ width: `${progress}%`, background: "#fff" }} /></div>
      {/* Bouton son (l'autoplay impose le mode muet au départ) */}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); }}
        className="absolute bottom-3 right-3 w-9 h-9 rounded-full flex items-center justify-center"
        style={{ background: "rgba(0,0,0,0.55)" }}
        title={muted ? t("postcard.unmute") : t("postcard.mute")}
      >
        <span className="material-symbols-outlined text-white text-lg">{muted ? "volume_off" : "volume_up"}</span>
      </button>
    </div>
  );
}

function PostImageGallery({ post, onMediaTap, onDoubleTapLike, heartBurst }) {
  const images = Array.isArray(post.media_urls) && post.media_urls.length
    ? post.media_urls
    : post.media_url ? [post.media_url] : [];
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartX = useRef(null);

  useEffect(() => setActiveIndex(0), [post.id]);
  if (!images.length) return null;

  const moveTo = (next) => setActiveIndex((current) => Math.max(0, Math.min(images.length - 1, typeof next === "function" ? next(current) : next)));
  const finishSwipe = (event) => {
    if (touchStartX.current === null) return;
    const delta = event.changedTouches[0].clientX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 42) return;
    moveTo((current) => current + (delta < 0 ? 1 : -1));
  };

  return (
    <div className="relative mt-2.5 w-full overflow-hidden rounded-xl border border-zinc-800 select-none sm:rounded-2xl">
      <div
        className="flex transition-transform duration-300 ease-out"
        style={{ transform: `translateX(-${activeIndex * 100}%)` }}
        onTouchStart={(event) => { touchStartX.current = event.touches[0].clientX; }}
        onTouchEnd={finishSwipe}
        onTouchCancel={() => { touchStartX.current = null; }}
        onClick={onMediaTap}
        onDoubleClick={onDoubleTapLike}
      >
        {images.map((src, index) => (
          <img key={`${post.id}-${index}`} src={src} alt={`Photo ${index + 1} de la publication`} className="w-full h-auto max-h-[560px] shrink-0 object-contain bg-black" loading={index === 0 ? "eager" : "lazy"} draggable={false} />
        ))}
      </div>
      {images.length > 1 && (
        <>
          <span className="absolute right-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-xs font-bold text-white" aria-live="polite">{activeIndex + 1}/{images.length}</span>
          {activeIndex > 0 && <button type="button" aria-label="Photo précédente" onClick={(event) => { event.stopPropagation(); moveTo((index) => index - 1); }} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white"><span className="material-symbols-outlined">chevron_left</span></button>}
          {activeIndex < images.length - 1 && <button type="button" aria-label="Photo suivante" onClick={(event) => { event.stopPropagation(); moveTo((index) => index + 1); }} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white"><span className="material-symbols-outlined">chevron_right</span></button>}
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">{images.map((_, index) => <span key={index} className="h-1.5 rounded-full transition-all" style={{ width: index === activeIndex ? 18 : 6, background: index === activeIndex ? "#fff" : "rgba(255,255,255,.55)" }} />)}</div>
        </>
      )}
      {heartBurst && <div className="absolute inset-0 flex items-center justify-center pointer-events-none"><span className="material-symbols-outlined" style={{ fontSize: 110, color: "#fff", fontVariationSettings: "'FILL' 1", textShadow: "0 2px 16px rgba(0,0,0,0.45)", animation: "heartPop 0.7s ease-out" }}>favorite</span></div>}
    </div>
  );
}

export default function PostCard({ post, currentUser, onUpdate, onDelete, showFullContent }) {
  const [edit, setEdit] = useState(null);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [isLiked, setIsLiked]         = useState(post.is_liked || false);
  const [likesCount, setLikesCount]   = useState(post.likes_count || 0);
  const [sharesCount, setSharesCount] = useState(post.shares_count || 0);
  const [commentsCount, setCommentsCount] = useState(post.comments_count || 0);
  const [isSaved, setIsSaved]         = useState(post.is_saved || false);
  const [showComments, setShowComments]   = useState(false);
  const [showTip, setShowTip]             = useState(false);
  const [reposted, setReposted]       = useState(
    post.is_reposted || (!!post.repost_of && post.author_id === currentUser?.id)
  );
  const [repostLoading, setRepostLoading] = useState(false);

  // Republication : on agit toujours sur la publication D'ORIGINE.
  const isRepost = !!post.repost_of;
  const [hidden, setHidden] = useState(false);
  const originalId = post.repost_of || post.id;
  // Auteur affiché : l'auteur d'origine pour un repost, sinon l'auteur du post.
  const displayAuthorId = isRepost ? post.original_author_id : post.author_id;
  const displayAuthorName = isRepost ? post.original_author_username : post.author_username;
  const displayAuthorPic = isRepost ? post.original_author_profile_pic : post.author_profile_pic;
  useEffect(() => {
    const hideAuthor = (event) => { if (event.detail === displayAuthorId) setHidden(true); };
    window.addEventListener("nexus-hide-author", hideAuthor);
    return () => window.removeEventListener("nexus-hide-author", hideAuthor);
  }, [displayAuthorId]);
  const displayAuthorVerified = isRepost ? post.original_author_is_verified : post.author_is_verified;
  const [poll, setPoll]               = useState(post.poll || null);
  const [pollVote, setPollVote]       = useState(post.poll_user_vote || null);
  const [pollLoading, setPollLoading] = useState(false);

  const handleLike = async () => {
    try {
      const res = await axios.post(`${API}/posts/${post.id}/like`);
      setIsLiked(res.data.liked);
      setLikesCount((p) => (res.data.liked ? p + 1 : p - 1));
    } catch {
      toast.error(t("postcard.err_like"));
    }
  };

  const handleSave = async () => {
    // Optimiste : on bascule tout de suite, on annule si l'API échoue.
    const next = !isSaved;
    setIsSaved(next);
    try {
      const res = await axios.post(`${API}/posts/${post.id}/save`);
      setIsSaved(res.data.saved);
      toast.success(res.data.saved ? t("postcard.saved") : t("postcard.unsaved"));
    } catch {
      setIsSaved(!next);
      toast.error(t("postcard.err_save"));
    }
  };

  const handleShare = async () => {
    // Un repost partage la publication d'ORIGINE (URL canonique).
    // Lien MIROIR servi par le backend → aperçu Open Graph riche
    // (WhatsApp/Discord/iMessage) + CTA « Ouvrir dans Nexus ».
    const url = `${window.location.origin}/post/${encodeURIComponent(originalId)}`;
    const shareData = {
      title: t("postcard.share_title", { name: displayAuthorName }),
      text: post.content ? post.content.slice(0, 120) : t("postcard.share_text"),
      url,
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
      } else {
        await navigator.clipboard.writeText(url);
        toast.success(t("postcard.link_copied_clipboard"));
      }
    } catch (err) {
      // L'utilisateur a annulé le partage natif → on ne fait rien.
      if (err && err.name !== "AbortError") {
        try { await navigator.clipboard.writeText(url); toast.success(t("postcard.link_copied")); }
        catch { toast.error(t("postcard.err_share")); }
      }
    }
  };

  const [pinned, setPinned] = useState(post.is_pinned || false);
  const handlePin = async () => {
    try {
      const res = await axios.post(`${API}/posts/${post.id}/pin`);
      setPinned(res.data.pinned);
      toast.success(res.data.pinned ? t("postcard.pinned") : t("postcard.unpinned"));
      onUpdate?.({ ...post, is_pinned: res.data.pinned });
    } catch (e) {
      toast.error(e.response?.data?.detail || t("postcard.err_action"));
    }
  };

  // Clic sur la carte (hors éléments interactifs) → page détail = fil de
  // commentaires complet (lecture / réponse / identification), façon X.
  // Un repost ouvre le fil de la publication d'ORIGINE (les commentaires y vivent).
  const openThread = () => navigate(`/post/${originalId}`);

  // Double-tap « like » sur la photo (façon Instagram) : cœur animé + like.
  const lastTapRef = useRef(0);
  const [heartBurst, setHeartBurst] = useState(false);
  const doubleTapLike = () => {
    if (!isLiked) handleLike();          // ne fait que liker (jamais unliker) au double-tap
    setHeartBurst(true);
    setTimeout(() => setHeartBurst(false), 700);
  };
  const onMediaTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) { doubleTapLike(); lastTapRef.current = 0; }
    else lastTapRef.current = now;
  };

  const handleRepost = async () => {
    if (!currentUser) { toast.error(t("postcard.err_login_required")); return; }
    if (repostLoading) return;
    if (displayAuthorId === currentUser.id) { toast.error(t("postcard.err_repost_own")); return; }

    try {
      setRepostLoading(true);
      if (reposted) {
        // Annuler la republication : le compteur se met à jour.
        const res = await axios.delete(`${API}/posts/${originalId}/repost`);
        setReposted(false);
        setSharesCount((p) => (typeof res.data?.shares_count === "number" ? res.data.shares_count : Math.max(0, p - 1)));
        toast.success(t("postcard.repost_undone"));
        // Si on regardait notre propre repost, il disparaît de la liste.
        if (isRepost && post.author_id === currentUser.id) onDelete?.(post.id);
      } else {
        await axios.post(`${API}/posts/${originalId}/repost`);
        setReposted(true);
        setSharesCount((p) => p + 1);
        toast.success(t("postcard.reposted"));
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || t("postcard.err_repost"));
    } finally {
      setRepostLoading(false);
    }
  };

  const handleDelete = async () => {
    // Pour un repost, « supprimer » = annuler la republication (met à jour le
    // compteur de partages de l'original et retire le repost du profil).
    const label = isRepost ? t("postcard.confirm_unrepost") : t("postcard.confirm_delete");
    if (!window.confirm(label)) return;
    try {
      if (isRepost) {
        await axios.delete(`${API}/posts/${originalId}/repost`);
        toast.success(t("postcard.repost_undone"));
      } else {
        await axios.delete(`${API}/posts/${post.id}`);
        toast.success(t("postcard.deleted"));
      }
      onDelete?.(post.id);
    } catch {
      toast.error(t("postcard.err_delete"));
    }
  };

  const handleVote = async (optionId) => {
    if (pollLoading || pollVote === optionId) return;
    try {
      setPollLoading(true);
      const res = await axios.post(`${API}/posts/${post.id}/vote`, { option_id: optionId });
      setPoll(res.data.poll);
      setPollVote(res.data.poll_user_vote);
    } catch (err) {
      toast.error(err.response?.data?.detail || t("postcard.err_vote"));
    } finally {
      setPollLoading(false);
    }
  };

  const handleCommentAdded   = () => setCommentsCount((p) => p + 1);
  const handleCommentDeleted = () => setCommentsCount((p) => Math.max(0, p - 1));


  const formatDate = (d) => {
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 1000));
    if (!Number.isFinite(seconds)) return "";
    if (seconds < 60) return seconds + " s";
    if (seconds < 3600) return Math.floor(seconds / 60) + " min";
    if (seconds < 86400) return Math.floor(seconds / 3600) + " h";
    return Math.floor(seconds / 86400) + " j";
  };

  if (hidden) return null;
  const isOwnPost = currentUser?.id === post.author_id;

  return (
    <article className="bg-transparent px-3 py-4 sm:px-4">
      {/* Repost banner — texte discret (plus de bandeau gris). */}
      {post.repost_of && (
        <div className="flex items-center gap-2 pt-3 text-xs font-bold" style={{ color: C.outline }}>
          <span className="material-symbols-outlined text-base" style={{ color: C.cyan }}>repeat</span>
          <span><Link to={`/profile/${post.author_id}`} style={{ color: C.cyan }} className="hover:text-cyan-400">@{post.author_username}</Link> {t("postcard.reposted_suffix")}</span>
        </div>
      )}

      <div className="flex gap-2.5 sm:gap-3">
        <Link aria-label={displayAuthorName} to={`/profile/${displayAuthorId}`} className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-800 text-sm font-bold sm:h-10 sm:w-10">
          <UserAvatar key={displayAuthorId} src={displayAuthorPic} name={displayAuthorName} className="h-full w-full" />
        </Link>
        <div className="min-w-0 flex-1 space-y-2">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 text-[14px] sm:text-[15px]">
          <div className="flex min-w-0 items-center gap-1">
            <Link to={`/profile/${displayAuthorId}`} className="truncate font-bold text-white">{(!isRepost && [post.author_first_name, post.author_last_name].filter(Boolean).join(" ")) || displayAuthorName}</Link>
            {post.author_is_premium && <span className="material-symbols-outlined shrink-0 text-sm text-cyan-300" title={t("postcard.premium_member")}>workspace_premium</span>}
            <span className="truncate text-zinc-500">@{displayAuthorName}</span>
            <span className="shrink-0 text-zinc-500">· {formatDate(post.created_at)}{(edit?.edited_at || post.edited_at) && " · Modifié"}</span>
          </div>
          <PostMenu id={originalId} authorId={displayAuthorId} username={displayAuthorName} user={currentUser} own={isOwnPost} canPin={!isRepost} editable={!isRepost} createdAt={post.created_at} content={edit?.content ?? post.content ?? post.caption ?? ""} onEdit={setEdit} pinned={pinned} onPin={handlePin} onDelete={handleDelete} onHide={() => setHidden(true)} />
        </div>

        {/* Content — un clic ouvre le fil complet (façon X). Les liens/mentions
            à l'intérieur stoppent la propagation, donc restent cliquables. */}
        <OutingAttachment event={post.attached_event || post.outing_preview} />
        {(edit?.content ?? post.content ?? post.caption) && (
          <p
            onClick={openThread}
            className={`mt-0.5 cursor-pointer whitespace-pre-wrap break-words leading-snug text-zinc-100 ${showFullContent ? "text-[16px] sm:text-[17px]" : "text-[14px] sm:text-[15px]"}`}
          >
            <HashtagText text={edit?.content ?? post.content ?? post.caption} mentions />
          </p>
        )}

        {Number(post.thread_count || 0) > 1 && !post.is_thread_child && (
          <button type="button" onClick={openThread} className="-mt-1 text-sm font-semibold hover:underline" style={{ color: C.cyan }}>
            Afficher ce fil ({post.thread_count})
          </button>
        )}

        {(post.location || post.paid_partnership || post.ai_generated) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: C.outline }}>
            {post.location && <span className="mt-1 inline-flex items-center gap-1 text-xs text-zinc-500"><span className="material-symbols-outlined text-[15px]">location_on</span>{post.location}</span>}
            {post.paid_partnership && <span className="inline-flex items-center gap-1"><span className="material-symbols-outlined text-[15px]">campaign</span>Partenariat rémunéré</span>}
            {post.ai_generated && <span>Contenu généré par IA</span>}
          </div>
        )}

        {post.quoted_post && (
          <div className="rounded-2xl border p-3 cursor-pointer" onClick={openThread} style={{ borderColor: "rgba(255,255,255,0.13)", background: "rgba(255,255,255,0.025)" }}>
            <p className="text-xs font-bold" style={{ color: C.onSurface }}>@{post.quoted_post.author_username}</p>
            <p className="mt-1 line-clamp-3 text-sm" style={{ color: C.onVariant }}>{post.quoted_post.content || "Publication avec média"}</p>
            {post.quoted_post.media_url && <img src={post.quoted_post.media_url} alt="Publication citée" className="mt-2 max-h-56 w-full rounded-xl object-cover" />}
          </div>
        )}

        {/* Poll / Sondage */}
        {poll && Array.isArray(poll.options) && poll.options.length > 0 && (
          <div className="space-y-2">
            {poll.options.map((opt) => {
              const total = poll.total_votes || 0;
              const pct = total > 0 ? Math.round((opt.votes / total) * 100) : 0;
              const voted = !!pollVote;
              const selected = pollVote === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => handleVote(opt.id)}
                  disabled={pollLoading}
                  data-testid={`poll-option-${opt.id}`}
                  className="relative w-full text-left rounded-xl overflow-hidden border px-3 py-2.5 text-sm transition-all"
                  style={{
                    borderColor: selected ? C.cyan : "rgba(255,255,255,0.08)",
                    backgroundColor: C.high,
                    opacity: pollLoading ? 0.7 : 1,
                    cursor: pollLoading ? "default" : "pointer",
                  }}
                >
                  {/* Barre de progression (résultats après vote) */}
                  <div
                    className="absolute inset-y-0 left-0"
                    style={{
                      width: voted ? `${pct}%` : "0%",
                      background: selected ? "rgba(34,211,238,0.25)" : "rgba(255,255,255,0.06)",
                      transition: "width 0.4s ease",
                    }}
                  />
                  <div className="relative flex items-center justify-between gap-2" style={{ color: C.onSurface }}>
                    <span className="flex items-center gap-1.5 font-medium">
                      {selected && (
                        <span className="material-symbols-outlined text-base" style={{ color: C.cyan }}>
                          check_circle
                        </span>
                      )}
                      {opt.text}
                    </span>
                    {voted && (
                      <span className="text-xs font-bold flex-shrink-0" style={{ color: C.onVariant }}>
                        {pct}%
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            <p className="text-xs" style={{ color: C.outline }}>
              {poll.total_votes || 0} vote{(poll.total_votes || 0) !== 1 ? "s" : ""}
              {!pollVote && " · Appuyez pour voter"}
            </p>
          </div>
        )}

        {/* Lien affilié (bouton Shop) */}
        {post.affiliate_link && /^https?:\/\//.test(post.affiliate_link) && (
          <a
            href={post.affiliate_link}
            target="_blank"
            rel="noopener noreferrer nofollow sponsored"
            data-testid="affiliate-shop"
            onClick={(e) => {
              e.stopPropagation();
              axios.post(`${API}/posts/${post.id}/affiliate-click`).catch(() => {});
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all active:scale-95"
            style={{ background: "linear-gradient(135deg,#22d3ee,#3b82f6)", color: C.onPrimary }}
          >
            <span className="material-symbols-outlined text-[15px]">shopping_bag</span>
            Shop
          </a>
        )}

        {/* Media */}
        {post.media_type === "image" && (post.media_url || post.media_urls?.length) && (
          <PostImageGallery post={post} onMediaTap={onMediaTap} onDoubleTapLike={doubleTapLike} heartBurst={heartBurst} />
        )}
        {post.media_url && post.media_type === "video" && (
          <FeedVideo src={post.media_url} />
        )}

        {/* Action bar — façon X : icônes espacées (justify-between), sans ligne
            au-dessus. L'espace vient du space-y du conteneur (pas collé au texte). */}
        {showFullContent && <p className="mt-4 border-b border-white/10 pb-3 text-sm text-zinc-400">{new Date(post.created_at).toLocaleString("fr-FR", {dateStyle:"long",timeStyle:"short"})} · {post.views ?? 0} vues</p>}
        <div onClickCapture={(event) => { if (!currentUser && !event.target.closest("[data-public-share]")) { event.stopPropagation(); navigate(loginFor("/post/" + encodeURIComponent(originalId))); } }} className="nexus-post-actions -ml-1.5 mt-2.5 flex w-full flex-wrap items-center justify-between max-w-[460px]">
          {/* Like */}
          <button
            data-action="like"
            onClick={handleLike}
            title={t("postcard.like")}
            className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
            style={{ color: isLiked ? "#fb7185" : C.idleIcon }}
          >
            <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: isLiked ? "'FILL' 1" : "'FILL' 0" }}>
              favorite
            </span>
            {likesCount > 0 && <span>{likesCount}</span>}
          </button>

          {/* Comment — ouvre le composeur / fil de commentaires */}
          <button
            onClick={() => setShowComments(!showComments)}
            title={t("postcard.comment")}
            className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
            style={{ color: showComments ? C.cyan : C.idleIcon }}
          >
            <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: showComments ? "'FILL' 1" : "'FILL' 0" }}>
              chat_bubble
            </span>
            {commentsCount > 0 && <span>{commentsCount}</span>}
          </button>

          {/* Repost */}
          {!isOwnPost ? (
            <button
              data-action="repost"
              onClick={handleRepost}
              disabled={repostLoading}
              title={reposted ? t("postcard.cancel_repost") : t("postcard.repost")}
              className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
              style={{ color: reposted ? "#4ade80" : C.idleIcon, opacity: repostLoading ? 0.6 : 1 }}
            >
              {repostLoading ? (
                <span className="material-symbols-outlined text-[18px] animate-spin" style={{ animationDuration: "0.7s" }}>refresh</span>
              ) : (
                <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: reposted ? "'FILL' 1" : "'FILL' 0" }}>repeat</span>
              )}
              {sharesCount > 0 && <span>{sharesCount}</span>}
            </button>
          ) : (
            sharesCount > 0 && (
              <span className="flex items-center gap-1.5 text-xs font-medium" style={{ color: C.idleIcon }} title={t("postcard.reposts")}>
                <span className="material-symbols-outlined text-[18px]">repeat</span>
                {sharesCount}
              </span>
            )
          )}

          {/* Share */}
          <button
            data-public-share
            onClick={handleShare}
            title={t("postcard.share")}
            className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
            style={{ color: C.idleIcon }}
          >
            <span className="material-symbols-outlined text-[18px]">ios_share</span>
          </button>

          {/* Save / Enregistrer */}
          <button
            onClick={handleSave}
            title={isSaved ? t("postcard.unsave") : t("postcard.save")}
            className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
            style={{ color: isSaved ? C.cyan : C.idleIcon }}
          >
            <span className="material-symbols-outlined text-[18px]" style={{ fontVariationSettings: isSaved ? "'FILL' 1" : "'FILL' 0" }}>
              bookmark
            </span>
          </button>

          {/* Pourboire (Tip) — contenu ORIGINAL d'un créateur ayant activé Stripe. */}
          {!isOwnPost && !post.repost_of && post.author_can_receive_tips && (
            <button
              onClick={() => setShowTip(true)}
              title={`Envoyer un pourboire à @${displayAuthorName}`}
              className="flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors"
              style={{ color: C.cyan }}
            >
              <span className="material-symbols-outlined text-[18px]">volunteer_activism</span>
            </button>
          )}
        </div>

        {/* Comments */}
        {showComments && (
          <CommentsSection
            postId={post.id}
            currentUser={currentUser}
            onCommentAdded={handleCommentAdded}
            onCommentDeleted={handleCommentDeleted}
          />
        )}
      </div>

      </div>
      {showTip && (
        <TipModal userId={displayAuthorId} username={displayAuthorName} onClose={() => setShowTip(false)} />
      )}
    </article>
  );
}
import UserAvatar from "./UserAvatar";
