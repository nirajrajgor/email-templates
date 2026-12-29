// Finds the other logos of the company, once people put in their own for one of them.
//
// The logo of the company is alone in its section. Several in one section stand for
// other brands, such as those that a shop sells, so those stay out of this.

import { parseColor, relativeLuminance } from "./color.js";
import { getAttribute, getBackground, parseEmail, sourceTag } from "./email-edits.js";
import { findSection, parseKey } from "./email-sections.js";
import { isSampleLogo } from "./new-logo.js";

// Below this, white is easier to read on a color than black.
const DARK_LUMINANCE = 0.179;

const findCompanyLogos = (doc, containers) => {
  const logos = doc.nodes
    .filter((node) => node.tag === "img" && isSampleLogo(sourceTag(doc, node)))
    .map(({ id }) => ({ id, section: findSection(containers, new Map(), id)?.ref ?? null }));
  return new Set(
    logos
      .filter(({ section }) => logos.filter((other) => other.section === section).length === 1)
      .map(({ id }) => id),
  );
};

const isOnDark = (doc, node) => {
  for (let parent = doc.nodes[node.parent]; parent; parent = doc.nodes[parent.parent]) {
    const value = getBackground(sourceTag(doc, parent))?.value;
    if (value) return relativeLuminance(parseColor(value)) < DARK_LUMINANCE;
  }
  return false;
};

// doc is the email without edits, and html the one with them and with ids. Returns null
// when there is nothing to offer for this logo. Otherwise:
// - refs: the logos that are left. Those on a background like the one of this logo come
//   first, and the rest only once those are done.
// - version: "light" or "dark" when they need another version of the logo.
// - isOld: they have a picture that this logo had before.
// - place: "down" or "up", or null when they are on both sides.
// - count: how many logos the company has in the email.
// - brandCount: how many sample logos stand for other brands.
export const findOtherLogos = ({ doc, containers, html, edits, ref, oldLinks }) => {
  const link = edits.get(`${ref}:src`);
  if (!link) return null;
  const ids = findCompanyLogos(doc, containers);
  if (!ids.has(parseKey(ref).id)) return null;

  const shown = parseEmail(html);
  const logos = shown.nodes
    .filter(({ tag }) => tag === "img")
    .map((node) => ({ node, ref: getAttribute(sourceTag(shown, node), "data-edit-id") }))
    .filter((logo) => logo.ref !== null && ids.has(parseKey(logo.ref).id))
    .map((logo) => ({ ...logo, link: edits.get(`${logo.ref}:src`) }));
  const at = logos.findIndex((logo) => logo.ref === ref);
  if (at < 0) return null;

  const isDark = isOnDark(shown, logos[at].node);
  // On another background the old picture can be the right version.
  const isLeft = (logo) =>
    logo.link === undefined ||
    (logo.isDark === isDark && logo.link !== link && oldLinks.has(logo.link));
  const left = logos
    .map((logo, index) => ({ ...logo, isBelow: index > at, isDark: isOnDark(shown, logo.node) }))
    .filter((logo, index) => index !== at && isLeft(logo));
  if (!left.length) return null;

  const samples = shown.nodes.filter(
    (node) => node.tag === "img" && isSampleLogo(sourceTag(shown, node)),
  );
  const alike = left.filter((logo) => logo.isDark === isDark);
  const others = alike.length ? alike : left;
  const otherVersion = isDark ? "dark" : "light";
  const isBelow = others.map((logo) => logo.isBelow);
  const place = isBelow.includes(true) ? "down" : "up";
  return {
    refs: others.map((logo) => logo.ref),
    version: alike.length ? null : otherVersion,
    isOld: others.every((logo) => logo.link !== undefined),
    place: new Set(isBelow).size === 1 ? place : null,
    count: logos.length,
    brandCount: samples.length - logos.filter((logo) => logo.link === undefined).length,
  };
};
