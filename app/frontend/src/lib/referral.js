const KEY = "nexus_referral_code";
const LEGACY_KEY = "nexus_ref";
const DEVICE_KEY = "nexus_referral_device";

function clean(value) {
  const code = String(value || "").trim().toLowerCase().replace(/^@/, "");
  return /^[a-z0-9_]{2,40}$/.test(code) ? code : undefined;
}

export function captureReferral(search = window.location.search) {
  const code = clean(new URLSearchParams(search).get("ref"));
  if (code) {
    try { localStorage.setItem(KEY, code); } catch { /* storage disabled */ }
  }
  return code;
}

export function referralPayload() {
  let ref = captureReferral();
  let referral_device;
  try {
    ref ||= clean(localStorage.getItem(KEY)) || clean(localStorage.getItem(LEGACY_KEY));
    referral_device = localStorage.getItem(DEVICE_KEY) || crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, referral_device);
  } catch { /* device marker is optional */ }
  return { ref, referral_device };
}

export function clearReferral() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LEGACY_KEY);
  } catch { /* storage disabled */ }
}
