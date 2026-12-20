import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "@/App";
import { toast } from "sonner";

export const widgets = {
  outings: "Sorties", trends: "Tendances", sports: "Scores en direct", weather: "Météo",
  finance: "Marchés / Crypto", screentime: "Mon activité", profile_views: "Visites du profil",
  ai_analytics: "Analyses IA", astro_lifestyle: "Astro",
};
export const sports = {
  football: "Football", mma: "MMA / UFC", wwe: "WWE", nba: "NBA", f1: "Formule 1",
  tennis: "Tennis ATP / WTA", rugby: "Rugby", nhl: "NHL", nfl: "NFL",
};

export function ordered(saved, catalog) {
  return [...new Set([...(Array.isArray(saved) ? saved.filter((key) => Object.hasOwn(catalog, key)) : []), ...Object.keys(catalog)])];
}

function readCache(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

export function useWidgetPreferences(user) {
  const key = "nexus-widget-preferences:" + user.id;
  const [state, setState] = useState(() => ({ ...user.widget_stack_config, ...readCache(key) }));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    function load() {
      axios.get(API + "/users/me/widget-stack", { signal: controller.signal }).then(({ data }) => {
        if (controller.signal.aborted) return;
        setState(data);
        try { localStorage.setItem(key, JSON.stringify(data)); } catch {}
      }).catch(() => {});
    }
    load();
    window.addEventListener("focus", load);
    return () => { controller.abort(); window.removeEventListener("focus", load); };
  }, [key]);
  async function save(patch) {
    if (saving) return;
    setSaving(true);
    try {
      const { data } = await axios.put(API + "/users/me/widget-stack", patch);
      setState(data);
      try { localStorage.setItem(key, JSON.stringify(data)); } catch {}
    } catch {
      toast.error("Impossible de synchroniser les widgets.");
      throw new Error("Widget preferences unavailable");
    } finally { setSaving(false); }
  }
  const legacyOrder = Array.isArray(state.order) ? state.order : [];
  const widgetOrder = ordered(state.widget_order || legacyOrder.map((id) => Object.hasOwn(sports, id) ? "sports" : id), widgets);
  const sportOrder = ordered(state.sports_order || legacyOrder.filter((id) => Object.hasOwn(sports, id)), sports);
  const widgetsHidden = state.widgets_hidden || [];
  const sportsHidden = state.sports_hidden || [
    ...(user.show_sports === false ? ["football"] : []), ...(user.show_mma === false ? ["mma"] : []),
  ];
  return { state, save, saving, widgetOrder, sportOrder, widgetsHidden, sportsHidden };
}
