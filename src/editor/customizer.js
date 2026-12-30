// Re-theme a template's saturated palette while preserving relative shades.

import { afterPress } from "./after-press.js";
import {
  clamp01,
  COLOR_TOKEN_RE,
  hexToRgba,
  hslToRgb,
  parseColorToken,
  rgbToHex,
  rgbToHsl,
} from "../email/color.js";

const SATURATION_MIN = 0.3;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
// Shift hue by delta and scale saturation/lightness relative to the brand color,
// preserving tint and shade relationships without clipping.
const remapHsl = (hsl, from, to) => {
  const h = (to.h + (hsl.h - from.h) + 360) % 360;
  const s = from.s > 0 ? clamp01(hsl.s * (to.s / from.s)) : hsl.s;
  const offset = hsl.l - from.l;
  const l =
    offset >= 0
      ? clamp01(to.l + (from.l >= 1 ? 0 : offset * ((1 - to.l) / (1 - from.l))))
      : clamp01(to.l + offset * (to.l / from.l));
  return { h, s, l };
};

// Limit replacements to style, SVG, and Outlook VML contexts so hex-like text
// such as order numbers is never modified.
const STYLE_CONTEXT_RE =
  /<style\b[\s\S]*?<\/style>|\b(?:style|bgcolor|color|fillcolor|strokecolor|fill|stroke)\s*=\s*(?:"[^"]*"|'[^']*')/gi;

const rgbKey = ({ r, g, b }) => `${r},${g},${b}`;

const hueDistance = (a, b) => {
  const d = Math.abs(a - b);
  return d > 180 ? 360 - d : d;
};

// Map each color through its nearest hue anchor so brand and accent stay separate.
const buildAnchors = (pairs) =>
  pairs.map(({ from, to }) => ({
    identity: from.toLowerCase() === to.toLowerCase(),
    from: rgbToHsl(hexToRgba(from)),
    to: rgbToHsl(hexToRgba(to)),
  }));

// Keep semantic colors pinned; themedExtra opts muted brand colors into mapping.
const buildOptions = ({ pinned = [], themedExtra = [] } = {}) => ({
  pinned: new Set(pinned.map((c) => rgbKey(hexToRgba(c)))),
  themedExtra: new Set(themedExtra.map((c) => rgbKey(hexToRgba(c)))),
});

const transformToken = (token, anchors, options) => {
  const rgba = parseColorToken(token);
  const key = rgbKey(rgba);
  if (options.pinned.has(key)) return token;
  const hsl = rgbToHsl(rgba);
  if (hsl.s < SATURATION_MIN && !options.themedExtra.has(key)) return token;

  const anchor = anchors.reduce((best, candidate) =>
    hueDistance(hsl.h, candidate.from.h) < hueDistance(hsl.h, best.from.h)
      ? candidate
      : best,
  );
  if (anchor.identity) return token;

  const mapped = hslToRgb(remapHsl(hsl, anchor.from, anchor.to));
  if (token.startsWith("#")) {
    const hex = rgbToHex(mapped);
    return rgba.a < 1
      ? hex +
          Math.round(rgba.a * 255)
            .toString(16)
            .padStart(2, "0")
      : hex;
  }
  return token.toLowerCase().startsWith("rgba")
    ? `rgba(${mapped.r}, ${mapped.g}, ${mapped.b}, ${rgba.a})`
    : `rgb(${mapped.r}, ${mapped.g}, ${mapped.b})`;
};

export const rethemeHtml = (html, pairs, overrides) => {
  const anchors = buildAnchors(pairs);
  const options = buildOptions(overrides);
  return html.replace(STYLE_CONTEXT_RE, (chunk) =>
    chunk.replace(COLOR_TOKEN_RE, (token) =>
      transformToken(token, anchors, options),
    ),
  );
};

export const rethemeCssColor = (color, pairs, overrides) => {
  const match = color.match(COLOR_TOKEN_RE);
  if (!match || match[0] !== color.trim()) return color;
  return transformToken(
    color.trim(),
    buildAnchors(pairs),
    buildOptions(overrides),
  );
};

// A color picker and a hex field that stay in step.
export const createColorInput = ({ label, value, onInput }) => {
  const row = document.createElement("div");
  row.className = "color-row";
  const colorInput = document.createElement("input");
  colorInput.type = "color";
  colorInput.setAttribute("aria-label", `Pick a ${label.toLowerCase()}`);
  const hexInput = document.createElement("input");
  hexInput.type = "text";
  hexInput.spellcheck = false;
  hexInput.maxLength = 7;
  hexInput.setAttribute("aria-label", `${label} hex value`);
  row.append(colorInput, hexInput);

  const error = document.createElement("p");
  error.className = "customize-error";
  error.hidden = true;
  error.textContent = "Enter a 6-digit hex color, like #2563eb.";

  const setError = (isInvalid) => {
    error.hidden = !isInvalid;
    hexInput.classList.toggle("is-invalid", isInvalid);
    hexInput.setAttribute("aria-invalid", String(isInvalid));
  };

  let current;
  const setValue = (hex) => {
    current = hex;
    colorInput.value = hex;
    hexInput.value = hex;
    setError(false);
  };
  setValue(value);

  colorInput.addEventListener("input", () => {
    setValue(colorInput.value);
    onInput(current);
  });

  const normalize = (raw) => raw.trim().replace(/^#?([0-9a-f]{6})$/i, "#$1");

  hexInput.addEventListener("input", () => {
    const next = normalize(hexInput.value);
    if (!HEX_COLOR_RE.test(next)) {
      setError(hexInput.value.trim().length > 0);
      return;
    }
    setError(false);
    // Clearing the field and putting the same color back is not a change.
    if (next.toLowerCase() === current.toLowerCase()) return;
    current = next;
    colorInput.value = next;
    onInput(current);
  });

  // Restore the last good value if the field is left in an invalid state. The error goes
  // then too, which moves everything below it up, so that waits for the press to end.
  hexInput.addEventListener("blur", () =>
    afterPress(() => {
      if (document.activeElement === hexInput) return;
      if (!HEX_COLOR_RE.test(normalize(hexInput.value))) setValue(current);
    }),
  );

  return { row, error, setValue, focus: () => hexInput.focus() };
};

// A field's label, with a Reset button. It is there once the field is changed, and shows
// while someone points at the field or is in it.
export const createFieldHead = ({ tag = "p", label, onReset }) => {
  const head = document.createElement("div");
  head.className = "field-head";
  const text = document.createElement(tag);
  text.className = "field-label";
  text.textContent = label;

  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "text-button reset-button";
  reset.textContent = "Reset";
  reset.setAttribute("aria-label", `Reset ${label.toLowerCase()}`);
  reset.hidden = true;
  reset.addEventListener("click", (event) => {
    // The button is about to hide, so a keyboard user would lose their place.
    onReset({ isKeyboard: event.detail === 0 });
  });

  head.append(text, reset);
  return { head, text, reset };
};

// Shows a field for each color of the email. onInput gets each new color.
export const initCustomizer = ({ colors, onInput }) => {
  const container = document.getElementById("brand-colors");
  const isChanged = ({ from, to }) => from.toLowerCase() !== to.toLowerCase();

  const fields = colors.map((color) => {
    const setColor = (value, { name = "change", key } = {}) => {
      onInput(color, value, { name: `${color.label.toLowerCase()} ${name}`, key });
      reset.hidden = !isChanged(color);
    };
    const input = createColorInput({
      label: color.label,
      value: color.to,
      onInput: (value) => setColor(value, { key: color.label }),
    });
    const { head, reset } = createFieldHead({
      label: color.label,
      onReset: ({ isKeyboard }) => {
        input.setValue(color.from);
        setColor(color.from, { name: "reset" });
        if (isKeyboard) input.focus();
      },
    });

    const section = document.createElement("div");
    section.className = "field is-color";
    section.append(head, input.row, input.error);
    container.append(section);
    reset.hidden = !isChanged(color);
    return {
      refresh: () => {
        input.setValue(color.to);
        reset.hidden = !isChanged(color);
      },
    };
  });
  container.hidden = !colors.length;

  return {
    // Shows the current colors after an undo or a reset changed them.
    refresh: () => fields.forEach((field) => field.refresh()),
  };
};
