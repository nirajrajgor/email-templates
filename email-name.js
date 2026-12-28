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
  readText,
  sourceTag,
  splice,
} from "./email-edits.js";
import { mapText, toRuns } from "./rich-text.js";

const escapeRe = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

// A line of the file can end in the middle of a name.
const toPattern = (name) => name.split(/\s+/).map(escapeRe).join("\\s+");

// The whole name, also in capitals. It is not in "acme.com", "@Acme" or "ACME40".
const nameRe = (name, flags = "gu") =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_@])(?:${toPattern(name)}|${toPattern(name.toUpperCase())})(?![\\p{L}\\p{N}_@]|\\.\\p{L})`,
    flags,
  );

// A name with a bold part or a link in it is not one that can be changed.
export const hasName = (text, name) =>
  toRuns(text).some(([characters]) => nameRe(name, "u").test(characters));

// In how many of its lines, links and other parts a text has the name.
export const countNames = (text, name) =>
  toRuns(text)
    .flatMap(([characters]) => characters.split("\n"))
    .filter((line) => hasName(line, name)).length;

// A name in capitals stays in capitals, unless it is always written that way.
const matchCase = (match, { from, to }) =>
  match === match.toUpperCase() && from !== from.toUpperCase() ? to.toUpperCase() : to;

// encode returns the new name the way the text around it has to be written.
export const renameText = (text, name, { encode = (value) => value, flags } = {}) =>
  mapText(text, (characters) =>
    characters.replace(nameRe(name.from, flags), (match) => encode(matchCase(match, name))),
  );

// The message in a link such as https://wa.me/?text=I%20like%20Acme.
const renameLink = (link, { from, to }) => {
  const encode = (text) => encodeURIComponent(text).replace(/'/g, "%27");
  const name = new RegExp(
    `(?<=\\?.*(?:%[\\da-f]{2}|[=+]))${escapeRe(encode(from))}(?=[%&+]|$)`,
    "g",
  );
  return link.replace(name, () => encode(to));
};

// The keys of the texts that have the name.
export const findNamedTexts = (doc, name) =>
  listTexts(doc)
    .filter(({ value }) => hasName(value, name))
    .map(({ key }) => key);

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
  const emailRe = new RegExp(`[\\w.+-]*${old}[\\w.+-]*@|@[\\w.-]*${old}`, "i");
  const webRe = new RegExp(`(?<![@\\w])${old}[\\w-]*\\.[a-z]{2}|https?://\\S*${old}`, "i");
  const codeRe = new RegExp(`(?<![\\p{L}\\p{N}_@])${old}\\d+(?![\\p{L}\\p{N}_@.])`, "iu");
  // Two colors in a name split it into two texts, such as TRAIL and FORGE.
  const isDrawn = ({ id, last, end, outerEnd }) =>
    last > id &&
    new RegExp(`^\\s*${old}\\s*$`, "i").test(html.slice(end, outerEnd).replace(/<[^>]*>/g, ""));

  const found = new Set();
  doc.nodes.forEach((node) => {
    const read = (name) =>
      decodeEntities(getAttribute(sourceTag(doc, node), name) ?? "");
    if (node.tag === "img" ? logoRe.test(read("src")) : node.texts.length && isDrawn(node)) {
      found.add("logo");
    }
    const values = node.texts.map((range) => readText(doc, range));
    if (values.some((value) => codeRe.test(value))) found.add("code");
    if (node.tag === "a") values.push(read("href"));
    if (values.some((value) => webRe.test(value))) found.add("web");
    if (values.some((value) => emailRe.test(value))) found.add("email");
  });
  return found;
};
