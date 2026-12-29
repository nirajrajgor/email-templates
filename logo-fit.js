// The size of a logo that people put in place of the one in the file.
//
// The width in the file is right for that logo only. A longer one would come out tiny
// and a square one huge, so a new logo gets the same area instead. Its size is not an
// edit of its own: it is worked out from the picture each time, so an undo or a reset
// of the link takes it along.

import { getAttribute, getStyle, sourceTag } from "./email-edits.js";

const SAMPLE_LOGO_RE = /\/acme(?:_white)?\.png$/;
// Width by height of the sample logo. A test checks it against the file.
export const SAMPLE_LOGO_RATIO = 229 / 98;

const readPixels = (value) => {
  const [, pixels] = value?.match(/^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/) ?? [];
  return pixels ? Number(pixels) : null;
};

// The size that the file shows its logo at, or null for one that fills its place, such
// as those in the tiles of a grid.
const readLogoSize = (tag) => {
  const read = (property) => {
    const style = getStyle(tag, property);
    return readPixels(style === null ? getAttribute(tag, property) : style);
  };
  const height = read("height");
  const width = read("width");
  if (width) return { width, height: height ?? width / SAMPLE_LOGO_RATIO };
  if (height) return { width: height * SAMPLE_LOGO_RATIO, height };
  const most = readPixels(getStyle(tag, "max-width"));
  return most && { width: most, height: most / SAMPLE_LOGO_RATIO };
};

// Adds the size of every logo with a new picture. pictures has the size of each picture
// by its link, for those that have loaded.
export const addLogoSizes = (doc, edits, pictures) => {
  const sized = new Map(edits);
  edits.forEach((src, key) => {
    const [id, property] = key.split(":");
    const picture = property === "src" && pictures.get(src);
    if (!picture) return;
    const tag = sourceTag(doc, doc.nodes[id]);
    if (!SAMPLE_LOGO_RE.test(getAttribute(tag, "src"))) return;
    const logo = readLogoSize(tag);
    if (!logo) return;
    const ratio = picture.width / picture.height;
    const width = Math.sqrt(logo.width * logo.height * ratio);
    sized.set(`${id}:size`, {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(width / ratio)),
    });
  });
  return sized;
};
