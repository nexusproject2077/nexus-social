// Les fournisseurs sportifs sont appelés par le Worker : ESPN ne fournit plus
// les en-têtes CORS nécessaires au navigateur de façon fiable.
import { API } from "@/App";

// Mêmes ligues que ESPN_SOCCER_LEAGUES côté backend.
const SOCCER_LEAGUES = [
  ["uefa.champions", "Ligue des Champions"],
  ["uefa.europa", "Ligue Europa"],
  ["eng.1", "Premier League"],
  ["esp.1", "LaLiga"],
  ["ita.1", "Serie A"],
  ["ger.1", "Bundesliga"],
  ["fra.1", "Ligue 1"],
  ["fifa.world", "Coupe du Monde"],
  ["uefa.euro", "Euro"],
  ["usa.1", "MLS"],
];

const FRENCH_LEAGUE_NAMES = {
  "fra.1": "Ligue 1", "fra.2": "Ligue 2", "fra.3": "National",
  "eng.1": "Premier League", "eng.2": "Championship", "esp.1": "LaLiga",
  "ita.1": "Serie A", "ger.1": "Bundesliga", "uefa.champions": "Ligue des champions",
  "uefa.europa": "Ligue Europa", "uefa.europa.conf": "Ligue Conférence",
  "fifa.world": "Coupe du monde", "uefa.euro": "Euro", "usa.1": "MLS", "tur.1": "Süper Lig", "por.1": "Liga Portugal", "ned.1": "Eredivisie", "bel.1": "Jupiler Pro League", "sco.1": "Scottish Premiership",
};
export const localizeLeagueName = (slug, fallback = "") => FRENCH_LEAGUE_NAMES[String(slug || "").toLowerCase()] || fallback;

async function fetchSports(resource, params = {}) {
  try {
    const query = new URLSearchParams({ resource, ...Object.fromEntries(Object.entries(params).filter(([, value]) => value)) });
    const r = await fetch(`${API}/sports/data?${query.toString()}`, { headers: { Accept: "application/json" }, credentials: "omit" });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

// Identité de compétition et classement directement depuis ESPN. Aucun logo ni
// point n'est inventé : si ESPN ne répond pas, l'interface affiche simplement
// son état indisponible.
export const getLeagueLogo = (slug) => `https://a.espncdn.com/i/leaguelogos/soccer/500/${encodeURIComponent(slug)}.png`;

export async function fetchStandingsFromEspn(slug) {
  const data = await fetchSports("soccer-standings", { league: slug });
  const entries = data?.children?.flatMap((child) => child.standings?.entries || []) || data?.standings?.entries || [];
  return entries.map((entry) => {
    const stats = entry.stats || [];
    const find = (...names) => stats.find((stat) => names.includes(String(stat.name || "").toLowerCase().replace(/[^a-z]/g, "")));
    const value = (...names) => {
      const stat = find(...names);
      return String(stat?.displayValue ?? stat?.value ?? "–");
    };
    const rank = value("rank", "playoffseed");
    const points = value("points", "pts");
    const team = entry.team || {};
    return {
      id: String(team.id || entry.id || ""),
      rank: String(rank),
      name: team.displayName || team.name || team.shortDisplayName || "Équipe",
      logo: team.logos?.[0]?.href || team.logo || null,
      played: value("gamesplayed", "games", "gp"),
      wins: value("wins", "win"),
      draws: value("ties", "draws", "draw"),
      losses: value("losses", "loss"),
      goalDifference: value("pointdifferential", "goaldifference", "differential"),
      points,
    };
  });
}

// Scoreboard d'une ligue → liste normalisée (identique à _espn_fetch_league).
function normalizeLeague(data, slug, fallbackName) {
  const out = [];
  if (!data) return out;
  const leagueName = localizeLeagueName(slug, data.leagues?.[0]?.name || fallbackName);
  // Les compétitions féminines ne font pas partie du périmètre de ce panneau.
  // Le contrôle porte aussi sur le libellé ESPN pour éviter un retour accidentel
  // via une ligue ou un événement renommé.
  if (/women|female|feminin|féminin|feminine|féminine/i.test(leagueName)) return out;
  const scoreValue = (value) => value && typeof value === "object" ? (value.displayValue ?? value.value ?? value.score ?? null) : value ?? null;
  const logoValue = (source) => typeof source?.logo === "string" ? source.logo : source?.logo?.href || source?.logos?.[0]?.href || null;
  for (const ev of data.events || []) {
    const comp = (ev.competitions || [])[0] || {};
    const status = ev.status || comp.status || {};
    const stype = status.type || {};
    const comps = comp.competitors || [];
    const home = comps.find((c) => c.homeAway === "home");
    const away = comps.find((c) => c.homeAway === "away");
    if (!home || !away) continue;
    out.push({
      id: String(ev.id || ""),
      sport: "foot",
      league: leagueName,
      league_slug: slug,
      // Drapeau Ligue des Champions (masc. + fém.) → badge + priorité carrousel.
      is_ucl: slug === "uefa.champions" || slug === "uefa.wchampions",
      home: home.team?.shortDisplayName || home.team?.displayName || "",
      away: away.team?.shortDisplayName || away.team?.displayName || "",
      home_id: String(home.team?.id || ""),
      away_id: String(away.team?.id || ""),
      home_logo: logoValue(home.team),
      away_logo: logoValue(away.team),
      home_score: scoreValue(home.score),
      away_score: scoreValue(away.score),
      state: stype.state, // pre | in | post
      clock: status.displayClock || "",
      detail: stype.shortDetail || stype.description || "",
      date: ev.date,
    });
  }
  return out;
}

// Scoreboard UFC → liste normalisée (identique à _espn_fetch_mma_sync).
function normalizeMma(data) {
  const out = [];
  if (!data) return out;
  const fighter = (c) => {
    const a = c.athlete || {};
    const hs = a.headshot;
    const avatar = hs && typeof hs === "object" ? hs.href : typeof hs === "string" ? hs : null;
    return { name: a.displayName || a.shortName || "?", avatar, winner: !!c.winner };
  };
  for (const ev of data.events || []) {
    const eventName = ev.shortName || ev.name || "UFC";
    for (const comp of ev.competitions || []) {
      const cs = comp.status || {};
      const ctype = cs.type || {};
      const comps = comp.competitors || [];
      if (comps.length < 2) continue;
      const f1 = fighter(comps[0]);
      const f2 = fighter(comps[1]);
      const result = cs.result || {};
      const method = result.shortDisplayName || result.description || ctype.detail || "";
      const winner = f1.winner ? f1.name : f2.winner ? f2.name : null;
      out.push({
        id: String(comp.id || ev.id || ""),
      event_id: String(ev.id || comp.id || ""),
        sport: "mma",
        event: eventName,
        f1,
        f2,
        state: ctype.state, // pre | in | post
        round: cs.period,
        clock: cs.displayClock || "",
        method,
        winner,
        detail: ctype.shortDetail || ctype.detail || "",
        date: comp.date || ev.date,
      });
    }
  }
  return out;
}

// Renvoie la date Paris au format accepté par ESPN, indépendamment du fuseau de
// l'appareil. Cela évite qu'un match de la veille disparaisse autour de minuit.
const parisScoreDate = (offsetDays = 0) => {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date).reduce((out, part) => ({ ...out, [part.type]: part.value }), {});
  return `${values.year}${values.month}${values.day}`;
};

// Récupère foot (toutes les ligues, en parallèle) + MMA. ESPN accepte une
// date seule, mais refuse les plages sur ce endpoint (400). On demande donc
// hier explicitement, puis le tableau ESPN courant qui contient aujourd'hui et
// les prochaines affiches, sans perdre tout le panneau si une source échoue.
// Renvoie une liste plate normalisée (même forme que /api/livescores).
export async function fetchLiveScoresFromEspn({ foot = true, mma = true, leagues = [] } = {}) {
  const yesterday = parisScoreDate(-1);
  // ESPN limite parfois les rafales de 20 requêtes simultanées. Les groupes
  // de trois ligues gardent l'écran réactif sans provoquer un 502 généralisé.
  const loadFootball = async () => {
    if (!foot) return [];
    const results = [];
    const selected = [...SOCCER_LEAGUES, ...leagues.map((slug) => [slug, localizeLeagueName(slug, slug)])];
    const uniqueLeagues = [...new Map(selected.map(([slug, name]) => [slug, name])).entries()];
    for (let index = 0; index < uniqueLeagues.length; index += 3) {
      const batch = uniqueLeagues.slice(index, index + 3).map(async ([slug, name]) => {
        const [current, previous] = await Promise.all([
          fetchSports("soccer-scoreboard", { league: slug }),
          fetchSports("soccer-scoreboard", { league: slug, dates: yesterday }),
        ]);
        return [...normalizeLeague(current, slug, name), ...normalizeLeague(previous, slug, name)];
      });
      results.push(...(await Promise.all(batch)));
    }
    return results.flat();
  };
  const mmaJob = mma ? fetchSports("mma-scoreboard").then(normalizeMma) : Promise.resolve([]);
  const [footResults, mmaResult] = await Promise.all([loadFootball(), mmaJob]);
  const unique = new Map();
  for (const match of [...footResults, ...mmaResult]) unique.set(`${match.sport}:${match.id}`, match);
  return [...unique.values()];
}

// Détail UFC : ESPN reste la source de vérité. On ne fabrique jamais une
// taille, un poids ou un palmarès si le fournisseur ne les renvoie pas.
const mmaValue = (value) => (value === undefined || value === null || value === "" ? null : String(value));
const mmaAthlete = (source = {}) => {
  const athlete = source.athlete || source;
  const headshot = athlete.headshot?.href || athlete.headshot || athlete.image?.href || athlete.image || null;
  const stats = athlete.statistics || source.statistics || [];
  const stat = (...names) => {
    const item = Array.isArray(stats) ? stats.find((x) => names.includes(String(x?.name || x?.label || "").toLowerCase().replace(/[^a-z]/g, ""))) : null;
    return mmaValue(item?.displayValue ?? item?.value);
  };
  return {
    id: String(athlete.id || source.id || ""),
    name: athlete.displayName || athlete.shortName || source.displayName || source.shortName || "Combattant",
    avatar: headshot,
    record: mmaValue(athlete.record?.summary || athlete.recordSummary || source.record?.summary || source.recordSummary),
    age: mmaValue(athlete.age || source.age) || stat("age"),
    weight: mmaValue(athlete.weight || athlete.weightDisplay || source.weight) || stat("weight", "weightlbs"),
    height: mmaValue(athlete.height || athlete.heightDisplay || source.height) || stat("height"),
    reach: mmaValue(athlete.reach || athlete.reachDisplay || source.reach) || stat("reach"),
    winsByKo: stat("winsbyko", "knockouts", "kowins"),
    sigStrikes: stat("significantstrikes", "sigstrikes", "significantstrikeslanded"),
    submissions: stat("submissionwins", "submissions"),
    takedowns: stat("takedowns", "takedownaverage"),
  };
};

export async function fetchMmaFightDetailsFromEspn(eventId, fallback = {}) {
  const id = String(eventId || "").trim();
  const empty = { fighters: [mmaAthlete(fallback.f1), mmaAthlete(fallback.f2)], event: fallback.event || "UFC", date: fallback.date || null, state: fallback.state || "pre", detail: fallback.detail || "" };
  if (!/^[0-9]{3,20}$/.test(id)) return empty;
  const data = await fetchSports("mma-summary", { event: id });
  if (!data) return empty;
  // Le proxy MMA renvoie le scoreboard filtré par event= : ESPN n'expose pas
  // de endpoint /summary MMA. On isole tout de même l'événement demandé pour
  // empêcher toute collision avec une autre affiche de la carte.
  const event = (data?.events || []).find((item) => String(item?.id || "") === id) || data?.events?.[0] || {};
  const competition = data?.header?.competitions?.[0] || event?.competitions?.[0] || data?.competitions?.[0] || {};
  const competitors = competition.competitors || data?.competitors || [];
  const fighters = competitors.slice(0, 2).map(mmaAthlete);
  return {
    fighters: fighters.length === 2 ? fighters : empty.fighters,
    event: event?.shortName || event?.name || data?.header?.season?.displayName || data?.header?.league?.name || fallback.event || "UFC",
    date: competition.date || data?.header?.competitions?.[0]?.date || fallback.date || null,
    state: competition.status?.type?.state || fallback.state || "pre",
    detail: competition.status?.type?.shortDetail || competition.status?.type?.detail || fallback.detail || "",
  };
}

// ───────────────────── Recherche d'équipes (mise en favori) ────────────────────
// Annuaire construit à partir des endpoints /teams d'ESPN (même hôte que les
// scoreboards, donc CORS OK et MÊMES IDs d'équipe → le tri « favori » marche).
// Chargé une seule fois puis mis en cache mémoire.

const TEAM_DIR_LEAGUES = [
  "fifa.world", "uefa.euro", "uefa.champions", "uefa.europa", "uefa.europa.conf",
  "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "tur.1", "por.1", "ned.1", "bel.1", "sco.1",
];

let _teamDirCache = null; // Promise<Team[]>

function extractTeams(data, slug) {
  const out = [];
  const leagues = data?.sports?.[0]?.leagues || [];
  for (const lg of leagues) {
    for (const item of lg.teams || []) {
      const t = item.team || item;
      const logos = t.logos || [];
      const id = String(t.id || "");
      if (!id) continue;
      out.push({
        id,
        name: t.displayName || t.name || t.shortDisplayName || "",
        shortName: t.shortDisplayName || "",
        abbrev: t.abbreviation || "",
        logo: logos[0]?.href || t.logo || null,
        league_slug: slug,
        // L'identité est fournie par l'annuaire officiel ESPN (contrairement
        // au catalogue de secours TheSportsDB) : elle peut recevoir le badge
        // Nexus « certifiée » et être mise en tête des résultats.
        verified: true,
      });
    }
  }
  return out;
}

// Équipes extraites d'un scoreboard (source PROUVÉE CORS + mêmes IDs ESPN que
// home_id/away_id → le tri favori marche). Complète l'endpoint /teams qui, lui,
// n'est pas toujours joignable depuis le navigateur.
function extractTeamsFromScoreboard(data, slug) {
  const out = [];
  for (const ev of data?.events || []) {
    const comp = (ev.competitions || [])[0] || {};
    for (const c of comp.competitors || []) {
      const t = c.team || {};
      const id = String(t.id || "");
      if (!id) continue;
      out.push({
        id,
        name: t.displayName || t.shortDisplayName || t.name || "",
        shortName: t.shortDisplayName || "",
        abbrev: t.abbreviation || "",
        logo: t.logo || t.logos?.[0]?.href || null,
        league_slug: slug,
        verified: true,
      });
    }
  }
  return out;
}

// Plage « saison » YYYYMMDD-YYYYMMDD (−8 mois → +2 mois) pour le scoreboard large.
function _seasonRange() {
  const fmt = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const now = new Date();
  const start = new Date(now); start.setMonth(start.getMonth() - 8);
  const end = new Date(now); end.setMonth(end.getMonth() + 2);
  return `${fmt(start)}-${fmt(end)}`;
}

function loadTeamDirectory() {
  if (_teamDirCache) return _teamDirCache;
  _teamDirCache = (async () => {
    const all = [];
    // Pas de plages « saison » : ESPN les refuse sur plusieurs compétitions et
    // une rafale de 150 appels finissait par faire tomber le Worker en 502.
    for (let index = 0; index < TEAM_DIR_LEAGUES.length; index += 3) {
      const batch = TEAM_DIR_LEAGUES.slice(index, index + 3).map((slug) => fetchSports("soccer-teams", { league: slug }).then((d) => extractTeams(d, slug)));
      all.push(...(await Promise.all(batch)).flat());
    }
    // Dédoublonnage par id (une équipe apparaît dans plusieurs sources/listes).
    const map = new Map();
    for (const t of all) if (t.id && !map.has(t.id)) map.set(t.id, t);
    const list = [...map.values()];
    // Ne PAS mettre en cache un annuaire vide (échec réseau ponctuel) → on
    // pourra réessayer à la prochaine recherche.
    if (!list.length) throw new Error("annuaire vide");
    return list;
  })().catch(() => {
    _teamDirCache = null;
    return [];
  });
  return _teamDirCache;
}

// Minuscule + suppression des accents (« münchen » ≈ « munchen »).
const _DIACRITICS = new RegExp("[\\u0300-\\u036f]", "g");
const _fold = (s) => (s || "").toLowerCase().normalize("NFD").replace(_DIACRITICS, "");

// Certains clubs sont connus sous un sigle, un ancien nom ou une forme courte.
// Une clé canonique permet à un favori issu du catalogue mondial de retrouver
// le même club dans les scoreboards ESPN.
const TEAM_ALIASES = {
  "estac": "troyes", "estac troyes": "troyes", "es troyes ac": "troyes",
  "paris sg": "psg", "paris saint germain": "psg", "olympique lyonnais": "lyon",
};
const TEAM_LEAGUE_HINTS = [
  [/galatasaray|fenerbahce|besiktas|trabzon/, "tur.1"], [/psg|paris|troyes|marseille|lyon|lille|rennes|monaco|lens/, "fra.1"],
  [/real madrid|barcelona|atletico|sevilla|valencia/, "esp.1"], [/arsenal|chelsea|liverpool|manchester|tottenham|newcastle/, "eng.1"],
  [/bayern|dortmund|leipzig|leverkusen/, "ger.1"], [/juventus|milan|inter|napoli|roma|lazio/, "ita.1"],
  [/porto|benfica|sporting/, "por.1"], [/ajax|psv|feyenoord/, "ned.1"], [/celtic|rangers/, "sco.1"],
  [/flamengo|palmeiras|santos|corinthians/, "bra.1"], [/boca|river plate/, "arg.1"], [/al hilal|al nassr|al ittihad/, "sau.1"],
];
const SEARCH_DEFAULT_LEAGUES = ["fra.1", "eng.1", "esp.1", "ita.1", "ger.1", "tur.1", "por.1", "ned.1", "bel.1", "sco.1", "bra.1", "arg.1", "usa.1", "mex.1", "jpn.1", "kor.1"];
const canonicalTeamName = (name) => {
  const folded = _fold(name).replace(/[^a-z0-9]+/g, " ").trim();
  return TEAM_ALIASES[folded] || folded;
};
export const teamFavoriteKey = (name) => `name:${canonicalTeamName(name)}`;

async function searchGlobalTeams(query) {
  const aliases = [...new Set([query, TEAM_ALIASES[canonicalTeamName(query)]].filter(Boolean))];
  const payloads = await Promise.all(aliases.map((term) => fetchSports("team-search", { q: term })));
  const found = new Map();
  for (const payload of payloads) {
    for (const team of payload?.teams || []) {
      const name = team.strTeam || team.strTeamShort || team.strAlternate || "";
      if (!name) continue;
      const key = teamFavoriteKey(name);
      if (!found.has(key)) found.set(key, {
        id: key,
        name,
        shortName: team.strTeamShort || team.strAlternate || "",
        abbrev: "",
        logo: team.strTeamBadge || team.strTeamLogo || null,
        league: team.strLeague || "",
        country: team.strCountry || "",
        global: true,
        verified: false,
      });
    }
  }
  return [...found.values()];
}

// Résout l'ID ESPN EXACT d'une sélection nationale (ou club) à partir de son nom
// officiel (« France », « Türkiye »…), en interrogeant l'annuaire (qui inclut
// fifa.world / uefa.euro). Renvoie null si aucune correspondance exacte → l'appelant
// peut alors se rabattre sur un id de secours. Garantit qu'on ne stocke jamais un
// mauvais id (pas de correspondance approximative ici).
export async function resolveTeamIdByName(names) {
  const wanted = (Array.isArray(names) ? names : [names]).map(_fold);
  const dir = await loadTeamDirectory();
  const hit = dir.find((t) => wanted.includes(_fold(t.name)) || wanted.includes(_fold(t.shortName)));
  return hit ? hit.id : null;
}

// Recherche floue : nom / nom court / ABRÉVIATION (« PSG »), exact > préfixe > sous-chaîne.
export async function searchTeamsFromEspn(query, limit = 24) {
  const q = _fold((query || "").trim());
  if (q.length < 2) return [];
  const hinted = TEAM_LEAGUE_HINTS.filter(([pattern]) => pattern.test(q)).map(([, slug]) => slug);
  const leagues = hinted.length ? hinted : SEARCH_DEFAULT_LEAGUES;
  const chunks = [];
  for (let index = 0; index < leagues.length; index += 3) {
    const batch = leagues.slice(index, index + 3).map((slug) => fetchSports("soccer-teams", { league: slug }).then((data) => extractTeams(data, slug)));
    chunks.push(...(await Promise.all(batch)).flat());
  }
  const dir = chunks;
  const scored = [];
  for (const t of dir) {
    const name = _fold(t.name);
    const short = _fold(t.shortName);
    const abbr = _fold(t.abbrev);
    let score = -1;
    if (abbr === q || name === q || short === q) score = 0;
    else if (name.startsWith(q) || short.startsWith(q)) score = 1;
    else if (name.includes(q) || short.includes(q) || abbr.includes(q)) score = 2;
    if (score >= 0) scored.push([score, t]);
  }
  // Les clubs dont l'identité est certifiée remontent toujours avant les
  // résultats de catalogue, y compris lorsque la correspondance textuelle est
  // légèrement moins précise.
  scored.sort((a, b) => Number(Boolean(b[1].verified)) - Number(Boolean(a[1].verified)) || a[0] - b[0] || a[1].name.localeCompare(b[1].name));
  const espnTeams = scored.map((x) => x[1]);
  return espnTeams.slice(0, limit);
}

// Fiche équipe : la même source que les scores et classements. Le calendrier
// est filtré côté client à partir du scoreboard de saison ; on n'invente donc
// jamais une affiche ou un résultat lorsqu'ESPN ne le fournit pas.
export async function fetchFootballTeamOverview(team) {
  const league = String(team?.league_slug || "");
  const id = String(team?.id || "");
  if (!league || !id || id.startsWith("name:")) return { matches: [], standings: [] };
  const [schedule, fallbackScoreboard, standings, champions] = await Promise.all([
    fetchSports("soccer-team-schedule", { league, event: id }),
    fetchSports("soccer-scoreboard", { league }),
    fetchStandingsFromEspn(league),
    league === "uefa.champions" ? Promise.resolve(null) : fetchSports("soccer-teams", { league: "uefa.champions" }),
  ]);
  const all = normalizeLeague(schedule?.events?.length ? schedule : fallbackScoreboard, league, localizeLeagueName(league));
  const seen = new Set();
  const matches = all.filter((match) => {
    const involved = String(match.home_id) === id || String(match.away_id) === id;
    const key = `${match.id}:${match.date || ""}`;
    if (!involved || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const inChampions = league === "uefa.champions" || extractTeams(champions, "uefa.champions").some((club) => String(club.id) === id);
  return { matches, standings, competitions: inChampions ? [...new Set([league, "uefa.champions"])] : [league] };
}

// ─────────────── Détail d'un match : chronologie des événements ────────────────
// Identique à _espn_map_event_type / _espn_fetch_match_sync du backend, mais
// exécuté dans le navigateur (l'endpoint summary est aussi bloqué depuis Cloud Run).

function mapEventType(text, ev) {
  const t = (text || "").toLowerCase();
  if (ev.ownGoal || t.includes("own goal")) return "own_goal";
  // Penaltys AVANT les cartons : « Penalty - Scored » contient « red » (dans
  // sco-RED) → un but sur penalty s'affichait comme un carton rouge ; « Penalty
  // - Missed » n'était pas non plus reconnu.
  const isPen = !!ev.penaltyKick || t.includes("penalty") || t.includes("penalti") || t.includes("spot kick");
  if (isPen) {
    const missed = t.includes("miss") || t.includes("saved") || t.includes("save") || t.includes("failed") || t.includes("no goal") || t.includes("off target");
    const scored = !!ev.scoringPlay || t.includes("scored") || t.includes("converted") || (t.includes("goal") && !t.includes("no goal"));
    if (scored && !missed) return "penalty_goal";
    if (missed) return "penalty_missed";
    return "penalty";
  }
  if (t.includes("goal")) return "goal";
  if (t.includes("yellow")) return "yellow";
  if (t.includes("red")) return "red";
  if (t.includes("substitution") || t.includes("sub ") || t === "sub") return "sub";
  if (t.includes("var")) return "var";
  if (t.includes("injur")) return "injury";
  return "other";
}

// Récupère et normalise le résumé ESPN (header + keyEvents) d'un match de foot.
// slug = league_slug (ex : "fra.1"), eventId = id du match.
// Statistiques d'équipe (boxscore ESPN). Retourne une liste ordonnée
// [{ key, home, away }] avec des libellés FR/EN gérés côté UI. On ne garde que
// les stats réellement fournies par ESPN (pas de valeurs inventées).
function parseTeamStats(data, sideMap) {
  const teams = data?.boxscore?.teams || [];
  if (teams.length < 2) return [];
  const indexByName = (t) => {
    const m = {};
    for (const s of t?.statistics || []) {
      if (s?.name) m[String(s.name).toLowerCase()] = s.displayValue;
    }
    return m;
  };
  const id0 = String(teams[0]?.team?.id || "");
  const homeFirst = sideMap[id0] === "home";
  const homeStats = indexByName(homeFirst ? teams[0] : teams[1]);
  const awayStats = indexByName(homeFirst ? teams[1] : teams[0]);
  // [clé UI, noms ESPN possibles] — le 1er nom présent gagne.
  const WANT = [
    ["possession", ["possessionpct"]],
    ["shots", ["totalshots"]],
    ["shots_on", ["shotsontarget", "ontargetshots"]],
    ["shots_off", ["shotsoffgoal", "offtargetshots"]],
    ["saves", ["saves", "goalkeepersaves"]],
    ["fouls", ["foulscommitted"]],
    ["offsides", ["offsides"]],
    ["corners", ["woncorners", "cornerkicks"]],
    ["yellow", ["yellowcards"]],
    ["red", ["redcards"]],
    ["passes", ["totalpasses", "accuratepasses"]],
    ["pass_pct", ["passpct", "accuratepassespercentage"]],
  ];
  const pick = (m, names) => {
    for (const n of names) if (m[n] != null) return m[n];
    return null;
  };
  const out = [];
  for (const [key, names] of WANT) {
    const h = pick(homeStats, names);
    const a = pick(awayStats, names);
    if (h == null && a == null) continue;
    out.push({ key, home: h ?? "0", away: a ?? "0" });
  }
  return out;
}

// Compositions ESPN : la place de formation permet de placer réellement les
// titulaires sur le terrain. Les portraits utilisent d'abord la photo fournie,
// puis le CDN ESPN associé à l'identifiant du joueur.
function parseLineups(data) {
  const rosters = data?.rosters || [];
  const side = (s) => {
    const r = rosters.find((x) => x.homeAway === s);
    const players = (r?.roster || [])
      .map((p) => ({
        name: p.athlete?.shortName || p.athlete?.displayName || "",
        number: String(p.jersey ?? p.athlete?.jersey ?? "").trim(),
        position: p.position?.abbreviation || p.position?.name || "",
        starter: !!p.starter,
        formationPlace: Number(p.formationPlace || 0),
        photo: p.athlete?.headshot?.href || p.athlete?.headshot || (p.athlete?.id ? `https://a.espncdn.com/i/headshots/soccer/players/full/${p.athlete.id}.png` : null),
      }))
      .filter((p) => p.name);
    return { players, formation: String(r?.formation || "") };
  };
  const home = side("home");
  const away = side("away");
  if (!home.players.length && !away.players.length) return null;
  return { home: home.players, away: away.players, homeFormation: home.formation, awayFormation: away.formation };
}

export async function fetchMatchDetailsFromEspn(eventId, slug) {
  const empty = { header: {}, events: [], stats: [], lineups: null };
  const id = String(eventId || "").trim();
  const lg = String(slug || "").trim().toLowerCase();
  // Validation stricte (ces valeurs entrent dans l'URL ESPN → anti-injection).
  if (!/^[0-9]{3,20}$/.test(id) || !/^[a-z0-9.\-]{2,30}$/.test(lg)) return empty;

  const data = await fetchSports("soccer-summary", { league: lg, event: id });
  if (!data) return empty;

  // team.id -> "home" / "away"
  const sideMap = {};
  let header = {};
  try {
    const comp = (data.header?.competitions || [])[0] || {};
    const comps = comp.competitors || [];
    for (const c of comps) {
      const tid = String(c.team?.id || c.id || "");
      if (tid) sideMap[tid] = c.homeAway;
    }
    const h = comps.find((x) => x.homeAway === "home") || {};
    const a = comps.find((x) => x.homeAway === "away") || {};
    const st = comp.status || {};
    const stype = st.type || {};
    const logo = (team) => {
      const logos = team?.logos || [];
      return (logos[0]?.href || null) || team?.logo || null;
    };
    header = {
      home: h.team?.displayName || h.team?.shortDisplayName,
      away: a.team?.displayName || a.team?.shortDisplayName,
      home_logo: logo(h.team),
      away_logo: logo(a.team),
      home_score: h.score,
      away_score: a.score,
      state: stype.state,
      clock: st.displayClock || "",
      detail: stype.shortDetail || stype.description || "",
    };
  } catch {
    /* header optionnel */
  }

  // Nom court de préférence (« K. Mbappé »), sinon nom complet.
  const nm = (a) => (a?.shortName || a?.displayName || "").trim();

  const events = [];
  for (const ev of data.keyEvents || []) {
    const typ = ev.type || {};
    const text = typ.text || typ.name || "";
    const teamId = String(ev.team?.id || "");
    const kind = mapEventType(text, ev);

    // Athlètes impliqués : `participants` porte le RÔLE (buteur, passeur,
    // entrant, sortant), `athletesInvolved` est le repli.
    const parts = (ev.participants || [])
      .map((p) => ({ name: nm(p.athlete || p), role: String(p.type || p.role || "").toLowerCase() }))
      .filter((p) => p.name);
    const involved = (ev.athletesInvolved || []).map((a) => nm(a)).filter(Boolean);
    const players = parts.length ? parts.map((p) => p.name) : involved;
    const byRole = (...keys) => (parts.find((p) => keys.some((k) => p.role.includes(k))) || {}).name || null;

    let scorer = null, assist = null, playerIn = null, playerOut = null, player = null;
    if (kind === "goal" || kind === "penalty_goal" || kind === "own_goal") {
      scorer = byRole("scor", "goal") || players[0] || null;
      assist = byRole("assist") || (players[1] && players[1] !== scorer ? players[1] : null);
    } else if (kind === "sub") {
      playerIn = byRole("subbed-in", "sub-in", "sub in", "playerin", "enter", "in");
      playerOut = byRole("subbed-out", "sub-out", "sub out", "playerout", "exit", "out");
      // Repli si aucun rôle : ordre ESPN habituel = [entrant, sortant].
      if (!playerIn && !playerOut) { playerIn = players[0] || null; playerOut = players[1] || null; }
      else {
        if (!playerIn) playerIn = players.find((n) => n !== playerOut) || null;
        if (!playerOut) playerOut = players.find((n) => n !== playerIn) || null;
      }
    } else {
      player = players[0] || null; // cartons, blessures…
    }

    events.push({
      minute: ev.clock?.displayValue || "",
      type: kind,
      side: sideMap[teamId],
      text,
      players,
      scorer, assist, playerIn, playerOut, player,
      penalty: !!ev.penaltyKick,
      own_goal: !!ev.ownGoal,
    });
  }
  let stats = [];
  let lineups = null;
  try { stats = parseTeamStats(data, sideMap); } catch { /* stats optionnelles */ }
  try { lineups = parseLineups(data); } catch { /* compos optionnelles */ }
  return { header, events, stats, lineups };
}
