export const CARD_METRICS = Object.freeze({
  showKills: "avgKills", showKd: "K/D", showKr: "K/R", showAdr: "ADR", showHs: "HS%",
  showWinrate: "winrate", showElo: "ELO", showAura: "Aura Rating"
});

export const DEFAULTS = Object.freeze({
  enabled: true, language: "en", nickname: "",
  appearance: true, cleanUi: false, glass: true, panelBlur: 5, blur: 2, darkness: 30, transparency: 65, accent: "#E99BB8", radius: 10,
  wallpaper: 0, builtinWallpaper: true, sidebar: true, statistics: true, rating: true, borealis: true, intensity: 65,
  animations: true, predict: true, rival: true, mvp: true, form: true, forecast: true, records: true, recordNotifications: false,
  ...Object.fromEntries(Object.keys(CARD_METRICS).map(key => [key, true]))
});

export const ranges = Object.freeze({ blur: 30, panelBlur: 20, darkness: 90, transparency: 100, radius: 24, intensity: 100 });
export const THEME_KEYS = ["appearance", "sidebar", "blur", "darkness", "transparency", "accent", "radius", "glass", "panelBlur"];
export const WALLPAPER_ASSET = "assets/sakura.webp";
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const IMAGE_LIMIT = 8 * 1024 * 1024;

export function sanitize(input = {}) {
  const output = { ...DEFAULTS };
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    if (typeof fallback === "boolean" && typeof input[key] === "boolean") output[key] = input[key];
    if (key in ranges && Number.isFinite(input[key])) {
      output[key] = Math.max(0, Math.min(ranges[key], Math.round(input[key])));
    }
  }
  if (["ru", "en"].includes(input.language)) output.language = input.language;
  if (typeof input.nickname === "string") output.nickname = input.nickname.trim().slice(0, 32);
  if (typeof input.accent === "string" && /^#[a-f\d]{6}$/i.test(input.accent)) output.accent = input.accent;
  if (Number.isSafeInteger(input.wallpaper) && input.wallpaper > 0) output.wallpaper = input.wallpaper;
  return output;
}

export function pickTheme(settings) {
  return Object.fromEntries(THEME_KEYS.map(key => [key, settings[key]]));
}

export function imageMime(bytes) {
  const starts = (...values) => values.every((value, i) => bytes[i] === value);
  if (starts(255, 216, 255)) return "image/jpeg";
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export function decodeImage(value) {
  if (typeof value !== "string" || value.length > Math.ceil(IMAGE_LIMIT / 3) * 4 + 32) throw new Error("image");
  const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,/.exec(value);
  if (!match) throw new Error("image");
  const binary = atob(value.slice(match[0].length));
  if (!binary.length || binary.length > IMAGE_LIMIT) throw new Error("image");
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (imageMime(bytes) !== match[1]) throw new Error("image");
  return new Blob([bytes], { type: match[1] });
}

export function encodeImage(blob) {
  if (!blob) return Promise.resolve(null);
  return blob.arrayBuffer().then(buffer => {
    const bytes = new Uint8Array(buffer);
    let base64;
    if (typeof bytes.toBase64 === "function") base64 = bytes.toBase64();
    else {
      const parts = [];
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
      }
      base64 = btoa(parts.join(""));
    }
    return "data:" + blob.type + ";base64," + base64;
  });
}
