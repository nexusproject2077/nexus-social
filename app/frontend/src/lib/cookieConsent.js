import { useSyncExternalStore } from "react";

export const COOKIE_CONSENT_EVENT = "nexus-cookie-consent-changed";
export const COOKIE_CONSENT_VERSION = "2026-12-13";
const KEY = "nexus_cookie_consent";
const API = (process.env.REACT_APP_BACKEND_URL || "https://nexus-social-api-ts.merickoken54.workers.dev").replace(/\/+$/, "") + "/api";
let record;
let expiryTimer;

export function getCookieConsent() {
  if (record === undefined) {
    try { record = JSON.parse(localStorage.getItem(KEY)); } catch { record = null; }
  }
  return record?.version === COOKIE_CONSENT_VERSION && typeof record.purposes?.analytics === "boolean" && typeof record.purposes?.ads === "boolean" && Date.parse(record.expires_at) > Date.now() ? record : null;
}

function notify(value) {
  applyCookieConsent(value);
  window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_EVENT, {detail:value}));
}

function subscribe(callback) {
  const sync = (event) => {
    if (event.key !== KEY && event.key !== null) return;
    record = undefined;
    notify(getCookieConsent());
  };
  window.addEventListener(COOKIE_CONSENT_EVENT, callback);
  window.addEventListener("storage", sync);
  return () => {window.removeEventListener(COOKIE_CONSENT_EVENT,callback);window.removeEventListener("storage",sync);};
}

export function useCookieConsent() {
  return useSyncExternalStore(subscribe,getCookieConsent);
}

export function applyCookieConsent(value) {
  clearTimeout(expiryTimer);
  if (value) expiryTimer = setTimeout(() => notify(getCookieConsent()), Math.min(2147483647, Math.max(1, Date.parse(value.expires_at)-Date.now()+1)));
  const tracker = window.posthog;
  if (!value?.purposes.analytics) {
    if (window.__nexusPostHogStarted) tracker?.opt_out_capturing?.();
    return;
  }
  if (!tracker) return;
  if (window.__nexusPostHogStarted) tracker.opt_in_capturing?.();
  else {
    window.__nexusPostHogStarted = true;
    tracker.init("phc_yJW1VjHGGwmCbbrtczfqqNxgBDbhlhOWcdzcIJEOTFE",{api_host:"https://us.i.posthog.com",person_profiles:"identified_only",autocapture:false,capture_pageview:true,disable_session_recording:true});
  }
}

export async function setCookieConsent(choice, selected = {}) {
  const previous = getCookieConsent();
  const now = new Date();
  const next = {
    id:crypto.randomUUID(), choice, version:COOKIE_CONSENT_VERSION,
    purposes:{essential:true,analytics:choice==="accepted" || choice==="customized" && selected.analytics===true,ads:choice==="accepted" || choice==="customized" && selected.ads===true},
    expires_at:new Date(+now+183*86400000).toISOString(), pending:true,
  };
  persist(next);
  notify(next);
  try { await syncConsent(next); } finally {
    if (previous?.purposes.ads && !next.purposes.ads && document.querySelector("script[data-adsbygoogle]")) window.location.reload();
  }
  return next;
}

function persist(next) {
  record = next;
  try {localStorage.setItem(KEY,JSON.stringify(next));localStorage.removeItem("cookie_consent");} catch {}
}

export async function syncConsent(value = getCookieConsent()) {
  if (!value?.pending) return;
  const response = await fetch(API+"/privacy/cookie-consent",{
    method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({consent_id:value.id,choice:value.choice,policy_version:value.version,purposes:value.purposes}),
    signal:AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error("Preuve indisponible");
  if (getCookieConsent()?.id === value.id) persist({...value,pending:false});
}
