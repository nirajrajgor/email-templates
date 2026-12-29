// Finds the texts and the logos that a change made hard to read, such as a dark brand
// color or a dark logo on a dark background.
//
// The email is compared with its file, so an email that nobody changed has none.

import {
  blend,
  COLOR_TOKEN_RE,
  contrastOf,
  hslToRgb,
  isDarkColor,
  parseColor,
  parseColorToken,
  rgbToHex,
  rgbToHsl,
} from "./color.js";
import {
  ancestorsOf,
  decodeEntities,
  findTexts,
  getAttribute,
  getStyle,
  isHidden,
  markColorOf,
  sourceTag,
} from "./email-edits.js";
import { isSampleLogo } from "./new-logo.js";

// Below this contrast, words nearly disappear. White on orange is just above it.
const MIN_CONTRAST = 2.5;
// What a new color has to reach, which is the usual rule for text.
const GOOD_CONTRAST = 4.5;
// A text that was as faint in the file, or nearly, is not the work of a change.
const MIN_DROP = 0.85;
// A logo is hard to read when this much of its width or height disappears.
const MAX_LOST = 0.5;
// Less color than this is a gray.
const GRAY_SATURATION = 0.12;
const DARK_TEXT = "#1f1f1f";
const WHITE = { r: 255, g: 255, b: 255, a: 1 };

const isGradient = (value) => /gradient\(/i.test(value);

// How many colors stand for a gradient, from its start to its end.
const SAMPLES = 21;
const STOP_RE = new RegExp(`(${COLOR_TOKEN_RE.source})\\s*(-?[\\d.]+%)?`, "gi");

const mix = (from, to, share) =>
  Object.fromEntries(
    Object.keys(from).map((channel) => [
      channel,
      from[channel] + (to[channel] - from[channel]) * share,
    ]),
  );

const sampleGradient = (gradient) => {
  const stops = [...gradient.matchAll(STOP_RE)].map(([, token, at], index, { length }) => ({
    color: parseColorToken(token),
    at: at ? parseFloat(at) / 100 : index / Math.max(1, length - 1),
  }));
  if (!stops.length) return [];
  return Array.from({ length: SAMPLES }, (_, index) => {
    const at = index / (SAMPLES - 1);
    const next = stops.findIndex((stop) => stop.at >= at);
    if (next === 0) return stops[0].color;
    if (next < 0) return stops.at(-1).color;
    const [from, to] = [stops[next - 1], stops[next]];
    return mix(from.color, to.color, (at - from.at) / (to.at - from.at));
  });
};

// The colors behind an element: one, or the samples of a gradient. A picture has none
// that can be known here.
const findBackdrops = (doc, node) => {
  const layers = [];
  for (const item of ancestorsOf(doc, node)) {
    const tag = sourceTag(doc, item);
    const values = [
      getStyle(tag, "background-image"),
      getStyle(tag, "background"),
      getStyle(tag, "background-color"),
      getAttribute(tag, "bgcolor"),
    ].filter(Boolean);
    if (values.some((value) => /url\(/i.test(value)) || getAttribute(tag, "background")) return [];
    const gradient = values.find(isGradient);
    if (gradient) layers.unshift(sampleGradient(gradient));
    const color = values
      .filter((value) => !isGradient(value))
      .map(parseColor)
      .find((value) => value?.a > 0);
    if (color) layers.unshift([color]);
    if (layers.some((colors) => colors.length && colors.every(({ a }) => a === 1))) break;
  }
  return layers
    .filter((colors) => colors.length)
    .reduce(
      (below, colors) =>
        Array.from({ length: Math.max(below.length, colors.length) }, (_, index) =>
          blend(colors[index] ?? colors[0], below[index] ?? below[0]),
        ),
      [WHITE],
    );
};

const readColor = (doc, node) => {
  const owner = ancestorsOf(doc, node).find((item) =>
    parseColor(getStyle(sourceTag(doc, item), "color") ?? ""),
  );
  const color = owner ? parseColor(getStyle(sourceTag(doc, owner), "color")) : parseColor("black");
  const opacity = ancestorsOf(doc, node)
    .map((item) => getStyle(sourceTag(doc, item), "opacity"))
    .reduce((product, value) => product * (value === null ? 1 : Number(value)), 1);
  return { owner, color: { ...color, a: color.a * opacity } };
};

// The one in the middle, so a glow in a corner says nothing about the rest.
const findMiddle = (values, compare = (a, b) => a - b) =>
  [...values].sort(compare)[Math.floor(values.length / 2)];

const readContrast = (color, backdrops) =>
  findMiddle(backdrops.map((backdrop) => contrastOf(blend(color, backdrop), backdrop)));

const isShown = (doc, node) =>
  node.isBody && ancestorsOf(doc, node).every((item) => !isHidden(doc, item));

// Every text by the key of its color, with the one that is the hardest to read. A text
// is the one that the file has: when all of its words are bold or a link now, the
// innermost element around them can be one that people added.
const readTexts = (doc, fileDoc, refOf) => {
  const findRoot = (node) => {
    const ancestors = ancestorsOf(doc, node);
    const ref = ancestors.map(refOf).find((value) => value !== null);
    const id = parseInt(ref, 10);
    const fileRoot = findTexts(fileDoc).get(fileDoc.nodes[id]);
    const rootRef = ref.replace(/^\d+/, fileRoot?.id ?? id);
    // A link that was added has the ref of its text too.
    return { ref: rootRef, root: ancestors.findLast((item) => refOf(item) === rootRef) };
  };
  const texts = new Map();
  doc.nodes
    .filter((node) => node.texts.length && isShown(doc, node))
    .forEach((node) => {
      const { ref, root } = findRoot(node);
      const { owner, color } = readColor(doc, node);
      const backdrops = findBackdrops(doc, node);
      if (!backdrops.length) return;
      const isOwnColor = owner && owner.id > root.id;
      const key = `${ref}:${isOwnColor ? markColorOf(doc, owner) : "color"}`;
      const contrast = readContrast(color, backdrops);
      if (texts.get(key)?.contrast <= contrast) return;
      texts.set(key, { ref, key, contrast, color, backdrops, at: root.id });
    });
  return texts;
};

const toHsl = (color) => {
  const hsl = rgbToHsl(color);
  return { ...hsl, isGray: hsl.s < GRAY_SATURATION || hsl.l < 0.04 || hsl.l > 0.97 };
};

// A color that can be read on the backdrops: another shade of the same one, or dark or
// white for a gray.
export const findReadableColor = (color, backdrops) => {
  const { isGray, ...hsl } = toHsl(color);
  const contrastWith = (value) => readContrast(parseColor(value), backdrops);
  const shades = [1, -1].flatMap((direction) => {
    for (let step = 1; !isGray && step <= 100; step += 1) {
      const l = hsl.l + (direction * step) / 100;
      if (l < 0 || l > 1) break;
      const value = rgbToHex(hslToRgb({ ...hsl, l }));
      if (contrastWith(value) >= GOOD_CONTRAST) {
        return [{ value, step, tone: direction > 0 ? "lighter" : "darker" }];
      }
    }
    return [];
  });
  if (shades.length) return shades.sort((a, b) => a.step - b.step)[0];
  const [best] = [
    { value: "#ffffff", tone: "white" },
    { value: DARK_TEXT, tone: "dark" },
  ].sort((a, b) => contrastWith(b.value) - contrastWith(a.value));
  return best;
};

// How much of a picture disappears on a color, from 0 to 1. It counts the columns and
// the rows with something in them where nothing stands out, so a small mark that is
// easy to see does not make up for a name that is not.
const measureLoss = ({ width, height, data }, backdrop) => {
  const isOpaque = (x, y) => data[(y * width + x) * 4 + 3] > 250;
  const corners = [0, width - 1].flatMap((x) => [0, height - 1].map((y) => isOpaque(x, y)));
  // It brings its own background.
  if (corners.every(Boolean)) return { share: 0, isDark: false };

  const columns = new Map();
  const rows = new Map();
  let lost = 0;
  let darkLost = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, alpha] = data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
      if (alpha < 128) continue;
      const color = { r, g, b, a: alpha / 255 };
      const isClear = contrastOf(blend(color, backdrop), backdrop) >= MIN_CONTRAST;
      columns.set(x, columns.get(x) || isClear);
      rows.set(y, rows.get(y) || isClear);
      if (isClear) continue;
      lost += 1;
      if (isDarkColor(color)) darkLost += 1;
    }
  }
  const shareOf = (lines) =>
    lines.size ? [...lines.values()].filter((isClear) => !isClear).length / lines.size : 0;
  return { share: Math.max(shareOf(columns), shareOf(rows)), isDark: darkLost > lost / 2 };
};

// This runs with every letter that people type, and going through a logo takes a while.
const lossCache = new WeakMap();
export const findLoss = (picture, backdrop) => {
  if (!lossCache.has(picture)) lossCache.set(picture, new Map());
  const losses = lossCache.get(picture);
  const key = rgbToHex(backdrop);
  if (!losses.has(key)) losses.set(key, measureLoss(picture, backdrop));
  return losses.get(key);
};

// The logos of the email and its links to them. fileDoc is the email as it is in the
// file, and doc the one that shows, with ids.
const readLogos = (doc, fileDoc, refOf) =>
  doc.nodes
    .filter((node) => node.tag === "img" && isShown(doc, node))
    .map((node) => ({ node, ref: refOf(node) }))
    .filter(({ ref }) => isSampleLogo(sourceTag(fileDoc, fileDoc.nodes[parseInt(ref, 10)])))
    .map(({ node, ref }) => ({
      ref,
      isNew: !isSampleLogo(sourceTag(doc, node)),
      key: `${ref}:src`,
      link: decodeEntities(getAttribute(sourceTag(doc, node), "src") ?? ""),
      backdrops: findBackdrops(doc, node),
      at: node.id,
    }));

// doc and fileDoc are the ones that readLogos takes. getPicture returns the pixels of a
// logo by its link, null when its website doesn't let the browser read them, or undefined
// as long as that isn't known.
//
// Returns the elements that are hard to read, in the order of the email. The first one is
// the next after the element with the ref after, and those before it come last:
// - ref: the element, and key: the field to change.
// - kind: "text" or "logo".
// - fixes: for a text, the keys of its colors, each with a value that can be read and
//   its tone: "lighter", "darker", "white" or "dark".
// - isDark and isOnDark: for a logo, whether it and its background are dark.
//
// unchecked has the new logos that nobody knows this of, with whether their website
// blocks it.
export const checkReadability = ({ doc, fileDoc, getPicture, after = null }) => {
  const refOf = (node) => getAttribute(sourceTag(doc, node), "data-edit-id");
  const before = readTexts(fileDoc, fileDoc, (node) => String(node.id));
  const isWorse = ({ key, contrast }) => {
    const [ref, property] = key.split(":");
    const id = parseInt(ref, 10);
    // Words that became bold or a link had the color of their text.
    const text = before.get(`${id}:${property}`) ?? before.get(`${id}:color`);
    if (!text) return true;
    return text.contrast >= MIN_CONTRAST && contrast < text.contrast * MIN_DROP;
  };

  const texts = new Map();
  readTexts(doc, fileDoc, refOf).forEach((text) => {
    if (text.contrast >= MIN_CONTRAST || !isWorse(text)) return;
    const { ref, key, at } = text;
    if (!texts.has(ref)) texts.set(ref, { kind: "text", ref, key, at, fixes: [] });
    const { value, tone } = findReadableColor(text.color, text.backdrops);
    texts.get(ref).fixes.push({ key, value, tone });
  });

  const unchecked = [];
  const logos = readLogos(doc, fileDoc, refOf).flatMap((logo) => {
    const { ref, key, at, link, isNew, backdrops } = logo;
    if (!backdrops.length) return [];
    const picture = getPicture(link);
    const isOnDark = findMiddle(backdrops.map(isDarkColor));
    if (!picture) {
      if (isNew) unchecked.push({ key, isOnDark, isBlocked: picture === null });
      return [];
    }
    const losses = backdrops.map((backdrop) => findLoss(picture, backdrop));
    const { share, isDark } = findMiddle(losses, (a, b) => a.share - b.share);
    return share < MAX_LOST ? [] : [{ kind: "logo", ref, key, at, isDark, isOnDark }];
  });

  const start = after === null ? -1 : doc.nodes.findIndex((node) => refOf(node) === after);
  const found = [...texts.values(), ...logos].sort(
    (a, b) => (a.at <= start) - (b.at <= start) || a.at - b.at,
  );
  return { found, unchecked };
};
