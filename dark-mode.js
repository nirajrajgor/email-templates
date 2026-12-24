// Approximate common dark-mode transformations for visual stress testing.

import { hslToRgb, parseColor, relativeLuminance, rgbToHsl } from "./color.js";

const ATTR = "data-dark-sim-original";

const LIGHT_BG_LUMINANCE = 0.62;
const DARK_TEXT_LUMINANCE = 0.38;
const INVERT_FLOOR = 0.05;
const INVERT_RANGE = 0.9;

const toCss = ({ r, g, b }, a) =>
  a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`;

// Ends are compressed: clients land white on dark grey, not pure black.
const darkenSurface = (hsl) => ({ ...hsl, l: 0.06 + (1 - hsl.l) * 0.3 });
const lightenInk = (hsl) => ({ ...hsl, l: 0.95 - hsl.l * 0.3 });

const invertChannel = (value) =>
  Math.round(255 * (INVERT_FLOOR + (1 - value / 255) * INVERT_RANGE));

const invertRgb = ({ r, g, b }) => ({
  r: invertChannel(r),
  g: invertChannel(g),
  b: invertChannel(b),
});

const remap = (color, role, mode) => {
  if (mode === "full") return invertRgb(color);

  const hsl = rgbToHsl(color);
  const luminance = relativeLuminance(color);
  if (role === "background") {
    return luminance >= LIGHT_BG_LUMINANCE
      ? hslToRgb(darkenSurface(hsl))
      : null;
  }
  return luminance <= DARK_TEXT_LUMINANCE
    ? hslToRgb(lightenInk(hsl))
    : null;
};

// The browser can paint a new email once before a script can reach it. Until
// the simulation is applied, only the frame's own dark background shows.
// Opacity hides the email without taking the keyboard focus from it.
const HOLD_ATTR = "data-dark-sim-hold";
const HOLD_STYLE = `<style ${HOLD_ATTR}>html,body{background:none!important}body{opacity:0!important}</style>`;
export const hideUntilSimulated = (html) =>
  html.replace(/<head\b[^>]*>/i, (head) => head + HOLD_STYLE);

const applyProperty = (element, property, computed, role, mode) => {
  const color = parseColor(computed);
  if (!color?.a) return;

  const next = remap(color, role, mode);
  if (!next) return;

  if (!element.hasAttribute(ATTR)) {
    element.setAttribute(ATTR, element.getAttribute("style") ?? "");
  }
  element.style[property] = toCss(next, color.a);
};

export const applyDarkSimulation = (doc, mode) => {
  if (!doc?.body) return;
  doc.querySelector(`[${HOLD_ATTR}]`)?.remove();
  clearDarkSimulation(doc);
  if (!mode) return;

  // Clients never repaint imagery.
  const elements = [
    doc.documentElement,
    doc.body,
    ...doc.body.querySelectorAll("*"),
  ].filter((element) => element.tagName !== "IMG");

  // Read every color before writing any: `color` and `borderColor` inherit, so
  // reading after a parent was written would remap its new value a second time.
  const readings = elements.map((element) => {
    const computed = getComputedStyle(element);
    return {
      element,
      backgroundColor: computed.backgroundColor,
      color: computed.color,
      borderColor: computed.borderColor,
    };
  });

  readings.forEach(({ element, backgroundColor, color, borderColor }) => {
    applyProperty(element, "backgroundColor", backgroundColor, "background", mode);
    applyProperty(element, "color", color, "text", mode);
    applyProperty(element, "borderColor", borderColor, "text", mode);
  });
};

const clearDarkSimulation = (doc) => {
  doc.querySelectorAll(`[${ATTR}]`).forEach((element) => {
    element.setAttribute("style", element.getAttribute(ATTR));
    element.removeAttribute(ATTR);
  });
};
