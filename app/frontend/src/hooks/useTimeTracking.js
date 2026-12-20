import { getCookieConsent, useCookieConsent } from "@/lib/cookieConsent";
import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { API } from "@/App";
import { isPrivacyStrict, onPrivacyStrictChange } from "@/lib/privacyStrict";

/**
 * Hook pour tracker le temps passé sur l'application
 * Enregistre automatiquement les sessions et envoie les stats au backend.
 *
 * Respecte le Mode Confidentialité stricte : quand il est actif, AUCUNE session
 * n'est démarrée ni envoyée (analytics de temps d'écran = non essentiel). Le
 * suivi s'arrête/reprend immédiatement au basculement de l'interrupteur.
 */
export function useTimeTracking(user) {
  const analytics = useCookieConsent()?.purposes.analytics === true;
  const startTimeRef = useRef(null);
  const lastActivityRef = useRef(Date.now());
  const sessionIdRef = useRef(null);
  const intervalIdRef = useRef(null);
  const [strict, setStrict] = useState(isPrivacyStrict());

  // Réagit en direct à l'activation/désactivation du mode strict.
  useEffect(() => onPrivacyStrictChange(setStrict), []);

  useEffect(() => {
    if (!user || strict || !analytics) return;

    // Démarrer une nouvelle session
    const controller = new AbortController();
    const startSession = async () => {
      if (controller.signal.aborted || !getCookieConsent()?.purposes.analytics) return;
      try {
        const response = await axios.post(`${API}/users/me/sessions/start`, null, {signal:controller.signal});
        if (controller.signal.aborted) return;
        sessionIdRef.current = response.data.session_id;
        startTimeRef.current = Date.now();
        console.log("📊 Session démarrée:", sessionIdRef.current);
      } catch (error) {
        console.error("Erreur démarrage session:", error);
      }
    };

    // Mettre à jour l'activité
    const updateActivity = async () => {
      if (!getCookieConsent()?.purposes.analytics || !sessionIdRef.current) return;

      const now = Date.now();
      const timeSinceLastActivity = now - lastActivityRef.current;

      // Si plus de 5 minutes d'inactivité, terminer la session
      if (timeSinceLastActivity > 5 * 60 * 1000) {
        await endSession();
        await startSession();
        return;
      }

      // Envoyer un ping toutes les 30 secondes
      try {
        await axios.post(`${API}/users/me/sessions/${sessionIdRef.current}/ping`);
      } catch (error) {
        console.error("Erreur ping session:", error);
      }
    };

    // Terminer la session
    const endSession = async () => {
      if (!sessionIdRef.current || !startTimeRef.current) return;

      const duration = Math.floor((Date.now() - startTimeRef.current) / 1000 / 60); // en minutes

      try {
        await axios.post(`${API}/users/me/sessions/${sessionIdRef.current}/end`, {
          duration,
        });
        console.log("📊 Session terminée:", duration, "minutes");
      } catch (error) {
        console.error("Erreur fin session:", error);
      }

      sessionIdRef.current = null;
      startTimeRef.current = null;
    };

    // Détecter l'activité utilisateur
    const handleActivity = () => {
      lastActivityRef.current = Date.now();
    };

    // Events pour détecter l'activité
    const events = ["mousedown", "keydown", "scroll", "touchstart", "click"];
    events.forEach((event) => {
      window.addEventListener(event, handleActivity);
    });

    // Démarrer la session
    startSession();

    // Ping toutes les 30 secondes
    intervalIdRef.current = setInterval(updateActivity, 30000);

    // Cleanup
    return () => {
      controller.abort();
      events.forEach((event) => {
        window.removeEventListener(event, handleActivity);
      });

      if (intervalIdRef.current) {
        clearInterval(intervalIdRef.current);
      }

      if (getCookieConsent()?.purposes.analytics) endSession();
      else {sessionIdRef.current=null;startTimeRef.current=null;}
    };
  }, [user, strict, analytics]);

  // Gérer la fermeture de l'onglet/navigateur
  useEffect(() => {
    if (!user || strict || !analytics) return;

    const handleBeforeUnload = async () => {
      if (getCookieConsent()?.purposes.analytics && sessionIdRef.current && startTimeRef.current) {
        const duration = Math.floor((Date.now() - startTimeRef.current) / 1000 / 60);
        
        // Utiliser sendBeacon pour envoyer les données même si la page se ferme
        navigator.sendBeacon(
          `${API}/users/me/sessions/${sessionIdRef.current}/end`,
          JSON.stringify({ duration })
        );
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [user, strict, analytics]);
}
