// Edits one element of an email by changing only its characters in the source.
// The email is never serialized from the DOM, so Outlook comments, entities and
// formatting in the rest of the file stay exactly as written.
//
// Edits are a Map of "elementId:property" to value. An element's id is the
// position of its start tag in the file, which recoloring does not change. The
// properties are:
// - rich: a whole text, with the links and bold words in it, as rich-text.js has it
// - link1, link2: the address of a link that was added to that text
// - text0, text1: a part of a text that also holds something else, such as an image
// - color, boldColor, linkColor, otherColor, background, href, src and alt

import {
  COLOR_TOKEN_RE,
  parseColor,
  parseColorToken,
  rgbToHex,
} from "./color.js";
import { joinRuns, listMarks, mapText, toText } from "./rich-text.js";

const TOKEN_RE =
  /<!--[\s\S]*?-->|<(style|script|title)\b[\s\S]*?<\/\1\s*>|<\/([a-z][\w:-]*)\s*>|<([a-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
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
export const encodeText = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\u00a0/g, "&nbsp;")
    .replace(/\u200c/g, "&zwnj;")
    .replace(/`/g, "&#96;")
    .replace(/\\/g, "&#92;");

export const encodeAttribute = (text) => encodeText(text).replace(/"/g, "&quot;");
const encodeContent = (text) => encodeText(text).replace(/\r?\n/g, "<br />");

const collapse = (text) => text.replace(/[ \t\r\n]+/g, " ").trim();
const isBlank = (raw) => !/[^\s\u200c]/.test(decodeEntities(raw));

// Invisible padding after the inbox preview line. It stops an inbox from
// showing the email's first words there, so it stays when the line is edited.
// The site's build writes the entities as the characters themselves.
const PADDING_RE = /(?:[\s\u200c]|&nbsp;|&zwnj;)+$/;

const OUTLOOK_SHAPE_RE = /<v:(?:roundrect|oval)(?:"[^"]*"|[^">])*>/;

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
  };

  // Only the first closed node owns the end tag. The rest were left open in it.
  const close = (depth, tagStart, tagEnd) => {
    stack.splice(depth).forEach((node, index) => {
      node.last = nodes.length - 1;
      node.innerEnd = tagStart;
      node.outerEnd = index ? tagStart : tagEnd;
    });
  };

  for (const match of html.matchAll(TOKEN_RE)) {
    const [token, , endTag, startTag] = match;
    addText(end, match.index);
    end = match.index + token.length;

    if (token.startsWith("<!--")) {
      // Outlook draws its own copy of the button or circle that follows this comment.
      if (OUTLOOK_SHAPE_RE.test(token)) outlook = { start: match.index, end };
    } else if (endTag) {
      const depth = stack.findLastIndex(
        (node) => node.tag === endTag.toLowerCase(),
      );
      if (depth >= 0) close(depth, match.index, end);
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
        innerEnd: end,
        outerEnd: end,
        texts: [],
        outlook: tag === "a" || tag === "div" ? outlook : null,
      };
      outlook = null;
      nodes.push(node);
      if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) stack.push(node);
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

export const setAttribute = (tag, name, value) => {
  const found = findAttribute(tag, name);
  return found
    ? `${tag.slice(0, found.start)}"${value}"${tag.slice(found.end)}`
    : tag.replace(/^<[\w:-]+/, (start) => `${start} ${name}="${value}"`);
};

const styleRe = (property) =>
  new RegExp(`((?:^|;)\\s*${property}\\s*:\\s*)([^;]*?)(\\s*(?:;|$))`, "i");

export const getStyle = (tag, property) =>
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

const removeStyle = (tag, property) => {
  const style = getAttribute(tag, "style");
  if (style === null) return tag;
  const next = style.replace(new RegExp(`(^|;)\\s*${property}\\s*:[^;]*`, "i"), "$1").replace(/;\s*;/g, ";").replace(/^[\s;]+/, "");
  return next.trim() ? setAttribute(tag, "style", next) : tag.replace(/\s+style\s*=\s*(?:"[^"]*"|'[^']*')/i, "");
};

const SIDES = ["top", "right", "bottom", "left"];

// The four sides of a padding or margin.
const getSides = (tag, property) => {
  const values = getStyle(tag, property)?.split(/\s+/) ?? ["0"];
  const [top, right = top, bottom = top, left = right] = values;
  return [top, right, bottom, left].map(
    (value, at) => getStyle(tag, `${property}-${SIDES[at]}`) ?? value,
  );
};

const setSides = (tag, property, sides) => {
  if (String(sides) === String(getSides(tag, property))) return tag;
  const next = SIDES.reduce((rest, side) => removeStyle(rest, `${property}-${side}`), tag);
  return sides.every((side) => parseFloat(side) === 0) && getStyle(next, property) === null
    ? next
    : setStyle(next, property, sides.join(" "));
};

// The lines and gaps above and below an element.
export const getSpacing = (tag) => {
  const [padding, margin] = ["padding", "margin"].map((property) => getSides(tag, property));
  const at = (side) => ({
    padding: padding[SIDES.indexOf(side)],
    margin: margin[SIDES.indexOf(side)],
    border: getStyle(tag, `border-${side}`),
  });
  return { above: at("top"), below: at("bottom") };
};

const setSpacing = (tag, { above, below }) => {
  const next = ["padding", "margin"].reduce((rest, property) => {
    const [, right, , left] = getSides(tag, property);
    return setSides(rest, property, [above[property], right, below[property], left]);
  }, tag);
  return [["top", above], ["bottom", below]].reduce(
    (rest, [side, { border }]) =>
      border === null
        ? removeStyle(rest, `border-${side}`)
        : setStyle(rest, `border-${side}`, border),
    next,
  );
};

const toHex = (value) => {
  const color = value && parseColor(value);
  return color && color.a > 0 ? rgbToHex(color) : null;
};

// Such as C:\logo.png, which Windows copies with quotes around it.
export const isLocalFile = (link) =>
  /^[\s"']*(?:[a-z]:[\\/]|file:|~\/|\/(?:Users|home)\/)/i.test(link);

// Google Drive opens a page of its own there, so an email can't show the picture.
export const isDriveLink = (link) => /^\s*(?:https?:)?\/\/drive\.google\.com(?:[/?#]|\s*$)/i.test(link);

// Outlook leaves these pictures out.
export const isSvgLink = (link) => /^[^?#]*\.svgz?\s*(?:[?#]|$)|^\s*data:image\/svg/i.test(link);

// Inboxes only follow a full address. A link may also start with a placeholder
// that the email tool fills in, such as {{ .ConfirmationURL }}, {% unsubscribe_link %}
// or *|URL|*.
const COMPLETE_LINK_RE = /^(?:[a-z][a-z\d+-]*:|\/\/|#|\{|\$\{|\[|%|\*\||<)/i;

// What the start of a link lacks, or null when it works as it is.
export const getMissingScheme = (value) => {
  const link = value.trim();
  if (COMPLETE_LINK_RE.test(link)) return null;
  const scheme = /^[^/\s]+@/.test(link) ? "mailto:" : "https://";
  // Someone may still be typing it.
  return scheme.startsWith(link.toLowerCase()) ? null : scheme;
};

// The templates have "#" where people put their own address. The start of one, such
// as "https:/", still leads nowhere.
export const isUnfinishedLink = (value) => {
  const link = value.trim().toLowerCase();
  if (/^https?:/.test(link)) return !/^https?:\/\/[^\s/]/.test(link);
  const isStart = ["https:", "mailto:"].some((start) => start.startsWith(link));
  return link === "#" || isStart || getMissingScheme(link) !== null;
};

const isGradient = (value) => /gradient\(/i.test(value ?? "");

export const getBackground = (tag) => {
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
    return setStyle(next, property, recolored);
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

export const getChildren = ({ nodes }, node) =>
  nodes.slice(node.id + 1, node.last + 1).filter(({ parent }) => parent === node.id);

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

export const ancestorsOf = ({ nodes }, node) => {
  const chain = [];
  for (let next = node; next?.isBody; next = nodes[next.parent]) chain.push(next);
  return chain;
};

export const readText = ({ html }, { start, end }) =>
  collapse(decodeEntities(html.slice(start, end)));

const INLINE_TAGS = new Set(
  "a abbr b big br code del em font i ins mark s small span strike strong sub sup u".split(" "),
);

const isInlineOnly = ({ html, nodes }, node) =>
  !html.slice(node.end, node.innerEnd).includes("<!--") &&
  nodes
    .slice(node.id + 1, node.last + 1)
    .every(({ tag, outlook }) => INLINE_TAGS.has(tag) && !outlook);

const textCache = new WeakMap();

// The one rule for what people edit in one box: the outermost element that has text
// of its own, and nothing else in it than inline elements and line breaks. Returns a
// Map with the element of the text for each element in it.
export const findTexts = (doc) => {
  if (textCache.has(doc)) return textCache.get(doc);
  const texts = new Map();
  doc.nodes.forEach((node) => {
    if (!node.texts.length || texts.has(node) || isHidden(doc, node)) return;
    if (!isInlineOnly(doc, node)) return;
    doc.nodes.slice(node.id, node.last + 1).forEach((item) => texts.set(item, node));
  });
  textCache.set(doc, texts);
  return texts;
};

// The runs of a text, and the place in the file that they are written back to. The
// space around the text stays as it is.
const readRich = (doc, root) => {
  const pieces = [];
  const add = (start, end, marks) => {
    if (start < end) pieces.push({ start, end, marks, text: doc.html.slice(start, end) });
  };
  const visit = (node, marks) => {
    let { end } = node;
    getChildren(doc, node).forEach((child) => {
      add(end, child.start, marks);
      end = child.outerEnd;
      if (child.tag === "br") pieces.push({ ...child, marks, text: null });
      else visit(child, [...marks, child.id]);
    });
    add(end, node.innerEnd, marks);
  };
  visit(root, []);

  const isFilled = ({ text }) => text !== null && !isBlank(text);
  const filled = pieces.slice(pieces.findIndex(isFilled), pieces.findLastIndex(isFilled) + 1);
  // Someone may have cleared all of it.
  if (!filled.length) return { start: root.end, end: root.innerEnd, runs: [] };
  const edgeOf = (piece, side) => {
    const [outer] = piece.marks;
    if (outer !== undefined) return side < 0 ? doc.nodes[outer].start : doc.nodes[outer].outerEnd;
    return side < 0
      ? piece.start + piece.text.search(/\S/)
      : piece.start + piece.text.trimEnd().length;
  };

  // A browser shows a line of the file and the space around it as one space.
  let isSpaced = true;
  const runs = filled.map(({ text, marks }) => {
    if (text === null) {
      isSpaced = true;
      return ["\n", ...marks];
    }
    const spaced = decodeEntities(text.replace(/[ \t\r\n]+/g, " "));
    const characters = isSpaced ? spaced.replace(/^ /, "") : spaced;
    if (characters) isSpaced = characters.endsWith(" ");
    return [characters, ...marks];
  });
  // No line ends with a space.
  let isEnd = true;
  for (const run of runs.toReversed()) {
    if (isEnd) run[0] = run[0].replace(/ $/, "");
    if (run[0]) isEnd = run[0] === "\n";
  }
  return {
    start: edgeOf(filled[0], -1),
    end: edgeOf(filled.at(-1), 1),
    runs: joinRuns(runs),
  };
};

const BOLD_RE = /^(?:bold|bolder|[6-9]00)$/i;

const isBold = (doc, node) => {
  const weight = getStyle(sourceTag(doc, node), "font-weight");
  return weight ? BOLD_RE.test(weight) : /^(?:b|strong|th|h[1-6])$/.test(node.tag);
};

const hasHref = (doc, node) =>
  node.tag === "a" && getAttribute(sourceTag(doc, node), "href") !== null;

const readHref = (doc, node) =>
  decodeEntities(getAttribute(sourceTag(doc, node), "href"));

// The address of a link that someone added to a text.
export const isAddedLink = (property) => /^link\d+$/.test(property);

export const isLinkProperty = (property) => property === "href" || isAddedLink(property);

// Every mark is a link, bold, or another style that the template gave some words.
const kindOf = (doc, mark) => {
  if (typeof mark === "string") return mark === "bold" ? "bold" : "link";
  const node = doc.nodes[mark];
  if (hasHref(doc, node)) return "link";
  return isBold(doc, node) ? "bold" : "other";
};

const MARK_COLORS = {
  bold: ["boldColor", "Bold color"],
  link: ["linkColor", "Link color"],
  other: ["otherColor", "Other text color"],
};

// The property with the color of some words that have another one than their text.
export const markColorOf = (doc, node) => MARK_COLORS[kindOf(doc, node.id)][0];

const readColor = (doc, edits, node) =>
  ancestorsOf(doc, node)
    .map((item) => edits.get(`${item.id}:color`) ?? toHex(getStyle(sourceTag(doc, item), "color")))
    .find(Boolean) ?? "#000000";

// All texts of the email, each with the key of its field, its place in the file and
// what the file says.
export const listTexts = (doc) => {
  const roots = findTexts(doc);
  return doc.nodes.flatMap((node) => {
    if (roots.get(node) === node) {
      const { start, runs } = readRich(doc, node);
      return [{ key: `${node.id}:rich`, start, value: runs }];
    }
    if (roots.has(node)) return [];
    return node.texts.map((range, index) => ({
      key: `${node.id}:text${index}`,
      start: range.start,
      value: readText(doc, range),
    }));
  });
};

export const isTextProperty = (property) => /^(?:rich|text\d+)$/.test(property);

// What the file says for the key of a text.
export const readSource = (doc, key) => {
  const [id, property] = key.split(":");
  const node = doc.nodes[id];
  return property === "rich"
    ? readRich(doc, node).runs
    : readText(doc, node.texts[property.slice(4)]);
};

const LINE_SEPARATOR = "\u2028";

// Edits from before a text was one piece have a key for each part of it. edits are
// those of one copy, and markText gets each part that has none.
export const joinTextEdits = (doc, edits, markText) => {
  const roots = findTexts(doc);
  const joined = new Map(edits);
  const edited = new Set();
  edits.forEach((_, key) => {
    const [id, property] = key.split(":");
    const root = roots.get(doc.nodes[id]);
    if (!root || !property.startsWith("text")) return;
    edited.add(root);
    joined.delete(key);
  });

  const changes = [...edited].flatMap((root) =>
    doc.nodes.slice(root.id, root.last + 1).flatMap(({ id, texts }) =>
      texts.map((range, index) => {
        const value = edits.get(`${id}:text${index}`) ?? markText(readText(doc, range));
        // A line break must not become an element, or the ids after it would change.
        return { ...range, value: encodeText(value.replace(/\r?\n/g, LINE_SEPARATOR)) };
      }),
    ),
  );
  if (!changes.length) return joined;
  const next = parseEmail(splice(doc.html, changes));
  edited.forEach(({ id }) => {
    const { runs } = readRich(next, next.nodes[id]);
    joined.set(`${id}:rich`, mapText(runs, (text) => text.replaceAll(LINE_SEPARATOR, "\n")));
  });
  return joined;
};

// Whether the edit is to a link or other words that are not in the text now.
export const isDropped = (doc, edits, key) => {
  const [id, property] = key.split(":");
  const root = findTexts(doc).get(doc.nodes[id]);
  if (!root) return false;
  const marks = listMarks(edits.get(`${root.id}:rich`) ?? readRich(doc, root).runs);
  const kind = Object.keys(MARK_COLORS).find((name) => MARK_COLORS[name][0] === property);
  if (kind) return !marks.some((mark) => kindOf(doc, mark) === kind);
  const mark = isAddedLink(property) ? property : Number(id);
  return mark !== root.id && !marks.includes(mark);
};

const quoteText = (text) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 28 ? `${line.slice(0, 27).trimEnd()}…` : line;
};

const describeNode = (doc, node, edits) => {
  const fields = [];
  const add = (owner, property, kind, label, value, note) => {
    const key = `${owner.id}:${property}`;
    const field = { key, kind, label, source: value, value: edits.get(key) ?? value, note };
    fields.push(field);
    return field;
  };

  const tag = sourceTag(doc, node);
  const hasText = node.texts.length > 0;
  let marks = [];
  let known = [];
  if (findTexts(doc).has(node)) {
    const { runs } = readRich(doc, node);
    const field = add(node, "rich", "rich", "Text", runs);
    marks = listMarks(field.value);
    known = listMarks(runs);
    const ancestors = ancestorsOf(doc, node);
    const weighed = ancestors.find(
      (item) => isBold(doc, item) || getStyle(sourceTag(doc, item), "font-weight"),
    );
    Object.assign(field, {
      kindOf: (mark) => kindOf(doc, mark),
      // The marks that the text has in the file, which it can get back.
      known,
      // Bold does nothing in a text that is bold already, and a link has no links in it.
      canBold: !weighed || !isBold(doc, weighed),
      canLink: !ancestors.some((item) => hasHref(doc, item)),
    });
    const links = marks
      .filter((mark) => kindOf(doc, mark) === "link")
      .map((mark) => {
        const words = field.value.filter(([, ...others]) => others.includes(mark));
        return { mark, words: quoteText(toText(words)) };
      });
    links.forEach(({ mark, words }, index) => {
      // A text can say "here" more than once.
      const isSame = (other) => other.words === words;
      const number = links.filter(isSame).length > 1
        ? ` ${links.slice(0, index + 1).filter(isSame).length}`
        : "";
      const label = `Link${number} on “${words}”`;
      const added =
        typeof mark === "string"
          ? add(node, mark, "url", label, "#")
          : add(doc.nodes[mark], "href", "url", label, readHref(doc, doc.nodes[mark]));
      Object.assign(added, { name: "Link", mark });
    });
  } else {
    node.texts.forEach((range, index) => {
      const label = node.texts.length > 1 ? `Text ${index + 1}` : "Text";
      add(node, `text${index}`, "text", label, readText(doc, range));
    });
  }

  if (node.tag === "img") {
    const src = decodeEntities(getAttribute(tag, "src") ?? "");
    add(node, "src", "url", "Image link", src);
    const alt = decodeEntities(getAttribute(tag, "alt") ?? "");
    add(node, "alt", "line", "Description", alt, "Shown if the picture doesn't load.");
  }

  const link = ancestorsOf(doc, node).find((item) => hasHref(doc, item));
  if (link && (hasText || node.tag === "img" || link === node)) {
    add(link, "href", "url", "Link", readHref(doc, link));
  }

  const background = (hasText ? wrappersOf(doc, node) : [node])
    .map((owner) => ({ owner, ...getBackground(sourceTag(doc, owner)) }))
    .find(({ value }) => value);
  if (background) {
    const note = background.isGradient ? "A new color replaces the gradient." : "";
    add(background.owner, "background", "color", "Background", background.value, note);
  }

  if (hasText) {
    add(node, "color", "color", "Text color", readColor(doc, edits, node));
    Object.entries(MARK_COLORS).forEach(([kind, [property, label]]) => {
      const mark = marks.find((item) => kindOf(doc, item) === kind);
      if (mark === undefined) return;
      // A new one looks like the first one that the text had.
      const model =
        typeof mark === "string" ? known.find((item) => kindOf(doc, item) === kind) : mark;
      const owner = doc.nodes[model] ?? node;
      add(node, property, "color", label, readColor(doc, edits, owner));
    });
  }

  if (!fields.length) return null;

  let label = "Background";
  if (node.tag === "img") label = "Image";
  else if (link) label = background || link.outlook ? "Button" : "Link";
  else if (/^h[1-6]$/.test(node.tag)) label = "Heading";
  else if (hasText) label = "Paragraph";
  return { id: node.id, label, fields };
};

// Layout cells have nothing to edit, so a click on one picks what is behind it.
export const describeElement = (doc, id, edits = new Map()) => {
  const node = doc.nodes[id];
  for (const item of ancestorsOf(doc, findTexts(doc).get(node) ?? node)) {
    const element = describeNode(doc, item, edits);
    if (element) return element;
  }
  return null;
};

const ADDRESS_RE = /https?:\/\/\S+/;

// Many emails write the link of their main button out as text too, for people
// whose button does not work. That is the button's own link, or an example
// address when the button has none yet.
export const findWrittenLink = (doc) => {
  const button = doc.nodes.find(
    ({ id, tag }) => tag === "a" && describeElement(doc, id)?.label === "Button",
  );
  if (!button) return null;
  const href = readHref(doc, button);
  const isWritten = (text) =>
    ADDRESS_RE.test(text) || (!isUnfinishedLink(href) && text.includes(href));
  const text = listTexts(doc).find(({ key, value }) => {
    const [id] = key.split(":");
    if (ancestorsOf(doc, doc.nodes[id]).some(({ tag }) => tag === "a")) return false;
    // An address that is a link itself is not one to copy.
    const isPlain = ([, ...marks]) => !marks.some((mark) => kindOf(doc, mark) === "link");
    return isWritten(toText(typeof value === "string" ? value : value.filter(isPlain)));
  });
  if (!text) return null;
  const [id, property] = text.key.split(":");
  return {
    link: { id: button.id, property: "href", source: href },
    text: { id: Number(id), property, source: text.value },
  };
};

export const findInboxPreview = (doc) =>
  doc.nodes.find((node) => node.texts.length && isHidden(doc, node));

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
    return copy.replace(OUTLOOK_SHAPE_RE, (tag) => setAttribute(tag, "href", encodeAttribute(value)));
  }
  if (property === "background") {
    return copy.replace(OUTLOOK_SHAPE_RE, (tag) => {
      const isFilled = getAttribute(tag, "strokecolor") === getAttribute(tag, "fillcolor");
      const next = setAttribute(tag, "fillcolor", value);
      return isFilled ? setAttribute(next, "strokecolor", value) : next;
    });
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

// The size is "50%" for a width, or "72px" for a height.
const setSize = (tag, property, size) => {
  const next = setAttribute(tag, property, size.replace("px", ""));
  return getStyle(tag, property) === null ? next : setStyle(next, property, size);
};

const setPictureSize = (tag, { width, height }) =>
  Object.entries({ width: `${width}px`, height: "auto", "max-width": "100%" }).reduce(
    (next, [property, value]) => setStyle(next, property, value),
    setAttribute(setAttribute(tag, "height", String(height)), "width", String(width)),
  );

// The space after a bar that had the full width in the file.
const buildSpace = (tag, width) => {
  const height = getAttribute(tag, "height");
  return `<td width="${width}" height="${height}" style="height: ${height}px; padding: 0; font-size: 0; line-height: 0; mso-line-height-rule: exactly">&nbsp;</td>`;
};

const isEmptied = (doc, node, edits) =>
  edits.has(`${node.id}:rich`)
    ? !toText(edits.get(`${node.id}:rich`)).trim()
    : node.texts.length > 0 &&
  node.texts.every((_, index) => edits.get(`${node.id}:text${index}`)?.trim() === "") &&
  countContent(doc, node) === node.texts.length;

// The tags around the words of a mark. A new link looks like the first one that the
// text had, or else like its text with a line under it.
const writeMark = (doc, root, mark, edits, readTag, getMark) => {
  if (typeof mark === "number") {
    const node = doc.nodes[mark];
    return [readTag(node), `</${node.tag}>`];
  }
  const colorOf = (property) => edits.get(`${root.id}:${property}`);
  if (mark === "bold") {
    const color = colorOf("boldColor");
    return [color ? `<strong style="color: ${color}">` : "<strong>", "</strong>"];
  }
  const model = listMarks(readRich(doc, root).runs).find((other) => kindOf(doc, other) === "link");
  const color = colorOf("linkColor") ?? readColor(doc, edits, root);
  let tag =
    model === undefined
      ? `<a href="#" style="color: ${color}; text-decoration: underline">`
      : readTag(doc.nodes[model]);
  tag = setAttribute(tag, "href", encodeAttribute(edits.get(`${root.id}:${mark}`) ?? "#"));
  if (getMark) {
    tag = setAttribute(tag, "data-edit-id", getMark(root));
    tag = setAttribute(tag, "data-edit-link", mark);
  }
  return [tag, "</a>"];
};

const writeRich = (doc, root, runs, edits, readTag, getMark) => {
  let html = "";
  let open = [];
  const change = (marks) => {
    const same = open.findIndex((mark, index) => mark !== marks[index]);
    const kept = same < 0 ? open.length : same;
    const write = (mark) => writeMark(doc, root, mark, edits, readTag, getMark);
    html += open.slice(kept).reverse().map((mark) => write(mark)[1]).join("");
    marks.slice(kept).forEach((mark, index) => {
      const [tag] = write(mark);
      // Bold words in a link are in the color of the link, or they would not look like one.
      const link = marks.slice(0, kept + index).find((other) => kindOf(doc, other) === "link");
      const isOwnColor = link !== undefined && getStyle(tag, "color");
      html += isOwnColor
        ? setStyle(tag, "color", getStyle(write(link)[0], "color") ?? "inherit")
        : tag;
    });
    open = marks;
  };
  runs.forEach(([characters, ...marks]) => {
    change(marks);
    html += encodeContent(characters);
  });
  change([]);
  return html;
};

// getMark returns the id that marks an element for the preview, so a click can
// be traced back to the source. An element without text left is marked too, so
// it stays clickable. Copied and downloaded HTML never carries the marks.
export const getChanges = (doc, edits, getMark) => {
  const { html, nodes } = doc;
  const tags = new Map();
  const outlookCopies = new Map();
  const changes = [];
  const removed = new Set();

  const editTag = (node, edit) =>
    tags.set(node, edit(tags.get(node) ?? sourceTag(doc, node)));
  const editOutlook = (node, property, value) => {
    if (!node?.outlook) return;
    const { start, end } = node.outlook;
    const copy = outlookCopies.get(node) ?? html.slice(start, end);
    outlookCopies.set(node, editOutlookCopy(copy, property, value));
  };

  edits.forEach((value, key) => {
    const [id, property] = key.split(":");
    const node = nodes[id];

    if (property === "rich") {
      editOutlook(node, property, toText(value));
    } else if (/^link\d|.Color$/.test(property)) {
      // For words in a text, so these are written with it below.
    } else if (property.startsWith("text")) {
      changes.push({ ...node.texts[property.slice(4)], value: encodeContent(value) });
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
    } else if (property === "width" && value === "0%") {
      // Browsers read a width of 0% as no width at all.
      removed.add(node);
    } else if (property === "width" || property === "height") {
      editTag(node, (tag) => setSize(tag, property, value));
    } else if (property === "spacing") {
      editTag(node, (tag) => setSpacing(tag, value));
    } else if (property === "size") {
      // Outlook goes by the attributes, and the other apps by the style.
      editTag(node, (tag) => setPictureSize(tag, value));
    } else if (property === "space") {
      const at = node.outerEnd;
      changes.push({ start: at, end: at, value: buildSpace(sourceTag(doc, node), value) });
    } else {
      editTag(node, (tag) => setAttribute(tag, property, encodeAttribute(value)));
      editOutlook(node, property, value);
    }
  });

  // After the colors of single elements, which edits from before a text was one piece
  // can have.
  Object.entries(MARK_COLORS).forEach(([kind, [property]]) =>
    edits.forEach((value, key) => {
      const [id, name] = key.split(":");
      if (name !== property) return;
      listMarks(readRich(doc, nodes[id]).runs)
        .filter((mark) => kindOf(doc, mark) === kind)
        .forEach((mark) => editTag(nodes[mark], (tag) => setStyle(tag, "color", value)));
    }),
  );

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

  edits.forEach((runs, key) => {
    const [id, property] = key.split(":");
    if (property !== "rich") return;
    const root = nodes[id];
    const readTag = (node) => tags.get(node) ?? sourceTag(doc, node);
    const { start, end } = readRich(doc, root);
    changes.push({ start, end, value: writeRich(doc, root, runs, edits, readTag, getMark) });
    // The text has the tags in it now.
    nodes.slice(root.id + 1, root.last + 1).forEach((node) => tags.delete(node));
  });

  removed.forEach((node) => {
    tags.delete(node);
    changes.push({ start: node.start, end: node.outerEnd, value: "" });
  });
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
