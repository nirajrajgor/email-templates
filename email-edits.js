// Edits one element of an email by changing only its characters in the source.
// The email is never serialized from the DOM, so Outlook comments, entities and
// formatting in the rest of the file stay exactly as written.
//
// Edits are a Map of "elementId:property" to value. An element's id is the
// position of its start tag in the file, which recoloring does not change.

import {
  COLOR_TOKEN_RE,
  parseColor,
  parseColorToken,
  rgbToHex,
} from "./color.js";

const TOKEN_RE =
  /<!--[\s\S]*?-->|<!doctype[^>]*>|<(style|script|title)\b[\s\S]*?<\/\1\s*>|<\/([a-z][\w:-]*)\s*>|<([a-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
const VOID_TAGS = new Set(
  "area base br col embed hr img input link meta source track wbr".split(" "),
);

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: "\u00a0",
  zwnj: "\u200c",
  copy: "©",
  middot: "·",
  mdash: "—",
  ldquo: "“",
  rdquo: "”",
  rsquo: "’",
  times: "×",
  infin: "∞",
};

// A test checks that this list covers every entity the templates use.
export const decodeEntities = (text) =>
  text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (match, dec, hex, name) => {
    if (name) return ENTITIES[name] ?? match;
    return String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16));
  });

// Better Auth templates are pasted into JS template literals, where a backtick
// or a backslash would break the code around them.
const encodeText = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\u00a0/g, "&nbsp;")
    .replace(/\u200c/g, "&zwnj;")
    .replace(/`/g, "&#96;")
    .replace(/\\/g, "&#92;");

const encodeAttribute = (text) => encodeText(text).replace(/"/g, "&quot;");
const encodeContent = (text) => encodeText(text).replace(/\r?\n/g, "<br />");

const collapse = (text) => text.replace(/[ \t\r\n]+/g, " ").trim();
const isBlank = (raw) => !/[^\s\u200c]/.test(decodeEntities(raw));

// Invisible padding after the inbox preview line. It stops an inbox from
// showing the email's first words there, so it stays when the line is edited.
const PADDING_RE = /(?:\s|&nbsp;|&zwnj;)+$/;

export const parseEmail = (html) => {
  const nodes = [];
  const stack = [];
  let end = 0;
  let isBody = false;
  let outlook = null;

  const addText = (from, to) => {
    const raw = html.slice(from, to);
    if (!isBody || !stack.length || isBlank(raw)) return;
    const start = from + raw.search(/\S/);
    const textEnd = from + raw.replace(PADDING_RE, "").length;
    stack.at(-1).texts.push({ start, end: textEnd });
    outlook = null;
  };

  // Only the first closed node owns the end tag. The rest were left open in it.
  const close = (depth, tagStart, tagEnd) => {
    stack.splice(depth).forEach((node, index) => {
      node.last = nodes.length - 1;
      node.outerEnd = index ? tagStart : tagEnd;
    });
  };

  for (const match of html.matchAll(TOKEN_RE)) {
    const [token, rawTag, endTag, startTag] = match;
    addText(end, match.index);
    end = match.index + token.length;

    if (token.startsWith("<!--")) {
      // Outlook draws its own copy of the button that follows this comment.
      if (token.includes("<v:roundrect")) outlook = { start: match.index, end };
    } else if (endTag) {
      const depth = stack.findLastIndex(
        (node) => node.tag === endTag.toLowerCase(),
      );
      if (depth >= 0) close(depth, match.index, end);
      outlook = null;
    } else if (startTag) {
      const tag = startTag.toLowerCase();
      if (tag === "body") isBody = true;
      const node = {
        id: nodes.length,
        tag,
        parent: stack.at(-1)?.id ?? null,
        last: nodes.length,
        isBody,
        start: match.index,
        end,
        outerEnd: end,
        texts: [],
        outlook: tag === "a" ? outlook : null,
      };
      outlook = null;
      nodes.push(node);
      if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) stack.push(node);
    } else if (rawTag) {
      outlook = null;
    }
  }
  close(0, html.length, html.length);

  return { html, nodes };
};

// Reads the attributes in order, so text inside one value, such as a link that
// contains " style='a'", is never taken for another attribute.
const ATTRIBUTE_RE = /\s([^\s=<>"'/]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/g;

const findAttribute = (tag, name) => {
  for (const match of tag.matchAll(ATTRIBUTE_RE)) {
    if (match[1].toLowerCase() !== name) continue;
    const end = match.index + match[0].length;
    const value = match[2].replace(/^(["'])([\s\S]*)\1$/, "$2");
    return { start: end - match[2].length, end, value };
  }
  return null;
};

export const getAttribute = (tag, name) => findAttribute(tag, name)?.value ?? null;

const setAttribute = (tag, name, value) => {
  const found = findAttribute(tag, name);
  return found
    ? `${tag.slice(0, found.start)}"${value}"${tag.slice(found.end)}`
    : tag.replace(/^<[\w:-]+/, (start) => `${start} ${name}="${value}"`);
};

const styleRe = (property) =>
  new RegExp(`((?:^|;)\\s*${property}\\s*:\\s*)([^;]*?)(\\s*(?:;|$))`, "i");

const getStyle = (tag, property) =>
  getAttribute(tag, "style")?.match(styleRe(property))?.[2] ?? null;

const setStyle = (tag, property, value) => {
  const style = getAttribute(tag, "style") ?? "";
  const next = styleRe(property).test(style)
    ? style.replace(styleRe(property), (_, start, __, end) => start + value + end)
    : `${style.replace(/[\s;]*$/, "")}${style.trim() ? "; " : ""}${property}: ${value}`;
  // The style came out of this attribute, so it cannot contain a double quote
  // unless the attribute is single-quoted.
  return setAttribute(tag, "style", next.replace(/"/g, "'"));
};

const toHex = (value) => {
  const color = value && parseColor(value);
  return color && color.a > 0 ? rgbToHex(color) : null;
};

// Inboxes only follow a full address. A link may also start with a placeholder
// that the email tool fills in, such as {{ .ConfirmationURL }} or *|URL|*.
const COMPLETE_LINK_RE = /^(?:[a-z][a-z\d+-]*:|\/\/|#|\{\{|\$\{|\[|%|\*\||<)/i;

// What the start of a link lacks, or null when it works as it is.
export const getMissingScheme = (value) => {
  const link = value.trim();
  if (COMPLETE_LINK_RE.test(link)) return null;
  const scheme = /^[^/\s]+@/.test(link) ? "mailto:" : "https://";
  // Someone may still be typing it.
  return scheme.startsWith(link.toLowerCase()) ? null : scheme;
};

const isGradient = (value) => /gradient\(/i.test(value ?? "");

const getBackground = (tag) => {
  const gradient = [
    getStyle(tag, "background-image"),
    getStyle(tag, "background"),
  ].find(isGradient);
  if (gradient) return { value: toHex(gradient), isGradient: true };

  const value = [
    getStyle(tag, "background-color"),
    getStyle(tag, "background"),
    getAttribute(tag, "bgcolor"),
  ]
    .map(toHex)
    .find(Boolean);
  return value ? { value, isGradient: false } : null;
};

const BORDERS = ["", "-top", "-right", "-bottom", "-left"].flatMap((side) => [
  `border${side}`,
  `border${side}-color`,
]);

// A border in the background's own color is there to blend in.
const recolorBorders = (tag, from, to) =>
  BORDERS.reduce((next, property) => {
    const border = getStyle(next, property);
    if (!border) return next;
    const recolored = border.replace(COLOR_TOKEN_RE, (token) => {
      const color = parseColorToken(token);
      return color.a === 1 && rgbToHex(color) === from ? to : token;
    });
    return recolored === border ? next : setStyle(next, property, recolored);
  }, tag);

const setBackground = (tag, value) => {
  let next = recolorBorders(tag, getBackground(tag)?.value, value);
  if (getAttribute(tag, "bgcolor") !== null) {
    next = setAttribute(next, "bgcolor", value);
  }
  if (isGradient(getStyle(tag, "background-image"))) {
    next = setStyle(next, "background-image", "none");
  }
  if (getStyle(tag, "background") !== null) {
    next = setStyle(next, "background", value);
  }
  if (
    getStyle(tag, "background-color") !== null ||
    getStyle(tag, "background") === null
  ) {
    next = setStyle(next, "background-color", value);
  }
  return next;
};

const hasPadding = (tag) => /[1-9]/.test(getStyle(tag, "padding") ?? "");

export const sourceTag = ({ html }, node) => html.slice(node.start, node.end);

export const isHidden = (doc, node) =>
  getStyle(sourceTag(doc, node), "display") === "none";

export const countContent = (doc, node) => {
  let count = 0;
  for (let id = node.id; id <= node.last; id += 1) {
    const { texts, tag } = doc.nodes[id];
    if (!texts.length && tag !== "img") continue;
    if (!isHidden(doc, doc.nodes[id])) count += texts.length || 1;
  }
  return count;
};

// The node and the parents that wrap nothing else, such as a button's cell, or
// the body around the whole email.
const wrappersOf = (doc, node) => {
  const count = countContent(doc, node);
  const wrappers = [node];
  let parent = doc.nodes[node.parent];
  while (parent?.isBody && countContent(doc, parent) === count) {
    wrappers.push(parent);
    parent = doc.nodes[parent.parent];
  }
  return wrappers;
};

const ancestorsOf = ({ nodes }, node) => {
  const chain = [];
  for (let next = node; next?.isBody; next = nodes[next.parent]) chain.push(next);
  return chain;
};

export const readText = ({ html }, { start, end }) =>
  collapse(decodeEntities(html.slice(start, end)));

const describeNode = (doc, node, edits) => {
  const fields = [];
  const add = (owner, property, kind, label, value, note) => {
    const key = `${owner.id}:${property}`;
    fields.push({ key, kind, label, source: value, value: edits.get(key) ?? value, note });
  };

  const tag = sourceTag(doc, node);
  const hasText = node.texts.length > 0;
  node.texts.forEach((range, index) => {
    const label = node.texts.length > 1 ? `Text ${index + 1}` : "Text";
    add(node, `text${index}`, "text", label, readText(doc, range));
  });

  if (node.tag === "img") {
    const src = decodeEntities(getAttribute(tag, "src") ?? "");
    add(node, "src", "url", "Image link", src);
    add(node, "alt", "line", "Description", decodeEntities(getAttribute(tag, "alt") ?? ""));
  }

  const link = ancestorsOf(doc, node).find(
    (item) =>
      item.tag === "a" && getAttribute(sourceTag(doc, item), "href") !== null,
  );
  if (link && (hasText || node.tag === "img" || link === node)) {
    const href = getAttribute(sourceTag(doc, link), "href");
    add(link, "href", "url", "Link", decodeEntities(href));
  }

  const background = (hasText ? wrappersOf(doc, node) : [node])
    .map((owner) => ({ owner, ...getBackground(sourceTag(doc, owner)) }))
    .find(({ value }) => value);
  if (background) {
    const note = background.isGradient ? "A new color replaces the gradient." : "";
    add(background.owner, "background", "color", "Background", background.value, note);
  }

  if (hasText) {
    const inherited = ancestorsOf(doc, node)
      .map(
        (item) =>
          edits.get(`${item.id}:color`) ??
          toHex(getStyle(sourceTag(doc, item), "color")),
      )
      .find(Boolean);
    add(node, "color", "color", "Text color", inherited ?? "#000000");
  }

  if (!fields.length) return null;

  let label = "Background";
  if (node.tag === "img") label = "Image";
  else if (link) label = background || link.outlook ? "Button" : "Link";
  else if (/^h[1-6]$/.test(node.tag)) label = "Heading";
  else if (hasText) label = "Text";
  return { id: node.id, label, fields };
};

// Layout cells have nothing to edit, so a click on one picks what is behind it.
export const describeElement = (doc, id, edits = new Map()) => {
  const node = doc.nodes[id];
  if (!node?.isBody) return null;
  for (const item of ancestorsOf(doc, node)) {
    const element = describeNode(doc, item, edits);
    if (element) return element;
  }
  return null;
};

// The element the page opens on: the main heading, or the first visible text.
export const findMainElement = (doc) => {
  const elements = doc.nodes
    .filter((node) => node.isBody && node.texts.length)
    .filter((node) =>
      ancestorsOf(doc, node).every((item) => !isHidden(doc, item)),
    )
    .map((node) => describeElement(doc, node.id));
  return elements.find(({ label }) => label === "Heading") ?? elements[0] ?? null;
};

export const ADDRESS_RE = /https?:\/\/\S+/;

// Many emails write the link of their main button out as text too, for people
// whose button does not work. That is the button's own link, or an example
// address when the button has none yet.
export const findWrittenLink = (doc) => {
  const button = doc.nodes.find(
    ({ id, tag }) => tag === "a" && describeElement(doc, id)?.label === "Button",
  );
  if (!button) return null;
  const href = decodeEntities(getAttribute(sourceTag(doc, button), "href") ?? "");
  for (const node of doc.nodes) {
    if (ancestorsOf(doc, node).some(({ tag }) => tag === "a")) continue;
    const texts = node.texts.map((range) => readText(doc, range));
    const index = texts.findIndex((text) => text === href || ADDRESS_RE.test(text));
    if (index < 0) continue;
    return {
      link: { id: button.id, property: "href", source: href },
      text: { id: node.id, property: `text${index}`, source: texts[index] },
    };
  }
  return null;
};

export const findInboxPreview = (doc) =>
  doc.nodes.find(
    (node) => node.isBody && node.texts.length && isHidden(doc, node),
  ) ?? null;

// The hidden line that an inbox shows after the subject. Nobody can click it,
// so the panel always offers it.
export const describeInboxPreview = (doc, edits = new Map()) => {
  const node = findInboxPreview(doc);
  if (!node) return null;
  const key = `${node.id}:text0`;
  const source = readText(doc, node.texts[0]);
  return {
    key,
    kind: "text",
    label: "Inbox preview",
    source,
    value: edits.get(key) ?? source,
    note: "Shown after the subject in an inbox. Not visible in the email.",
  };
};

const editOutlookCopy = (copy, property, value) => {
  if (property === "href") {
    return copy.replace(/<v:roundrect(?:"[^"]*"|[^">])*>/, (tag) =>
      setAttribute(tag, "href", encodeAttribute(value)),
    );
  }
  if (property === "background") {
    return copy.replace(/<v:roundrect(?:"[^"]*"|[^">])*>/, (tag) =>
      getAttribute(tag, "strokecolor") === getAttribute(tag, "fillcolor")
        ? setAttribute(
            setAttribute(tag, "fillcolor", value),
            "strokecolor",
            value,
          )
        : setAttribute(tag, "fillcolor", value),
    );
  }
  return copy.replace(
    /(<center\b[^>]*>)(\s*)([\s\S]*?)(\s*<\/center>)/,
    (_, tag, before, text, after) =>
      property === "color"
        ? setStyle(tag, "color", value) + before + text + after
        : tag + before + encodeContent(value) + after,
  );
};

// Returns one part of the text with the changes inside it made.
export const splice = (text, changes, from = 0, to = text.length) => {
  let result = "";
  let end = from;
  changes
    .filter((change) => change.start >= from && change.end <= to)
    .sort((a, b) => a.start - b.start)
    .forEach((change) => {
      result += text.slice(end, change.start) + change.value;
      end = change.end;
    });
  return result + text.slice(end, to);
};

const splitKey = (key) => {
  const [id, property] = key.split(":");
  return [Number(id), property];
};

const isEmptied = (doc, node, edits) =>
  node.texts.length > 0 &&
  node.texts.every((_, index) => edits.get(`${node.id}:text${index}`)?.trim() === "") &&
  countContent(doc, node) === node.texts.length;

// getMark returns the id that marks an element for the preview, so a click can
// be traced back to the source. An element without text left is marked too, so
// it stays clickable. Copied and downloaded HTML never carries the marks.
export const getChanges = (doc, edits, getMark = null) => {
  const { html, nodes } = doc;
  const tags = new Map();
  const outlookCopies = new Map();
  const changes = [];

  const editTag = (node, edit) =>
    tags.set(node, edit(tags.get(node) ?? sourceTag(doc, node)));
  const editOutlook = (node, property, value) => {
    if (!node?.outlook) return;
    const { start, end } = node.outlook;
    const copy = outlookCopies.get(node) ?? html.slice(start, end);
    outlookCopies.set(node, editOutlookCopy(copy, property, value));
  };

  edits.forEach((value, key) => {
    const [id, property] = splitKey(key);
    const node = nodes[id];
    if (!node) return;

    if (property.startsWith("text")) {
      const range = node.texts[Number(property.slice(4))];
      if (!range) return;
      changes.push({ ...range, value: encodeContent(value) });
      if (node.texts.length === 1) editOutlook(node, property, value);
    } else if (property === "background") {
      const original = getBackground(sourceTag(doc, node))?.value;
      const wrappers = wrappersOf(doc, node);
      const count = countContent(doc, node);
      // A button often repeats its color on the cell around it, and the page on
      // the body. A card can match the page too, but the padding around it
      // shows the page, which keeps its own color.
      const gap = wrappers.findIndex(
        (item) => item !== node && hasPadding(sourceTag(doc, item)),
      );
      const reach = count > 1 && gap > 0 ? wrappers.slice(0, gap) : wrappers;
      reach
        .filter(
          (item) => getBackground(sourceTag(doc, item))?.value === original,
        )
        .forEach((item) => editTag(item, (tag) => setBackground(tag, value)));
      editOutlook(
        nodes
          .slice(node.id, node.last + 1)
          .find((item) => item.outlook && countContent(doc, item) === count),
        property,
        value,
      );
    } else if (property === "color") {
      editTag(node, (tag) => setStyle(tag, "color", value));
      editOutlook(node, property, value);
    } else {
      editTag(node, (tag) => setAttribute(tag, property, encodeAttribute(value)));
      editOutlook(node, property, value);
    }
  });

  if (getMark) {
    nodes
      .filter((node) => node.isBody)
      .forEach((node) =>
        editTag(node, (tag) => setAttribute(tag, "data-edit-id", getMark(node))),
      );
    nodes
      .filter((node) => isEmptied(doc, node, edits))
      .forEach((node) =>
        editTag(node, (tag) => setAttribute(tag, "data-edit-empty", "")),
      );
  }

  tags.forEach((value, { start, end }) => changes.push({ start, end, value }));
  outlookCopies.forEach((value, { outlook }) =>
    changes.push({ ...outlook, value }),
  );
  return changes;
};

export const applyEdits = (html, edits, { withIds = false } = {}) => {
  if (!edits.size && !withIds) return html;
  const doc = parseEmail(html);
  return splice(html, getChanges(doc, edits, withIds ? ({ id }) => id : null));
};

// Any space matches any other, since the HTML has "up&nbsp;12%" where the plain
// text has "up 12%".
const wordsRe = (text) =>
  text
    .split(/\s+/)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"))
    .join("\\s+");

// The plain-text files are written by hand, so an edit is copied over only when
// the old text is found exactly once. Links are written as "Label: target".
const LINK_TARGET =
  "\\[[^\\]\\n]+\\]|\\{\\{[^}\\n]+\\}\\}|\\$\\{[^}\\n]+\\}|(?:https?:|mailto:|tel:)\\S+";

const findOnce = (text, pattern) => {
  const matches = [...text.matchAll(new RegExp(pattern, "gu"))];
  return matches.length === 1 ? matches[0] : null;
};

const locateText = (plainText, text) => {
  const match = findOnce(
    plainText,
    `(?<![\\p{L}\\p{N}]|\\d[.,])${wordsRe(text)}(?![\\p{L}\\p{N}]|[.,]\\d)`,
  );
  return match && { start: match.index, end: match.index + match[0].length };
};

const locateLink = (plainText, text) => {
  const match = findOnce(
    plainText,
    `(?<![\\p{L}\\p{N}])(${wordsRe(text)}):\\s+(${LINK_TARGET})`,
  );
  if (!match) return null;
  const end = match.index + match[0].length;
  return {
    label: { start: match.index, end: match.index + match[1].length },
    target: { start: end - match[2].length, end },
  };
};

// Most plain-text files open with the inbox preview as their whole first line.
export const locateInboxPreview = (plainText, text) => {
  const start = plainText.search(/\S/);
  const line = plainText.slice(start).split(/\r?\n/, 1)[0].trimEnd();
  return text && collapse(line) === text
    ? { start, end: start + line.length }
    : null;
};

export const getPlainTextChanges = (plainText, doc, edits) => {
  const inboxPreview = findInboxPreview(doc);
  const firstLine =
    inboxPreview &&
    locateInboxPreview(plainText, readText(doc, inboxPreview.texts[0]));
  // That line changes only with the inbox preview, as it does in the HTML, so
  // the other edits search below it.
  const below = firstLine
    ? " ".repeat(firstLine.end) + plainText.slice(firstLine.end)
    : plainText;
  const allTexts = doc.nodes.flatMap((node) =>
    node.texts.map((range) => readText(doc, range)),
  );
  const isRepeated = (text) =>
    allTexts.filter((item) => item === text).length > 1;
  // "Button not working? Use this link" shows the address of the button, and
  // the plain text has it only with the button.
  const isAddress = (text) =>
    doc.nodes.some(
      (node) =>
        node.tag === "a" && getAttribute(sourceTag(doc, node), "href") === text,
    );
  const changes = [];
  const missed = new Set();

  edits.forEach((value, key) => {
    const [id, property] = splitKey(key);
    const isText = property.startsWith("text");
    if (!isText && property !== "href") return;

    const node = doc.nodes[id];
    const texts = node.texts.map((range) => readText(doc, range));
    const text = isText ? texts[Number(property.slice(4))] : texts.join(" ");

    // A file without the line has nothing to miss.
    if (node === inboxPreview) {
      if (firstLine) changes.push({ ...firstLine, value });
      return;
    }

    let range = null;
    if (text && !isRepeated(text) && !(isText && isAddress(text))) {
      const link = node.tag === "a" ? locateLink(below, text) : null;
      range = isText
        ? (link?.label ?? locateText(below, text))
        : link?.target;
    }

    const isTaken = (change) =>
      range.start < change.end && change.start < range.end;
    if (range && !changes.some(isTaken)) changes.push({ ...range, value });
    else missed.add(key);
  });

  return { changes, missed };
};
