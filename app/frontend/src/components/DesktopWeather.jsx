import useWeatherLocation from "@/hooks/useWeatherLocation";
import { useEffect, useState } from "react";
import axios from "axios";
import { API } from "@/App";

const REFRESH_MS = 10 * 60 * 1000;
const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";

const weatherLabel = (code) => ({
  0: "Ciel dégagé", 1: "Peu nuageux", 2: "Partiellement nuageux", 3: "Couvert",
  45: "Brouillard", 48: "Brouillard givrant", 51: "Bruine légère", 53: "Bruine",
  55: "Forte bruine", 61: "Pluie faible", 63: "Pluie", 65: "Forte pluie",
  71: "Neige faible", 73: "Neige", 75: "Forte neige", 80: "Averses",
  81: "Averses", 82: "Fortes averses", 95: "Orage", 96: "Orage avec grêle", 99: "Orage avec grêle",
}[code] || "Météo actuelle");

const weatherCondition = (code) => {
  if (code === 0) return "clear";
  if ([1, 2].includes(code)) return "partly";
  if (code === 3) return "cloudy";
  if ([45, 48].includes(code)) return "fog";
  if ([51, 53, 55].includes(code)) return "drizzle";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([95, 96, 99].includes(code)) return "storm";
  return "rain";
};

const normalizeWeather = (payload, location) => {
  const value = payload?.weather || payload;
  if (value?.temp != null) return value;
  const current = value?.current || value;
  const temp = current?.temperature_2m ?? current?.temperature;
  if (temp == null) return null;
  const code = Number(current?.weather_code ?? current?.weathercode);
  return {
    temp: Math.round(Number(temp)),
    feels_like: current?.apparent_temperature != null ? Math.round(Number(current.apparent_temperature)) : null,
    humidity: current?.relative_humidity_2m ?? null,
    cond: weatherCondition(code),
    label: weatherLabel(code),
    is_day: current?.is_day !== 0,
    location: location || "Ma position",
  };
};

const weatherIcon = (condition, isDay) => {
  if (!isDay && ["clear", "partly"].includes(condition)) return "dark_mode";
  return {
    clear: "sunny",
    partly: "partly_cloudy_day",
    cloudy: "cloud",
    fog: "foggy",
    drizzle: "rainy_light",
    rain: "rainy",
    snow: "weather_snowy",
    storm: "thunderstorm",
  }[condition] || "partly_cloudy_day";
};

export default function DesktopWeather({ user }) {
  const [weather, setWeather] = useState(null);
  const { location: { lat, lon, city }, ready, refresh } = useWeatherLocation(user?.id);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    const load = async () => {
      try {
        const res = await axios.get(`${API}/weather`, { params: { lat, lon } });
        const normalized = normalizeWeather(res.data);
        if (normalized) { if (active) setWeather(normalized); return; }
      } catch {
        // Le backend n'est pas requis pour la météo : on poursuit avec Open-Meteo.
      }
      try {
        const res = await axios.get(OPEN_METEO, {
          params: {
            latitude: lat,
            longitude: lon,
            current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day",
            timezone: "auto",
          },
        });
        if (active) setWeather(normalizeWeather(res.data));
      } catch {
        if (active) setWeather(null);
      }
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [lat, lon, ready]);

  const iconColor = weather?.is_day ? "#fbbf24" : "#93c5fd";
  return (
    <section className="rounded-2xl p-5" style={{ background: "#0a0a0a", border: "1px solid rgba(255,255,255,0.1)" }}>
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-headline font-bold text-lg tracking-tight" style={{ color: "#dae2fd" }}>Météo</h2>
        <button type="button" onClick={refresh} aria-label="Actualiser ma position" title="Actualiser ma position" className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10"><span className="material-symbols-outlined text-base" aria-hidden="true">my_location</span></button>
        <span className="material-symbols-outlined" style={{ color: iconColor, fontSize: 20 }}>{weatherIcon(weather?.cond, weather?.is_day)}</span>
      </div>
      {weather ? (
        <div className="flex items-center gap-4">
          <span className="font-extralight leading-none" style={{ color: "#f4f8ff", fontSize: 44 }}>
            {weather.temp != null ? weather.temp : "--"}°
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate" style={{ color: "#dae2fd" }}>{city || "Ma position"}</p>
            <p className="text-[11px] truncate" style={{ color: "#8b96a8" }}>
              {weather.label}{weather.feels_like != null && ` · ressenti ${weather.feels_like}°`}{weather.humidity != null && ` · ${weather.humidity}%`}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs" style={{ color: "#859397" }}>
          Mise à jour de la météo…
        </p>
      )}
      {weather && <a className="mt-3 inline-block text-xs text-zinc-400 hover:underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Données météo · Open-Meteo</a>}
    </section>
  );
}
