// ------------------------------------------------------------------
// إعدادات Firebase لتطبيق «شات»
// الصق القيم من لوحة Firebase Console:
// Project Settings -> Your apps -> Web app -> firebaseConfig
// (أو الصقها مباشرة من داخل التطبيق: الإعدادات -> ربط مشروع Firebase)
// ------------------------------------------------------------------
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

const LOCAL_CONFIG_KEY = "chat_firebase_config_v1";

function hasValidFields(cfg) {
  return Boolean(
    cfg &&
    typeof cfg === "object" &&
    typeof cfg.apiKey === "string" &&
    cfg.apiKey.trim().length > 10 &&
    !cfg.apiKey.trim().startsWith("YOUR_") &&
    typeof cfg.projectId === "string" &&
    cfg.projectId.trim().length > 2 &&
    !cfg.projectId.trim().startsWith("YOUR_")
  );
}

export function isConfigFromFile() {
  return hasValidFields(firebaseConfig);
}

export function getSavedLocalFirebaseConfig() {
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return hasValidFields(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig() {
  if (isConfigFromFile()) return firebaseConfig;
  return getSavedLocalFirebaseConfig() || firebaseConfig;
}

export function isFirebaseConfigured() {
  return hasValidFields(getActiveFirebaseConfig());
}

/**
 * يستخرج كائن firebaseConfig بأمان من JSON أو من كود JS المنسوخ من Firebase Console
 */
export function parseFirebaseConfigText(raw = "") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  // Try direct JSON parse first
  try {
    const obj = JSON.parse(trimmed);
    if (hasValidFields(obj)) return normalizeConfig(obj);
  } catch {}

  // Extract object body between first { and last }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  const body = trimmed.slice(start, end + 1);

  // Convert JS object literal keys (unquoted) to valid JSON keys safely
  const keys = [
    "apiKey",
    "authDomain",
    "databaseURL",
    "projectId",
    "storageBucket",
    "messagingSenderId",
    "appId",
    "measurementId"
  ];
  const result = {};
  for (const key of keys) {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = body.match(re);
    if (m && m[1]) result[key] = m[1].trim();
  }

  return hasValidFields(result) ? normalizeConfig(result) : null;
}

function normalizeConfig(obj) {
  const pid = String(obj.projectId || "").trim();
  return {
    apiKey: String(obj.apiKey || "").trim(),
    authDomain: String(obj.authDomain || `${pid}.firebaseapp.com`).trim(),
    projectId: pid,
    storageBucket: String(obj.storageBucket || `${pid}.firebasestorage.app`).trim(),
    messagingSenderId: String(obj.messagingSenderId || "").trim(),
    appId: String(obj.appId || "").trim(),
    ...(obj.databaseURL ? { databaseURL: String(obj.databaseURL).trim() } : {}),
    ...(obj.measurementId ? { measurementId: String(obj.measurementId).trim() } : {})
  };
}

export function saveLocalFirebaseConfig(cfg) {
  if (!hasValidFields(cfg)) return false;
  localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(normalizeConfig(cfg)));
  return true;
}

export function clearLocalFirebaseConfig() {
  localStorage.removeItem(LOCAL_CONFIG_KEY);
}
