// The size and the description of a logo that people put in place of the one in the file.
//
// The width in the file is right for that logo only. A longer one would come out tiny
// and a square one huge, so a new logo gets the same area instead. Its description
// can't be the name in the file either. Neither one is an edit of its own: they are
// worked out each time, so an undo or a reset of the link takes them along.

import { getAttribute, getStyle, sourceTag } from "./email-edits.js";

const SAMPLE_LOGO_RE = /\/acme(?:_white)?\.png$/;
// Width by height of the sample logo. A test checks it against the file.
export const SAMPLE_LOGO_RATIO = 229 / 98;

export const isSampleLogoLink = (link) => SAMPLE_LOGO_RE.test(link);
export const isSampleLogo = (tag) => isSampleLogoLink(getAttribute(tag, "src") ?? "");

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

// Adds the size and the description of every logo with a new picture. pictures has the
// size of each picture by its link, for those that have loaded. A description that
// people wrote themselves stays.
export const addNewLogos = (doc, edits, { pictures, logoName }) => {
  const added = new Map(edits);
  edits.forEach((src, key) => {
    const [id, property] = key.split(":");
    if (property !== "src") return;
    const tag = sourceTag(doc, doc.nodes[id]);
    if (!isSampleLogo(tag)) return;
    if (!edits.has(`${id}:alt`)) added.set(`${id}:alt`, logoName);
    const picture = pictures.get(src);
    const logo = picture && readLogoSize(tag);
    if (!logo) return;
    const ratio = picture.width / picture.height;
    const width = Math.sqrt(logo.width * logo.height * ratio);
    added.set(`${id}:size`, {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(width / ratio)),
    });
  });
  return added;
};

// Shows the description that a new logo has in the panel's field for it.
export const describeNewLogo = (doc, element, edits, logoName) => {
  const key = `${element.id}:alt`;
  if (!edits.has(`${element.id}:src`) || !isSampleLogo(sourceTag(doc, doc.nodes[element.id]))) {
    return element;
  }
  const fields = element.fields.map((field) =>
    field.key === key
      ? { ...field, source: logoName, value: edits.get(key) ?? logoName }
      : field,
  );
  return { ...element, fields };
};
