import { useCallback, useSyncExternalStore } from "react";

const troyes = { lat: 48.30, lon: 4.07, city: "Troyes" };
const saved = new Map();
const pending = new Map();
const eventName = "nexus-weather-location";

function read(key) {
  if (!saved.has(key)) {
    let value;
    try { value = JSON.parse(localStorage.getItem(key)); } catch {}
    const granted = value?.status === "granted" && Number.isFinite(value.lat) && Number.isFinite(value.lon);
    saved.set(key, granted || value?.status === "denied" ? value : null);
  }
  return saved.get(key);
}

function write(key, value) {
  const preference = { ...value, updatedAt: Date.now() };
  saved.set(key, preference);
  try { localStorage.setItem(key, JSON.stringify(preference)); } catch {}
  window.dispatchEvent(new Event(eventName));
}

async function findCity(lat, lon) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const params = new URLSearchParams({
      latitude: lat.toFixed(2), longitude: lon.toFixed(2), localityLanguage: "fr",
    });
    const response = await fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?" + params, { signal: controller.signal });
    if (response.ok) {
      const result = await response.json();
      return result.city || result.locality;
    }
  } catch {
    // The forecast stays available without a city label.
  } finally {
    clearTimeout(timeout);
  }
}

function requestPosition(key) {
  if (pending.has(key)) return pending.get(key);
  const task = new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 8000, maximumAge: 0 });
  }).then(async ({ coords }) => {
    const value = { status: "granted", lat: coords.latitude, lon: coords.longitude };
    write(key, value);
    const city = await findCity(value.lat, value.lon);
    if (city) write(key, { ...value, city });
  }, () => write(key, { status: "denied" })).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

function subscribe(notify) {
  window.addEventListener(eventName, notify);
  return () => window.removeEventListener(eventName, notify);
}

export default function useWeatherLocation(userId) {
  const key = "nexus_weather_geo_pref_" + (userId || "guest");
  const preference = useSyncExternalStore(subscribe, () => read(key));
  const refresh = useCallback(() => requestPosition(key), [key]);
  return { location: preference?.status === "granted" ? preference : troyes, ready: true, refresh };
}
