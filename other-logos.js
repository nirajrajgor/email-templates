// Finds the logos of the company, and those that are left once people put in their own
// for one of them.
//
// The logo of the company is alone in its section. Several in one section stand for
// other brands, such as those that a shop sells, so those stay out of this.

import { isDarkColor, parseColor } from "./color.js";
import { decodeEntities, getAttribute, getBackground, parseEmail, sourceTag } from "./email-edits.js";
import { findSection, parseKey } from "./email-sections.js";
import { isSampleLogo } from "./new-logo.js";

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

const findBackground = (doc, node) => {
  for (let parent = doc.nodes[node.parent]; parent; parent = doc.nodes[parent.parent]) {
    const value = getBackground(sourceTag(doc, parent))?.value;
    if (value) return value;
  }
  return null;
};

// The logos of the company in the order of the email. doc is the email without edits, and
// html the one with them and with ids.
// - logos: each with its ref, the picture that it shows (src), the link that people gave
//   it, if any, the color behind it, and whether that is dark.
// - brandCount: how many sample logos stand for other brands.
export const findLogos = ({ doc, containers, html, edits }) => {
  const ids = findCompanyLogos(doc, containers);
  const shown = parseEmail(html);
  const images = shown.nodes.filter(({ tag }) => tag === "img");
  const logos = images.flatMap((node) => {
    const tag = sourceTag(shown, node);
    const ref = getAttribute(tag, "data-edit-id");
    if (ref === null || !ids.has(parseKey(ref).id)) return [];
    const background = findBackground(shown, node);
    return {
      ref,
      src: decodeEntities(getAttribute(tag, "src") ?? ""),
      link: edits.get(`${ref}:src`),
      background,
      isDark: background !== null && isDarkColor(parseColor(background)),
    };
  });
  const samples = images.filter((node) => isSampleLogo(sourceTag(shown, node)));
  return {
    logos,
    brandCount: samples.length - logos.filter((logo) => logo.link === undefined).length,
  };
};

// Takes what findLogos takes, for the logo with this ref. Returns null when there is
// nothing to offer for it. Otherwise:
// - refs: the logos that are left. Those on a background like the one of this logo come
//   first, and the rest only once those are done.
// - version: "light" or "dark" when they need another version of the logo.
// - isOld: they have a picture that this logo had before.
// - place: "down" or "up", or null when they are on both sides.
// - count: how many logos the company has in the email.
// - brandCount: how many sample logos stand for other brands.
export const findOtherLogos = ({ ref, oldLinks, ...source }) => {
  const link = source.edits.get(`${ref}:src`);
  if (!link) return null;
  const { logos, brandCount } = findLogos(source);
  const at = logos.findIndex((logo) => logo.ref === ref);
  if (at < 0) return null;

  const { isDark } = logos[at];
  // On another background the old picture can be the right version.
  const isLeft = (logo) =>
    logo.link === undefined ||
    (logo.isDark === isDark && logo.link !== link && oldLinks.has(logo.link));
  const left = logos
    .map((logo, index) => ({ ...logo, isBelow: index > at }))
    .filter((logo, index) => index !== at && isLeft(logo));
  if (!left.length) return null;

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
    brandCount,
  };
};
