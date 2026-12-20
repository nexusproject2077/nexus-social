import PublicPreview, { loginFor } from "@/components/PublicPreview";
import { Link } from "react-router-dom";
import OutingAttachment from "@/components/OutingAttachment";
import { useTranslation } from "react-i18next";
import { Fragment, useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import { API } from "@/App";
import Layout from "@/components/Layout";
import PostCard from "@/components/PostCard";
import EditProfileModal from "@/components/EditProfileModal";
import FollowListModal from "@/components/FollowListModal";
import TipModal from "@/components/TipModal";
import PullToRefresh from "@/components/PullToRefresh";
import ReferralCard from "@/components/ReferralCard";
import CreatorStats from "@/components/CreatorStats";
import { Lock, Clock, UserPlus, UserMinus, Edit, Share2 } from "lucide-react";
import { toast } from "sonner";

// ── Design tokens (from Tailwind config) ──────────────────────────────────────
const C = {
  surface:          "#000000",
  surfaceLow:       "#050505",
  surfaceContainer: "#0a0a0a",
  surfaceHigh:      "#121212",
  surfaceHighest:   "#1b1b1b",
  surfaceBright:    "#242424",
  primary:          "#e5e5e5",
  primaryContainer: "var(--nexus-accent)",
  onPrimary:        "#050505",
  outline:          "#859397",
  outlineVariant:   "#3c494c",
  onSurface:        "#f5f5f5",
};

const glass = {
  background: "rgba(0, 0, 0, 0.82)",
  backdropFilter: "blur(40px)",
  WebkitBackdropFilter: "blur(40px)",
};

function ProfileOutings({ targetUserId, own }) {
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    axios.get(API + "/events", { params: own && saved ? { mine: 1 } : { creator_id: targetUserId }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ events: Array.isArray(data) ? data : [] }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ error: true }); });
    return () => controller.abort();
  }, [targetUserId, own, saved]);
  return <section>
    {own && <div className="mb-2 flex gap-2">{[false, true].map((value) => <button key={String(value)} type="button" aria-pressed={saved === value} onClick={() => setSaved(value)} className="rounded-full bg-zinc-900 px-4 py-2 text-sm aria-pressed:bg-blue-950 aria-pressed:text-blue-100">{value ? "Enregistrées" : "Créées"}</button>)}</div>}
    {result?.events?.length ? result.events.map((event) => <OutingAttachment key={event.id} event={event} />) : <p className="p-6 text-sm text-zinc-400">{!result ? "Chargement…" : result.error ? "Impossible de charger les sorties." : "Aucune sortie à venir."}</p>}
  </section>;
}

function validProfileId(value) {
  const id = String(value ?? "").trim();
  return id && !/^(undefined|null)$/i.test(id) ? id : "";
}

export default function ProfilePage(props) {
  const { id, userId } = useParams();
  const targetUserId = validProfileId(userId) || validProfileId(id) || validProfileId(props.user?.id);
  return <ProfileContent key={targetUserId} {...props} targetUserId={targetUserId} />;
}

function ProfileContent({ user, setUser, targetUserId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [profile, setProfile]         = useState(null);
  const [posts, setPosts]             = useState([]);
  const [loading, setLoading]         = useState(true);
  const [followLoading, setFollowLoading] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [followStatus, setFollowStatus] = useState("not_following");
  const [stats, setStats]             = useState({ followers: 0, following: 0, posts: 0 });
  const [activeTab, setActiveTab]     = useState("posts");
  const [reposts, setReposts]         = useState([]);
  const [mentions, setMentions]       = useState([]);
  const [followModal, setFollowModal] = useState(null); // { kind: "followers"|"following" }
  const [showTip, setShowTip] = useState(false); // sélecteur de montant de pourboire

  // Épinglage ROBUSTE des onglets (position: sticky s'avère non fiable ici sur
  // iOS). On bascule les onglets en position: fixed dès qu'ils atteignent le haut,
  // via un repère (anchor) resté dans le flux. Mobile uniquement (< lg).
  const tabsAnchorRef = useRef(null);
  const tabsBarRef    = useRef(null);
  const [tabsPinned, setTabsPinned] = useState(false);
  const [tabsBarH, setTabsBarH]     = useState(0);
  const [barHidden, setBarHidden]   = useState(false); // barre Paramètres auto-masquée au scroll
  const lastYRef = useRef(0);

  const isOwnProfile = Boolean(user?.id && (validProfileId(user.id) === targetUserId || profile?.id === user.id));

  useEffect(() => {
    const anchor = tabsAnchorRef.current;
    if (!anchor) return;
    const isMobile = () => window.matchMedia("(max-width: 1023px)").matches;
    // Hauteur de la barre Paramètres (fixe) = 48px + zone sûre iOS, mesurée via un
    // petit probe (calc(env(...)) illisible directement en JS).
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;height:calc(env(safe-area-inset-top) + 48px);";
    document.body.appendChild(probe);
    let raf = 0;
    const update = () => {
      raf = 0;
      // Auto-masquage de la barre Paramètres façon en-tête du feed : on la cache
      // en défilant vers le BAS, on la réaffiche en remontant.
      const y = window.scrollY || 0;
      if (y > lastYRef.current && y > 60) setBarHidden(true);
      else if (y < lastYRef.current - 4) setBarHidden(false);
      lastYRef.current = y;
      if (!isMobile()) { setTabsPinned(false); return; }
      const pinTop = isOwnProfile ? probe.getBoundingClientRect().height : 0;
      setTabsPinned(anchor.getBoundingClientRect().top <= pinTop + 0.5);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    const measure = () => {
      if (tabsBarRef.current) setTabsBarH(tabsBarRef.current.offsetHeight);
      update();
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
      if (raf) cancelAnimationFrame(raf);
      probe.remove();
    };
    // profile en dépendance : l'anchor n'existe qu'une fois le profil rendu.
  }, [isOwnProfile, profile]);

  // Retour de Stripe après un pourboire (?tip=success|cancel).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("tip");
    if (p === "success") toast.success(t("profilepage.tip_thanks"));
    else if (p === "cancel") toast("Pourboire annulé");
    if (p) window.history.replaceState({}, "", window.location.pathname);
  }, []);

  // Retour de PayPal après approbation (?paypal_tip=capture&token=<orderID>) :
  // on capture la commande côté serveur (la commission est prélevée par PayPal).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const flow = params.get("paypal_tip");
    if (!flow) return;
    const orderId = params.get("token");
    window.history.replaceState({}, "", window.location.pathname);
    if (flow === "cancel") { toast("Pourboire PayPal annulé"); return; }
    if (flow === "capture" && orderId) {
      axios.post(`${API}/billing/paypal/capture`, { order_id: orderId })
        .then(() => toast.success(t("profilepage.tip_thanks_paypal")))
        .catch((e) => toast.error(e.response?.data?.detail || "Le paiement PayPal n'a pas pu être finalisé"));
    }
  }, []);

  useEffect(() => {
    if (targetUserId) {
      fetchProfile();
      fetchUserPosts();
      if (user && !isOwnProfile) fetchFollowStatus();
    }
  }, [targetUserId, isOwnProfile, user?.id]);

  // Tirer vers le bas pour rafraîchir (profil + publications).
  const refreshProfile = async () => {
    await Promise.all([
      fetchProfile(),
      fetchUserPosts(),
      ...(!user || isOwnProfile ? [] : [fetchFollowStatus()]),
    ]);
  };

  // ── Data fetching ──────────────────────────────────────────────────────────
  const fetchProfile = async () => {
    if (!targetUserId || targetUserId === "undefined" || targetUserId === "null") return;
    try {
      const res = await axios.get(`${API}/users/${encodeURIComponent(targetUserId)}`);
      setProfile(res.data);
      try {
        const statsRes = await axios.get(`${API}/users/${encodeURIComponent(targetUserId)}/stats`);
        setStats(statsRes.data);
      } catch {
        setStats({
          followers: res.data.followers_count || 0,
          following: res.data.following_count || 0,
          posts: 0,
        });
      }
    } catch (err) {
      console.error("Erreur profil:", err);
      if (err.response?.status === 403) setProfile({ id: targetUserId, username: targetUserId, is_private: true });
      else toast.error(t("profilepage.err_load_profile"));
    }
  };

  const fetchFollowStatus = async () => {
    if (!targetUserId || targetUserId === "undefined" || targetUserId === "null" || isOwnProfile) return;
    try {
      const res = await axios.get(`${API}/users/${encodeURIComponent(targetUserId)}/follow-status`);
      setFollowStatus(res.data.status);
    } catch (err) {
      console.error("Erreur statut:", err);
    }
  };

  const fetchUserPosts = async () => {
    if (!targetUserId || targetUserId === "undefined" || targetUserId === "null") return;
    try {
      const res = await axios.get(`${API}/users/${encodeURIComponent(targetUserId)}/posts`);
      setPosts(res.data);
      setStats((prev) => ({ ...prev, posts: res.data.length }));
    } catch (err) {
      console.error("Erreur posts:", err);
      if (err.response?.status !== 403)
        toast.error(t("profilepage.err_load_posts"));
    } finally {
      setLoading(false);
    }
  };

  // Change d'onglet et charge reposts / mentions à la demande.
  const switchTab = (id) => {
    setActiveTab(id);
    if (id === "reposts" && targetUserId) {
      axios.get(`${API}/users/${encodeURIComponent(targetUserId)}/reposts`).then((r) => setReposts(r.data || [])).catch(() => {});
    }
    if (id === "mentions" && targetUserId) {
      axios.get(`${API}/users/${encodeURIComponent(targetUserId)}/mentions`).then((r) => setMentions(r.data || [])).catch(() => {});
    }
  };

  // ── Follow / Unfollow ──────────────────────────────────────────────────────
  const handleFollow = async () => {
    if (!user) { toast.error(t("profilepage.err_login_required")); return; }
    try {
      setFollowLoading(true);
      const res = await axios.post(`${API}/users/${encodeURIComponent(targetUserId)}/follow`);
      setFollowStatus(res.data.status);
      if (res.data.status === "pending") toast.success(t("profilepage.follow_request_sent"));
      else { toast.success(t("profilepage.followed")); setStats((p) => ({ ...p, followers: p.followers + 1 })); }
    } catch (err) {
      toast.error(err.response?.data?.detail || "Erreur lors de l'action");
    } finally { setFollowLoading(false); }
  };

  const handleUnfollow = async () => {
    if (!user) { toast.error(t("profilepage.err_login_required")); return; }
    try {
      setFollowLoading(true);
      await axios.delete(`${API}/users/${encodeURIComponent(targetUserId)}/follow`);
      setFollowStatus("not_following");
      toast.success(t("profilepage.unfollowed"));
      setStats((p) => ({ ...p, followers: Math.max(0, p.followers - 1) }));
    } catch (err) {
      toast.error(err.response?.data?.detail || "Erreur lors de l'action");
    } finally { setFollowLoading(false); }
  };

  // ── Post handlers ──────────────────────────────────────────────────────────
  const handleProfileUpdate = (updated) => { setUser(updated); setProfile(updated); setShowEditProfile(false); };
  const handlePostUpdate    = (updated) => setPosts(posts.map((p) => (p.id === updated.id ? updated : p)));
  const handlePostDelete    = (id) => { setPosts(posts.filter((p) => p.id !== id)); setStats((p) => ({ ...p, posts: Math.max(0, p.posts - 1) })); };

  // ── Helpers ────────────────────────────────────────────────────────────────
  const fmt = (n) => {
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M";
    if (n >= 1_000)     return (n / 1_000).toFixed(1) + "k";
    return n;
  };

  const canViewContent = isOwnProfile || !profile?.is_private || followStatus === "following";
  // Protection côté interface : même si une ancienne réponse API contient un
  // repost, il ne peut jamais apparaître dans l'onglet Médias.
  const mediaPosts     = posts.filter((p) => (p.media_url || p.media_urls?.length) && !p.repost_of);

  // ── Follow button ──────────────────────────────────────────────────────────
  const FollowButton = () => {
    const spinner = (color = "#fff") => (
      <div style={{ width: 14, height: 14, border: `2px solid ${color}`, borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.7s linear infinite" }} />
    );

    if (isOwnProfile) return (
      <div className="flex items-center gap-2">
        <button
          data-testid="edit-profile-button"
          onClick={() => setShowEditProfile(true)}
          style={{ background: C.surfaceHigh, color: C.primary, border: `1px solid ${C.primaryContainer}33` }}
          className="flex items-center gap-2 whitespace-nowrap px-3 py-2 rounded-xl font-bold text-sm transition-all active:scale-95 hover:opacity-90"
        >
          <Edit size={14} /> Modifier le profil
        </button>
        <button
          data-testid="saved-shortcut"
          onClick={() => navigate("/enregistres")}
          title={t("profilepage.saved")}
          style={{ background: C.surfaceHigh, color: C.onSurface, border: `1px solid ${C.outlineVariant}` }}
          className="flex items-center justify-center w-10 h-10 rounded-xl transition-all active:scale-95 hover:opacity-90"
        >
          <span className="material-symbols-outlined text-lg">bookmark</span>
        </button>
      </div>
    );

    if (followStatus === "following") return (
      <button
        data-testid="unfollow-button"
        onClick={handleUnfollow}
        disabled={followLoading}
        style={{ background: C.surfaceHigh, color: C.onSurface, border: `1px solid ${C.outlineVariant}` }}
        className="flex items-center gap-2 px-5 py-2 rounded-xl font-bold text-sm transition-all active:scale-95 hover:opacity-80"
      >
        {followLoading ? spinner(C.onSurface) : <UserMinus size={14} />} Suivi
      </button>
    );

    if (followStatus === "pending") return (
      <button
        data-testid="cancel-request-button"
        onClick={handleUnfollow}
        disabled={followLoading}
        className="flex items-center gap-2 px-5 py-2 rounded-xl font-bold text-sm transition-all active:scale-95"
        style={{ background: "rgba(245,158,11,0.1)", color: "#fbbf24", border: "1px solid rgba(245,158,11,0.3)" }}
      >
        {followLoading ? spinner("#fbbf24") : <Clock size={14} />} Demande envoyée
      </button>
    );

    return (
      <button
        data-testid="follow-button"
        onClick={handleFollow}
        disabled={followLoading}
        className="flex items-center gap-2 px-5 py-2 rounded-xl font-bold text-sm transition-all active:scale-95"
        style={{ background: "linear-gradient(135deg, var(--nexus-accent), #3b82f6)", color: C.onPrimary, boxShadow: "0 4px 14px rgba(34,211,238,0.25)" }}
      >
        {followLoading ? spinner(C.onPrimary) : <UserPlus size={14} />}
        {profile?.is_private ? t("profilepage.request_follow") : t("profilepage.follow")}
      </button>
    );
  };

  // ── Loading ────────────────────────────────────────────────────────────────
  const Shell = user ? Layout : PublicPreview;
  if (!targetUserId) return <p className="p-6 text-zinc-400">Profil indisponible.</p>;
  if (!profile) return (
    <Shell title={profile ? "Découvrez le profil complet de @" + profile.username : "Rejoignez Nexus Social"} user={user} setUser={setUser}>
      <div className="flex justify-center items-center" style={{ minHeight: "60vh" }}>
        <div className="flex items-center gap-3 px-8 py-3 rounded-full" style={{ ...glass, border: `1px solid ${C.outlineVariant}22` }}>
          <div className="w-5 h-5 rounded-full border-2 animate-spin" style={{ borderColor: `${C.primaryContainer}33`, borderTopColor: C.primaryContainer }} />
          <span className="text-sm font-bold tracking-widest uppercase" style={{ color: C.outline }}>{t("profilepage.loading")}</span>
        </div>
      </div>
    </Shell>
  );

  // ── Tabs ───────────────────────────────────────────────────────────────────
  const clipPosts = posts.filter((post) => post.media_type === "video" && post.media_url);
  const tabs = [
    { id: "posts",    label: t("profilepage.posts"), icon: "article"         },
    { id: "sorties", label: "Sorties", icon: "confirmation_number" },
    { id: "clips", label: "Clips", icon: "play_circle" },
    { id: "media",    label: t("profilepage.media"),       icon: "grid_on"         },
    { id: "reposts",  label: t("profilepage.reposts"),      icon: "repeat"          },
    { id: "mentions", label: t("profilepage.mentions"),     icon: "alternate_email" },
  ];

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <Shell title={profile ? "Découvrez le profil complet de @" + profile.username : "Rejoignez Nexus Social"} user={user} setUser={setUser} hideMobileHeader profileColumn>
      {/* Tirer vers le bas pour rafraîchir le profil (mobile). */}
      <PullToRefresh onRefresh={refreshProfile} />

      {/* Barre Paramètres (mon profil, mobile) : VRAIMENT fixe (position: fixed),
          ne défile JAMAIS. En haut du profil (banni​ère visible) → fond transparent.
          Dès qu'on scrolle (onglets épinglés) → fond OPAQUE : la barre + les onglets
          forment un header solide, le contenu défile proprement DESSOUS sans
          transparaître. La barre absorbe les taps quand elle est opaque. */}
      {isOwnProfile && (
        <>
          <div
            className={`lg:hidden fixed top-0 left-0 w-full z-20 flex items-center justify-end px-3 ${tabsPinned && !barHidden ? "" : "pointer-events-none"}`}
            style={{ minHeight: "calc(var(--nexus-safe-top) + 48px)", paddingTop: "var(--nexus-safe-top)", background: "rgba(0,0,0,.92)", backdropFilter: "blur(12px)", transform: barHidden ? "translateY(-48px)" : undefined, transition: "transform 0.3s ease" }}
          >
            <button
              onClick={() => navigate("/settings")}
              data-testid="profile-settings-button"
              className="pointer-events-auto w-10 h-10 flex items-center justify-center rounded-full transition-transform active:scale-90"
              style={{ color: "#dae2fd", background: "transparent", textShadow: "0 1px 6px rgba(0,0,0,0.7)" }}
              title={t("profilepage.settings_title")}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 26 }}>settings</span>
            </button>
          </div>
          <div className="lg:hidden" aria-hidden="true" style={{ height: "calc(env(safe-area-inset-top) + 48px)" }} />
        </>
      )}

      <section className="relative isolate mx-3 mt-3 overflow-hidden rounded-3xl border border-white/5 bg-zinc-900 sm:mx-4">
        <div className="relative h-32 w-full overflow-hidden rounded-t-3xl bg-gradient-to-br from-[#173865] via-[#101e34] to-zinc-900 sm:h-36">
          {profile.cover_pic && <img src={profile.cover_pic} alt="" className="absolute inset-0 h-full w-full object-cover" />}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-zinc-900 via-zinc-900/40 to-transparent" />
        </div>
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
        <div className="relative mb-2 flex min-h-12 items-start justify-between gap-2">
          <UserAvatar src={profile.profile_pic} name={profile.username} className="-mt-10 h-20 w-20 shrink-0 border-4 border-zinc-900 text-2xl shadow-[0_0_18px_rgba(59,130,246,.38)] sm:h-24 sm:w-24" />
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 pt-2">{user ? <FollowButton /> : <Link to={loginFor(window.location.pathname)} className="rounded-full bg-white px-4 py-2 text-sm font-bold text-black">Suivre</Link>}
                {/* Pourboire (Tip) — dès qu'AU MOINS un moyen est activé (carte
                    Stripe, PayPal ou crypto). Le choix du moyen se fait dans la
                    fenêtre de pourboire. Bouton bien visible (plein dégradé). */}
                {!isOwnProfile && (profile.can_receive_tips || profile.paypal_receivable || profile.paypal_link || profile.crypto_wallet) && (
                  <button
                    data-testid="tip-button"
                    title={t("profilepage.send_tip")}
                    onClick={() => setShowTip(true)}
                    style={{ background: "linear-gradient(135deg,#22d3ee,#3b82f6)", color: "#00363e" }}
                    className="flex items-center gap-1.5 px-2 sm:px-4 py-2 rounded-xl font-black text-sm transition-all active:scale-95 hover:opacity-90"
                  >
                    <span className="material-symbols-outlined text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>volunteer_activism</span>
                    Soutenir
                  </button>
                )}
                {/* Partager le profil : copie l'URL /profil/:targetUserId (ou partage natif). */}
                <button
                  data-testid="share-profile"
                  title={t("profilepage.share_profile")}
                  onClick={async () => {
                    const url = `${window.location.origin}/profil/${targetUserId}`;
                    try {
                      if (navigator.share) await navigator.share({ title: `@${profile.username} sur Nexus`, url });
                      else { await navigator.clipboard.writeText(url); toast.success(t("profilepage.link_copied")); }
                    } catch { /* annulé */ }
                  }}
                  style={{ background: C.surfaceHigh, color: C.onSurface, border: `1px solid ${C.outlineVariant}` }}
                  className="flex items-center justify-center w-9 h-9 rounded-xl transition-all active:scale-95 hover:opacity-80"
                >
                  <Share2 size={16} />
                </button></div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="break-words text-[22px] font-extrabold leading-tight text-white">{[profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.display_name || profile.username}</h1>
          {profile.is_premium && <span title={t("profilepage.premium_member")} className="material-symbols-outlined text-lg text-blue-400">workspace_premium</span>}
          {profile.is_private && <Lock size={15} color={C.outline} />}
        </div>
        <p className="break-all text-sm text-zinc-400">@{profile.username}</p>
        {profile.bio && <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">{profile.bio.split(/(https?:\/\/[^\s<]+[^\s<.,!?;:])/gi).map((part, index) => index % 2 ? <a key={index} href={part} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">{part}</a> : part)}</p>}
        {(profile.city || profile.location) && <p className="mt-2 flex items-center gap-1 text-sm text-zinc-400"><span className="material-symbols-outlined text-base" aria-hidden="true">location_on</span>{profile.city || profile.location}</p>}
        <div className="mt-2 flex items-center gap-2 text-sm text-zinc-400">
          {["posts", "followers", "following"].map((kind, index) => <Fragment key={kind}>
            {index > 0 && <span aria-hidden="true">·</span>}
            <button type="button" disabled={!user || !canViewContent || kind === "posts"} onClick={() => setFollowModal({ kind })} className="enabled:hover:underline">
              <strong className="text-white">{fmt(stats[kind])}</strong> {t("profilepage." + kind)}
            </button>
          </Fragment>)}
        </div>
      <details className="mt-3 rounded-xl bg-black/30">
        <summary className="cursor-pointer select-none px-4 py-2 text-xs font-semibold text-zinc-300 hover:text-white sm:px-5">{isOwnProfile ? "Statistiques & Parrainage" : "Statistiques"}</summary>
        <CreatorStats userId={targetUserId || user?.id} isOwn={isOwnProfile} />
        {isOwnProfile && <div className="px-4 pb-4 pt-2"><ReferralCard user={user} /></div>}
      </details>
        </div>
      </section>

      {/* ── Tabs — épinglés en haut au scroll (position: fixed piloté en JS,
             car sticky CSS non fiable ici sur iOS). L'anchor reste dans le flux
             et réserve la hauteur quand les onglets passent en fixed. ────────── */}
      <div ref={tabsAnchorRef} style={{ height: tabsPinned ? tabsBarH : undefined }}>
        <div
          ref={tabsBarRef}
          className={`z-10 ${tabsPinned ? "fixed left-0 right-0 lg:static" : "lg:sticky lg:top-0"}`}
          style={{
            // Quand la barre Paramètres s'auto-masque au scroll, les onglets
            // remontent tout en haut (pas de bande vide) ; ils redescendent
            // sous la barre quand elle réapparaît.
            top: tabsPinned ? (!isOwnProfile || barHidden ? "env(safe-area-inset-top)" : "calc(env(safe-area-inset-top) + 48px)") : undefined,
            transition: "top 0.3s ease",
            // Opaque une fois épinglé (masque le contenu qui défile dessous) ;
            // légèrement translucide dans le flux.
            background: tabsPinned ? C.surface : `${C.surface}d9`,
            backdropFilter: "blur(16px)", WebkitBackdropFilter: "blur(16px)",
          }}
        >
        <div className="no-scrollbar mx-auto flex gap-1.5 overflow-x-auto overscroll-x-contain px-4 py-2">
          {tabs.map(({ id, label, icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                aria-pressed={active}
                onClick={() => user || id === "posts" ? switchTab(id) : navigate(loginFor(window.location.pathname))}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-900 px-3 py-2 text-zinc-300 hover:bg-zinc-800 aria-pressed:bg-blue-950 aria-pressed:text-blue-100"
              >
                <span
                  className="material-symbols-outlined text-lg"
                  style={{ color: active ? C.primaryContainer : C.outline, fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}
                >
                  {icon}
                </span>
                <span
                  className="font-bold text-sm tracking-tight"
                  style={{ fontFamily: "Space Grotesk, sans-serif", color: active ? C.primaryContainer : C.outline }}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
        </div>
      </div>

      {/* ── Content ───────────────────────────────────────────────────────── */}
      <div className="w-full px-3 pt-2 pb-24 sm:px-4 md:pb-8">

        {/* Private lock — cadenas SVG 100% personnalisé */}
        {!canViewContent ? (
          <div className="text-center py-16 px-6 rounded-2xl" style={{ background: `${C.surfaceContainer}80`, border: `1px solid ${C.outlineVariant}18` }}>
            <svg
              width="96" height="96" viewBox="0 0 96 96" fill="none"
              className="mx-auto mb-6" role="img" aria-label={t("profilepage.private_aria")}
            >
              <defs>
                <linearGradient id="nexusLockGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor={C.primaryContainer || "#22d3ee"} />
                  <stop offset="100%" stopColor="#3b82f6" />
                </linearGradient>
              </defs>
              {/* halo */}
              <circle cx="48" cy="48" r="46" fill={`${C.primaryContainer || "#22d3ee"}14`} />
              {/* anse du cadenas */}
              <path
                d="M32 44 V34 a16 16 0 0 1 32 0 V44"
                stroke="url(#nexusLockGrad)" strokeWidth="6"
                strokeLinecap="round" fill="none"
              />
              {/* corps du cadenas */}
              <rect x="26" y="43" width="44" height="34" rx="8" fill="url(#nexusLockGrad)" />
              {/* trou de serrure */}
              <circle cx="48" cy="57" r="5" fill={C.surface || "#0b1326"} />
              <rect x="46" y="59" width="4" height="10" rx="2" fill={C.surface || "#0b1326"} />
            </svg>
            <h3 className="text-2xl font-black text-white mb-2" style={{ fontFamily: "Space Grotesk, sans-serif" }}>
              Ce profil est privé
            </h3>
            <p className="text-sm" style={{ color: C.outline }}>
              Suivez ce profil pour voir ces contenus
            </p>
          </div>

        ) : loading ? (
          <div className="flex justify-center py-16">
            <div className="flex items-center gap-3 px-8 py-3 rounded-full" style={{ ...glass, border: `1px solid ${C.outlineVariant}22` }}>
              <div className="w-5 h-5 rounded-full border-2 animate-spin" style={{ borderColor: `${C.primaryContainer}33`, borderTopColor: C.primaryContainer }} />
              <span className="text-xs font-bold tracking-widest uppercase" style={{ color: C.outline }}>{t("profilepage.loading")}</span>
            </div>
          </div>

        ) : (
          <>
            {activeTab === "sorties" && <ProfileOutings targetUserId={targetUserId} own={isOwnProfile} />}
            {activeTab === "clips" && (clipPosts.length ? clipPosts.map((post) => <PostCard key={post.id} post={post} currentUser={user} onUpdate={handlePostUpdate} onDelete={handlePostDelete} />) : <p className="p-8 text-center text-sm text-zinc-400">Aucun clip publié.</p>)}
            {/* ── Médias grid ───────────────────────────────────────────── */}
            {activeTab === "media" && (
              mediaPosts.length === 0 ? (
                <div className="text-center py-16" style={{ color: C.outline }}>
                  <span className="material-symbols-outlined text-5xl block mb-3 opacity-30">photo_library</span>
                  <p className="text-sm">{t("profilepage.no_media")}</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
                  {mediaPosts.map((post) => (
                    <div
                      key={post.id}
                      className="group relative aspect-square rounded-2xl overflow-hidden cursor-pointer"
                      style={{ background: C.surfaceLow }}
                    >
                      {post.media_type === "video" ? (
                        <video src={post.media_url} className="absolute inset-0 w-full h-full object-cover rounded-2xl transition-transform duration-700 group-hover:scale-110" muted playsInline preload="metadata" />
                      ) : (
                        <img src={post.media_url} alt="Post" className="absolute inset-0 w-full h-full object-cover rounded-2xl transition-transform duration-700 group-hover:scale-110" />
                      )}

                      {/* Hover overlay */}
                      <div
                        className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-all duration-300 flex items-center justify-center gap-6"
                        style={{ background: "rgba(45,52,73,0.65)", backdropFilter: "blur(2px)" }}
                      >
                        {[
                          { icon: "favorite",    count: post.likes_count    || 0 },
                          { icon: "chat_bubble", count: post.comments_count || 0 },
                        ].map(({ icon, count }) => (
                          <div key={icon} className="flex items-center gap-1.5 text-white">
                            <span className="material-symbols-outlined text-xl" style={{ fontVariationSettings: "'FILL' 1" }}>{icon}</span>
                            <span className="font-black text-base" style={{ fontFamily: "Space Grotesk, sans-serif" }}>{fmt(count)}</span>
                          </div>
                        ))}
                      </div>

                      {/* Video badge */}
                      {post.media_type === "video" && (
                        <div className="absolute top-3 right-3 p-1.5 rounded-lg" style={{ background: "rgba(11,19,38,0.78)", backdropFilter: "blur(4px)" }}>
                          <span className="material-symbols-outlined text-white text-sm">play_circle</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}

            {/* ── Publications list ─────────────────────────────────────── */}
            {activeTab === "posts" && (
              posts.length === 0 ? (
                <div className="text-center py-16" style={{ color: C.outline }}>
                  <span className="material-symbols-outlined text-5xl block mb-3 opacity-30">article</span>
                  <p className="text-sm">{t("profilepage.no_posts")}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {posts.map((post) => (
                    <PostCard key={post.id} post={post} currentUser={user} onUpdate={handlePostUpdate} onDelete={handlePostDelete} />
                  ))}
                </div>
              )
            )}

            {/* ── Reposts ───────────────────────────────────────────────── */}
            {activeTab === "reposts" && (
              reposts.length === 0 ? (
                <div className="text-center py-16" style={{ color: C.outline }}>
                  <span className="material-symbols-outlined text-5xl block mb-3 opacity-30">repeat</span>
                  <p className="text-sm">{t("profilepage.no_reposts")}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {reposts.map((post) => (
                    <PostCard key={post.id} post={post} currentUser={user} onUpdate={handlePostUpdate}
                      onDelete={(id) => { setReposts((r) => r.filter((p) => p.id !== id)); handlePostDelete(id); }} />
                  ))}
                </div>
              )
            )}

            {/* ── Mentions ──────────────────────────────────────────────── */}
            {activeTab === "mentions" && (
              mentions.length === 0 ? (
                <div className="text-center py-16" style={{ color: C.outline }}>
                  <span className="material-symbols-outlined text-5xl block mb-3 opacity-30">alternate_email</span>
                  <p className="text-sm">{t("profilepage.no_mentions")}</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {mentions.map((post) => (
                    <PostCard key={post.id} post={post} currentUser={user} onUpdate={handlePostUpdate} onDelete={handlePostDelete} />
                  ))}
                </div>
              )
            )}
          </>
        )}
      </div>

      {user && <EditProfileModal open={showEditProfile} onClose={() => setShowEditProfile(false)} user={profile} onUpdate={handleProfileUpdate} />}

      {/* Sélecteur de montant de pourboire */}
      {showTip && (
        <TipModal
          userId={targetUserId}
          username={profile.username}
          canReceiveTips={!!profile.can_receive_tips}
          paypalReceivable={!!profile.paypal_receivable}
          paypalLink={profile.paypal_link || ""}
          cryptoWallet={profile.crypto_wallet || ""}
          onClose={() => setShowTip(false)}
        />
      )}

      {followModal && validProfileId(targetUserId) && (
        <FollowListModal
          userId={targetUserId}
          kind={followModal.kind}
          title={followModal.kind === "followers" ? t("profilepage.followers") : t("profilepage.following")}
          currentUserId={user?.id}
          manageFollowers={isOwnProfile && followModal.kind === "followers"}
          onClose={() => setFollowModal(null)}
          onCountChange={(d) =>
            setStats((p) => ({
              ...p,
              [followModal.kind === "followers" ? "followers" : "following"]:
                Math.max(0, p[followModal.kind === "followers" ? "followers" : "following"] + d),
            }))
          }
        />
      )}

      {/* Spinner keyframe */}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </Shell>
  );
}
import UserAvatar from "../components/UserAvatar";
