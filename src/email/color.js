// Shared color primitives; hue is always expressed in degrees.

export const clamp01 = (value) => Math.min(1, Math.max(0, value));

export const hexToRgba = (hex) => {
  let digits = hex.slice(1);
  if (digits.length <= 4) {
    digits = [...digits].map((char) => char + char).join("");
  }
  const int = parseInt(digits.slice(0, 6), 16);
  return {
    r: (int >> 16) & 255,
    g: (int >> 8) & 255,
    b: int & 255,
    a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
  };
};

const NAMED_COLORS = { white: "#ffffff", black: "#000000" };
const HEX_TOKEN =
  "#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-f])";
const RGB_TOKEN =
  "rgba?\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*(?:,\\s*(?:\\d*\\.)?\\d+\\s*)?\\)";
export const COLOR_TOKEN_RE = new RegExp(`${HEX_TOKEN}|${RGB_TOKEN}`, "gi");

export const parseColorToken = (token) => {
  if (token.startsWith("#")) return hexToRgba(token);
  const numbers = token.match(/[\d.]+/g).map(Number);
  return { r: numbers[0], g: numbers[1], b: numbers[2], a: numbers[3] ?? 1 };
};

// The first color in a CSS value, or null for values such as "transparent".
export const parseColor = (value) => {
  const token =
    NAMED_COLORS[value.trim().toLowerCase()] ?? value.match(COLOR_TOKEN_RE)?.[0];
  return token ? parseColorToken(token) : null;
};

export const rgbToHex = ({ r, g, b }) =>
  "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

export const rgbToHsl = ({ r, g, b }) => {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) return { h: 0, s: 0, l };

  const s = delta / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === red) h = ((green - blue) / delta) % 6;
  else if (max === green) h = (blue - red) / delta + 2;
  else h = (red - green) / delta + 4;
  h = (h * 60 + 360) % 360;

  return { h, s: clamp01(s), l };
};

export const hslToRgb = ({ h, s, l }) => {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - chroma / 2;
  const sextant = Math.floor(h / 60) % 6;
  const [red, green, blue] = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][sextant];

  return {
    r: Math.round((red + m) * 255),
    g: Math.round((green + m) * 255),
    b: Math.round((blue + m) * 255),
  };
};

// WCAG relative luminance.
export const relativeLuminance = ({ r, g, b }) => {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

export const contrastOf = (a, b) => {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

// Below this luminance, white is easier to read on a color than black.
export const isDarkColor = (color) => relativeLuminance(color) < 0.179;

// The color that shows when one that can be see-through is on top of another.
export const blend = (top, below) => {
  const mix = (channel) => Math.round(top[channel] * top.a + below[channel] * (1 - top.a));
  return { r: mix("r"), g: mix("g"), b: mix("b"), a: 1 };
};
