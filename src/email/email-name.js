// Changes the company name everywhere in an email: in its texts, the descriptions of
// its images and the messages that its links start. Web and email addresses keep the
// old name, because a new one could lead nowhere. So does a logo, which is a picture.

import {
  decodeEntities,
  encodeAttribute,
  encodeText,
  getAttribute,
  listTexts,
  parseEmail,
  sourceTag,
  splice,
} from "./email-edits.js";
import { mapText, replaceRuns, sliceRuns, toRuns, toText } from "./rich-text.js";

// A hyphen stays as it is. Escaping it is an error in a pattern with the "u" flag.
const escapeRe = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

// A line of the file can end in the middle of a name.
const toPattern = (name) => name.split(/\s+/).map(escapeRe).join("\\s+");

// A word that is a web address, an email address or a path, such as a.co/Acme,
// Acme-support@a.co, localhost:3000/Acme or {{ .SiteURL }}/Acme.
const ADDRESS =
  "(?<!\\S)(?:\\S*(?:\\/\\/|@|\\}\\/|\\.[a-z]{2,}(?!\\p{L})|[.:]\\d+[/?#:])|\\/)\\S*";

// The whole name, also in capitals. It is not in "acme.com", "@Acme" or "ACME40". It
// also matches a whole address, as the first group, so that a name in it is skipped. A
// name such as Booking.com is no address on its own, only as a part of a longer one.
const nameRe = (name, flags = "gu") => {
  const anyCase = `(?:${toPattern(name)}|${toPattern(name.toUpperCase())})`;
  const inLonger = "[\\p{L}\\p{N}_]|[?#:][\\p{L}\\p{N}]|\\S*(?:[/@]|\\.\\p{L})";
  const onItsOwn = `(?<!\\S)[^\\p{L}\\p{N}\\s/@]*${anyCase}(?!${inLonger})`;
  return new RegExp(
    `(?!${onItsOwn})(${ADDRESS})|(?<![\\p{L}\\p{N}_@])${anyCase}(?![\\p{L}\\p{N}_@]|\\.\\p{L})`,
    flags,
  );
};

const replaceName = (text, name, getValue, flags) =>
  text.replace(nameRe(name, flags), (match, address) => (address ? match : getValue(match)));

// A name in capitals stays in capitals, unless it is always written that way.
const matchCase = (match, { from, to }) =>
  match === match.toUpperCase() && from !== from.toUpperCase() ? to.toUpperCase() : to;

// encode returns the new name the way the text around it has to be written.
export const renameText = (text, name, { encode = (value) => value, flags } = {}) =>
  replaceName(text, name.from, (match) => encode(matchCase(match, name)), flags);

// An edited text keeps a mark in each place of the name, one for the name as it is and
// one for capitals. Without them, "The best of Acme" would become "Nova best of Nova"
// after the name was "The". Unicode reserves both characters for use inside a program.
const NAME_MARK = "\uFDD0";
const CAPITALS_MARK = "\uFDD1";
const MARKS_RE = /[\uFDD0\uFDD1]/g;

const isMarkedLine = (line) => line.search(MARKS_RE) >= 0;

export const isMarked = (text) => toRuns(text).some(([characters]) => isMarkedLine(characters));

// It looks at the whole text, because a part of an address can be bold or a link. A name
// that is only partly bold or a link stays.
export const markName = (text, name) => {
  const unmarked = mapText(text, (characters) => characters.replace(MARKS_RE, ""));
  const clean = name.replace(/\s+/g, " ");
  const runs = [...toText(unmarked).matchAll(nameRe(name))]
    .filter(([, address]) => !address)
    .reduceRight((changed, { 0: match, index }) => {
      const end = index + match.length;
      const [[, ...marks], ...others] = sliceRuns(changed, index, end);
      if (others.length) return changed;
      const mark = match.replace(/\s+/g, " ") === clean ? NAME_MARK : CAPITALS_MARK;
      return replaceRuns(changed, index, end, mark, marks);
    }, toRuns(unmarked));
  return typeof text === "string" ? toText(runs) : runs;
};

export const fillName = (text, name) =>
  mapText(text, (characters) =>
    characters.replace(MARKS_RE, (mark) => (mark === NAME_MARK ? name : name.toUpperCase())),
  );

// In how many places a text has the name. Each line, link and bold part is one.
export const countName = (text, name) =>
  toRuns(isMarked(text) ? text : markName(text, name))
    .flatMap(([characters]) => characters.split("\n"))
    .filter(isMarkedLine).length;

// The message in a link such as https://wa.me/?text=I%20like%20Acme.
const renameLink = (link, { from, to }) => {
  const encode = (text) => encodeURIComponent(text).replace(/'/g, "%27");
  const name = new RegExp(
    `(?<=\\?.*(?:%[\\da-f]{2}|[=+]))${escapeRe(encode(from))}(?=[%&+]|$)`,
    "g",
  );
  return link.replace(name, () => encode(to));
};

// The keys of the texts that have the name, each with the number of places.
export const findNamedTexts = (doc, name) =>
  new Map(
    listTexts(doc)
      .map(({ key, value }) => [key, countName(value, name)])
      .filter(([, count]) => count),
  );

// Changes only the characters of the name. The rest of the file, and so the position
// of every element in it, stays as it is.
export const renameHtml = (html, name) => {
  if (name.from === name.to) return html;
  const doc = parseEmail(html);
  const changes = [];
  const add = ({ start, end }, rename) => {
    const before = html.slice(start, end);
    const value = rename(before);
    if (value !== before) changes.push({ start, end, value });
  };
  const renameTexts = (text) => renameText(text, name, { encode: encodeText });

  doc.nodes.forEach((node) => {
    node.texts.forEach((range) => add(range, renameTexts));
    // Outlook has its own copy of a button, with the text of the button in it.
    if (node.outlook) {
      add(node.outlook, (copy) =>
        copy.replace(/(<center\b[^>]*>)([\s\S]*?)(?=<\/center>)/g, (_, tag, text) =>
          tag + renameTexts(text),
        ),
      );
    }
    if (node.tag === "img") {
      add(node, (tag) =>
        tag.replace(/(\salt\s*=\s*)("[^"]*"|'[^']*')/i, (_, start, alt) =>
          start + renameText(alt, name, { encode: encodeAttribute, flags: "giu" }),
        ),
      );
    }
    if (node.tag === "a") {
      add(node, (tag) =>
        tag.replace(/(\shref\s*=\s*)("[^"]*"|'[^']*')/i, (_, start, href) =>
          start + href[0] + renameLink(href.slice(1, -1), name) + href[0],
        ),
      );
    }
  });
  return splice(html, changes);
};

// What still has the old name, and people have to change themselves.
export const findOldNames = (html, { from }) => {
  const doc = parseEmail(html);
  const old = escapeRe(from.replace(/\s+/g, ""));
  const logoRe = new RegExp(`${old}[^/]*$`, "i");
  const oldRe = new RegExp(old, "i");
  const codeRe = new RegExp(`(?<![\\p{L}\\p{N}_@])${old}\\d+(?![\\p{L}\\p{N}_@.])`, "iu");
  // Two colors in a name split it into two texts, such as TRAIL and FORGE.
  const isDrawn = ({ id, last, end, outerEnd }) =>
    last > id &&
    new RegExp(`^\\s*${old}\\s*$`, "i").test(html.slice(end, outerEnd).replace(/<[^>]*>/g, ""));

  const found = new Set();
  const values = listTexts(doc).map(({ value }) => toText(value));
  if (values.some((value) => codeRe.test(value))) found.add("code");
  doc.nodes.forEach((node) => {
    const read = (name) =>
      decodeEntities(getAttribute(sourceTag(doc, node), name) ?? "");
    if (node.tag === "img" ? logoRe.test(read("src")) : node.texts.length && isDrawn(node)) {
      found.add("logo");
    }
    if (node.tag === "a") values.push(read("href"));
  });
  values
    .flatMap((value) => value.match(new RegExp(ADDRESS, "giu")) ?? [])
    .filter((address) => oldRe.test(address))
    .forEach((address) => found.add(/^[^/]*@/.test(address) ? "email" : "web"));
  return found;
};
