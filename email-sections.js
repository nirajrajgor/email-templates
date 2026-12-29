// Removes, duplicates and moves whole sections of an email.
//
// A section keeps the element ids it has in the file, wherever it ends up, so
// the edits made to it need no updates when the order changes. A duplicate has
// the same ids with its copy number behind them: "12" becomes "12~1".
//
// The layout is a Map of container id to the order of its items. It holds only
// the containers that changed, so an empty layout is the original email.

import { addBarSizes, describeBar } from "./email-bars.js";
import {
  applyEdits,
  countContent,
  decodeEntities,
  describeElement,
  getAttribute,
  getChanges,
  getChildren,
  isDropped,
  isHidden,
  isUnfinishedLink,
  joinTextEdits,
  parseEmail,
  sourceTag,
  splice,
} from "./email-edits.js";
import { addNewLogos, describeNewLogo } from "./new-logo.js";
import { toText } from "./rich-text.js";

const BLOCK_TAGS = new Set(
  "center div h1 h2 h3 h4 h5 h6 hr ol p table ul".split(" "),
);
const CONDITIONAL_COMMENT_RE = /<!--\s*(?:\[if|<!\[endif)[\s\S]*?-->/gi;
// Fewer parts than this inside a section are its content, not sections.
const MIN_NESTED_SECTIONS = 4;

// The first element, from this one inward, that holds parts below each other.
const findStack = (doc, node) => {
  if (node.texts.length) return null;
  const children = getChildren(doc, node);
  const parts = children.filter(
    (child) => !isHidden(doc, child) && countContent(doc, child),
  );
  if (parts.length === 1) return findStack(doc, parts[0]);
  const isStacked =
    children.every(({ tag }) => tag === "tr") ||
    children.every(({ tag }) => BLOCK_TAGS.has(tag));
  return parts.length && isStacked ? { node, parts } : null;
};

// Most emails put a footer below a card that holds everything else. The parts
// of that card are the sections people see. A row with more cells is a line of
// a list or a price table instead.
const isMainPart = (doc, { node, parts }, total) =>
  parts.length >= MIN_NESTED_SECTIONS &&
  countContent(doc, node) > total / 2 &&
  parts.every(
    (part) => part.tag !== "tr" || getChildren(doc, part).length === 1,
  );

const TABLE_TAGS = new Set(["table", "tbody"]);
const SPACING_STYLE_RE = /^(?:border|padding)/i;
const TEXT_STYLE_RE = /^(?:font|letter|text)/i;

const describeStyles = (tag, styleRe) =>
  (getAttribute(tag, "style") ?? "")
    .split(";")
    .map((style) => style.replace(/\s+/g, " ").trim())
    .filter((style) => styleRe.test(style))
    .sort()
    .join(";");

// What the cells of a row have in common with those of a similar row.
const describeCells = (doc, row, styleRe) =>
  getChildren(doc, row)
    .map((cell) => {
      const tag = sourceTag(doc, cell);
      const attributes = [getAttribute(tag, "colspan"), getAttribute(tag, "align")];
      return [...attributes, describeStyles(tag, styleRe)].join(";");
    })
    .join("|");

// The text style of the element with the first text, which can be deep in a cell.
const describeLabel = (doc, { id, last }) => {
  const label = doc.nodes.slice(id, last + 1).find(({ texts }) => texts.length);
  return label ? describeStyles(sourceTag(doc, label), TEXT_STYLE_RE) : "";
};

// The value that more than half of them are, if there is one.
const findCommon = (values) =>
  values.find(
    (value) => values.filter((other) => other === value).length > values.length / 2,
  );

// The rows of a list, such as the items of an order, or null for another table.
// They share their spacing and lines, so that each one fits in any place.
const findRows = (doc, table) => {
  const children = getChildren(doc, table);
  if (!children.every(({ tag }) => tag === "tr")) return null;
  const filled = children.filter(
    (child) => !isHidden(doc, child) && countContent(doc, child),
  );
  const spacingOf = (row) => describeCells(doc, row, SPACING_STYLE_RE);
  const textStyleOf = (row) => describeCells(doc, row, TEXT_STYLE_RE);

  const spacing = findCommon(filled.map(spacingOf));
  const similar = filled.filter((row) => spacingOf(row) === spacing);
  // A total below the rows can have their spacing, and only another label style.
  const labelStyle = findCommon(similar.map((row) => describeLabel(doc, row)));
  const isTotal = (row) => row === filled.at(-1) && describeLabel(doc, row) !== labelStyle;
  const rows = similar.filter((row) => !isTotal(row));
  const textStyles = rows.map(textStyleOf);
  if (rows.length < 2 || findCommon(textStyles) === undefined) return null;

  // A single text is a line of a footer or a date, and two cells with more than
  // one are cards beside each other.
  const isItem = (row) =>
    countContent(doc, row) > 1 &&
    getChildren(doc, row).filter((cell) => countContent(doc, cell) > 1).length < 2;
  // A heading or a total has its own text style. Another row that looks like
  // these is the first or last one, without a line that a duplicate would need.
  const isEndRow = (row) => !similar.includes(row) && textStyles.includes(textStyleOf(row));
  return rows.every(isItem) && !filled.some(isEndRow) ? rows : null;
};

// A section can have several, such as the products of an order and its prices.
const findLists = (doc, { id, last }) => {
  const lists = [];
  for (const node of doc.nodes.slice(id, last + 1)) {
    if (!TABLE_TAGS.has(node.tag) || node.id <= lists.at(-1)?.node.last) continue;
    const rows = findRows(doc, node);
    if (rows) lists.push({ node, rows });
  }
  return lists;
};

// A row of colored cells is worth a section. A single line or gap is not.
const isDrawing = (doc, node) =>
  doc.nodes
    .slice(node.id, node.last + 1)
    .filter(({ id }) => describeElement(doc, id)?.id === id).length > 1;

// Returns the containers. The items of each one follow each other without gaps:
// - section: what people remove, duplicate and move
// - group: holds other containers, which are the card or the rows of its lists
// - separator: a gap or line between sections
// - fixed: Outlook's own wrappers and hidden text, which never move
export const findSections = (doc) => {
  const containers = [];
  const body = doc.nodes.find(({ tag }) => tag === "body");
  const root = findStack(doc, body);
  const total = countContent(doc, body);

  // The rows are set for a list, where every row is a section.
  const addContainer = ({ node, rows }) => {
    const items = [];
    let start = node.end;
    const addItem = (kind, end, child) => {
      items.push({ kind, start, end, first: child?.id, last: child?.last });
      start = end;
    };
    const container = { id: node.id, items, start, isList: Boolean(rows) };
    containers.push(container);

    getChildren(doc, node).forEach((child) => {
      const gap = doc.html.slice(start, child.start);
      const outlook = [...gap.matchAll(CONDITIONAL_COMMENT_RE)].at(-1);
      if (outlook) addItem("fixed", start + outlook.index + outlook[0].length);

      const hasContent = countContent(doc, child) > 0;
      const stack = !rows && findStack(doc, child);
      const isMain = stack && isMainPart(doc, stack, total);
      const lists = isMain || rows ? [] : findLists(doc, child);
      if (isHidden(doc, child) || (rows && hasContent && !rows.includes(child))) {
        addItem("fixed", child.outerEnd, child);
      } else if (isMain || lists.length) {
        addItem("group", child.outerEnd, child);
        items.at(-1).inner = (isMain ? [stack] : lists).map(addContainer);
        items.at(-1).hasOnlyRows =
          lists.length === 1 &&
          countContent(doc, child) ===
            lists[0].rows.reduce((count, row) => count + countContent(doc, row), 0);
      } else {
        const isSection = hasContent || isDrawing(doc, child);
        addItem(isSection ? "section" : "separator", child.outerEnd, child);
      }
    });
    container.end = start;
    return container;
  };
  addContainer(root);
  return containers;
};

const isMovable = (kind) => kind === "section" || kind === "group";

const contains = ({ first, last }, id) => first <= id && id <= last;

const splitRef = (ref) => {
  const [id, copy = 0] = String(ref).split("~").map(Number);
  return { id, copy };
};
const joinRef = (id, copy) => (copy ? `${id}~${copy}` : String(id));

// The key of an edit is the element's ref with a property: "12~1:color".
export const parseKey = (key) => {
  const [ref, property] = key.split(":");
  return { ...splitRef(ref), ref, property };
};
const toKey = (id, copy, property) => `${joinRef(id, copy)}:${property}`;

// The same element in a duplicate of its section.
export const toCopy = (ref, copy) => joinRef(splitRef(ref).id, copy);

const originalOrder = ({ items }) => items.map((_, index) => ({ index, copy: 0 }));
const orderOf = (container, layout) =>
  layout.get(container.id) ?? originalOrder(container);

// Finds the section around an element, or null for the page and the card. In a
// list that is the row, or the block with the list for its heading or total.
export const findSection = (containers, layout, ref) => {
  const { id, copy } = splitRef(ref);
  let block = null;
  for (const container of containers) {
    const index = container.items.findIndex(
      (item) => isMovable(item.kind) && contains(item, id),
    );
    if (index < 0) continue;
    const { kind, first, inner } = container.items[index];
    const copyAt = kind === "group" ? 0 : copy;
    const at = orderOf(container, layout).findIndex(
      (entry) => entry.index === index && entry.copy === copyAt,
    );
    if (at < 0) return null;
    const section = { container, index, at, copy: copyAt, ref: joinRef(first, copyAt) };
    if (kind === "section") return { ...section, block };
    if (inner[0].isList) block = section;
  }
  return block;
};

export const isRow = ({ container }) => container.isList;
export const isListBlock = ({ container, index }) =>
  container.items[index].kind === "group";

// The copy numbers that an element is in the email with, where 0 is the original.
const findCopies = (containers, layout, id) => {
  for (const container of containers) {
    const index = container.items.findIndex((item) => contains(item, id));
    if (index < 0) continue;
    const copies = orderOf(container, layout)
      .filter((entry) => entry.index === index)
      .map(({ copy }) => copy);
    // Inside a group that is still there, the next containers know more.
    if (container.items[index].kind !== "group" || !copies.length) return copies;
  }
  return [0];
};

// The refs that an element is in the email with: its own, and those in duplicates.
export const findRefs = (containers, layout, id) =>
  findCopies(containers, layout, id).map((copy) => joinRef(id, copy));

// False for an element of a section or separator that was removed.
export const isPresent = (containers, layout, ref) => {
  const { id, copy } = splitRef(ref);
  return findCopies(containers, layout, id).includes(copy);
};

// A web address, or a placeholder for one, such as {{ .SiteURL }} or ${inviteLink}.
// More placeholders can follow, as in {{ .SiteURL }}?token={{ .Token }}.
const LINK_RE =
  /(?:https?:\/\/|\{\{[^}]*(?:url|link|redirectto)\s*\}\}|\$\{[^}]*(?:url|link)\})(?:\{\{[^}]*\}\}|\S)*/i;

// Surrounded by spaces, so that only whole words match. {{ .URL }} is {{.URL}}.
const toWords = (text) =>
  ` ${text} `.replace(/\s+/g, " ").replace(/(?<=\{\{) | (?=\}\})/g, "");

// A sentence can go on after a link: "Open https://a.co/b, or (https://a.co/c)."
const withoutPunctuation = (words) =>
  words.replace(/ ["'(<[“‘]+/g, " ").replace(/[.,;:!?"')>\]”’…]+ /g, " ");

// Compares the link of the main button with the text that writes it out, once
// one of them was edited. Returns the keys of those that no longer match, each
// with what the other one has. In one section, each duplicate has both, so a text
// is only compared with the button beside it.
export const findLinkMismatches = (written, containers, layout, edits) => {
  const mismatches = new Map();
  if (!written) return mismatches;
  const read = ({ id, property, source }) =>
    findCopies(containers, layout, id).map((copy) => {
      const key = toKey(id, copy, property);
      const value = toText(edits.get(key) ?? source).trim();
      return { copy, key, value, isEdited: edits.has(key) };
    });
  const [linkSection, textSection] = [written.link, written.text].map(
    ({ id }) => findSection(containers, new Map(), id)?.ref,
  );
  const allLinks = read(written.link);
  read(written.text).forEach((text) => {
    const links =
      linkSection === textSection ? allLinks.filter(({ copy }) => copy === text.copy) : allLinks;
    if (!links.length || ![...links, text].some(({ isEdited }) => isEdited)) return;
    const words = toWords(text.value);
    const isWritten = ({ value }) =>
      value && `${words}${withoutPunctuation(words)}`.includes(toWords(value));
    const address = withoutPunctuation(` ${text.value} `).match(LINK_RE)?.[0];
    if (!address || links.some(isWritten)) return;
    mismatches.set(text.key, links[0].value);
    links.forEach(({ key }) => mismatches.set(key, address));
  });
  return mismatches;
};

const kindAt = ({ items }, entry) => entry && items[entry.index].kind;

const withOrder = (layout, container, order) => {
  const next = new Map(layout);
  const isOriginal =
    order.length === container.items.length &&
    order.every(({ index, copy }, at) => index === at && !copy);
  if (isOriginal) next.delete(container.id);
  else next.set(container.id, order);
  return next;
};

// A duplicate adds a place to the email, and slot holds its copy number there.
// Sections move between the places, and the slot stays, so removing the
// duplicate can take away the place that it added.
const placeIn = ({ slot }, { index, copy }) =>
  slot ? { index, copy, slot } : { index, copy };

// Each action returns the new layout, or null when it is not possible.
// A move swaps two sections, so the lines and gaps between them stay in place.
export const moveSection = (layout, { container, at }, step) => {
  const order = [...orderOf(container, layout)];
  let to = at + step;
  while (order[to] && !isMovable(kindAt(container, order[to]))) to += step;
  if (!order[to]) return null;
  [order[at], order[to]] = [
    placeIn(order[at], order[to]),
    placeIn(order[to], order[at]),
  ];
  return withOrder(layout, container, order);
};

export const removeSection = (layout, { container, at, copy, block }) => {
  const isSection = (entry) => isMovable(kindAt(container, entry));
  const isSeparator = (entry) => kindAt(container, entry) === "separator";
  let order = orderOf(container, layout);
  // An empty table can still take up space, so its last section stays. The last
  // row of a list takes the block along, unless that shows something else too.
  if (order.filter(isSection).length < 2) {
    const hasOnlyRows = block?.container.items[block.index].hasOnlyRows;
    return hasOnlyRows ? removeSection(layout, block) : null;
  }

  let removed = order[at];
  if (copy) {
    // Drop the duplicate's own line, and take it back to the place it added.
    order = order.filter((entry) => !isSeparator(entry) || entry.copy !== copy);
    const home = order.find(({ slot }) => slot === copy);
    if (home) {
      const others = order.filter((entry) => isSection(entry) && entry !== removed);
      order = order.map((entry) =>
        entry === home || !isSection(entry) ? entry : placeIn(entry, others.shift()),
      );
      removed = home;
    }
  }

  // Leave no double line, and none at the start or end. A line that a duplicate
  // brought along goes first.
  const place = order.indexOf(removed);
  const [before, after] = [order[place - 1], order[place + 1]];
  const lines = [before, after].filter(isSeparator);
  const isBetween = lines.length === 1 && before && after;
  const extraLine = lines.find((line) => line.copy) ?? (isBetween ? null : lines[0]);
  return withOrder(
    layout,
    container,
    order.filter((entry) => entry !== removed && entry !== extraLine),
  );
};

// A duplicate brings the line or gap next to its section along. In a list, the
// gap above the total is not one between rows.
const findSeparator = (layout, { container, at }) => {
  const order = orderOf(container, layout);
  const step = [-1, 1].find(
    (side) =>
      kindAt(container, order[at + side]) === "separator" &&
      !(container.isList && kindAt(container, order[at + 2 * side]) === "fixed"),
  );
  if (step || !container.isList) return step && order[at + step];
  // The rows that were removed took their gaps along, so use one from the file.
  const index = container.items.findIndex(
    ({ kind }, place, items) =>
      kind === "separator" &&
      items[place - 1]?.kind === "section" &&
      items[place + 1]?.kind === "section",
  );
  return index < 0 ? undefined : { index, copy: 0 };
};

// A block with a list cannot be duplicated, since its rows already can.
export const duplicateSection = (layout, section, copy) => {
  if (isListBlock(section)) return null;
  const { container, at, index } = section;
  const order = [...orderOf(container, layout)];
  const separator = findSeparator(layout, section);
  order.splice(
    at + 1,
    0,
    ...(separator ? [{ index: separator.index, copy }] : []),
    { index, copy, slot: copy },
  );
  return withOrder(layout, container, order);
};

const itemOf = (containers, id) =>
  containers
    .flatMap(({ items }) => items)
    .find((item) => !item.inner && contains(item, id));

// The edits as one copy sees them: its own, and those outside the section.
const viewEdits = (edits, item, copy) => {
  const view = new Map();
  edits.forEach((value, key) => {
    const edit = parseKey(key);
    const isOwn = copy > 0 && contains(item, edit.id);
    if (edit.copy === (isOwn ? copy : 0)) {
      view.set(toKey(edit.id, 0, edit.property), value);
    }
  });
  return view;
};

// Each copy number that has edits, with its edits by the keys of the original.
const splitEdits = (edits) => {
  const copies = new Map();
  edits.forEach((value, key) => {
    const { id, copy, property } = parseKey(key);
    if (!copies.has(copy)) copies.set(copy, new Map());
    copies.get(copy).set(toKey(id, 0, property), value);
  });
  return copies;
};

const mergeEdits = (copies) =>
  [...copies].flatMap(([copy, edits]) =>
    [...edits].map(([key, value]) => {
      const { id, property } = parseKey(key);
      return [toKey(id, copy, property), value];
    }),
  );

// Opens edits from before a text was one piece.
export const upgradeEdits = (doc, edits, markText) =>
  mergeEdits(
    [...splitEdits(new Map(edits))].map(([copy, own]) => [
      copy,
      joinTextEdits(doc, own, markText),
    ]),
  );

// The edits to links and words that are still in their text.
const findUsedKeys = (doc, edits) =>
  [...splitEdits(edits)].flatMap(([copy, own]) =>
    mergeEdits([[copy, new Map([...own].filter(([key]) => !isDropped(doc, own, key)))]]).map(
      ([key]) => key,
    ),
  );

// A duplicate starts with the edits of the section it was made from. The layout
// is the one before the duplicate was added.
export const copyEdits = (edits, layout, section, newCopy) => {
  const { items } = section.container;
  const originals = [section, findSeparator(layout, section)].filter(Boolean);
  [...edits].forEach(([key, value]) => {
    const { id, copy, property } = parseKey(key);
    const isCopied = originals.some(
      (entry) => entry.copy === copy && contains(items[entry.index], id),
    );
    if (isCopied) edits.set(toKey(id, newCopy, property), value);
  });
};

// Like describeElement, for an element that may be in a duplicate.
export const describeRef = (doc, containers, ref, edits, logoName) => {
  const { id, copy } = splitRef(ref);
  const item = itemOf(containers, id);
  const view = viewEdits(edits, item, copy);
  const described = describeElement(doc, id, view);
  const element =
    described && describeNewLogo(doc, describeBar(doc, described, view), view, logoName);
  if (!element || !copy) return element && { ...element, id: String(element.id) };
  const copyOf = (nodeId) => (contains(item, nodeId) ? copy : 0);
  return {
    ...element,
    id: joinRef(element.id, copyOf(element.id)),
    fields: element.fields.map((field) => {
      const { id: nodeId, property } = parseKey(field.key);
      return { ...field, key: toKey(nodeId, copyOf(nodeId), property) };
    }),
  };
};

// pictures has the size of each new picture by its link, for those that are known, and
// logoName is the description of a new logo.
export const buildEmail = (
  html,
  edits,
  layout,
  { withIds = false, pictures = new Map(), logoName = "" } = {},
) => {
  const doc = parseEmail(html);
  const addLogos = (view) => addNewLogos(doc, view, { pictures, logoName });
  if (!layout.size) {
    return applyEdits(html, addLogos(addBarSizes(doc, viewEdits(edits, null, 0))), { withIds });
  }
  const containers = findSections(doc);
  const [root] = containers;
  const viewCopies = (id) =>
    findCopies(containers, layout, id).map((copy) =>
      viewEdits(edits, itemOf(containers, id), copy),
    );
  const viewSized = (item, copy) =>
    addLogos(addBarSizes(doc, viewEdits(edits, item, copy), viewCopies));
  const changesFor = (item, copy) =>
    getChanges(doc, viewSized(item, copy), withIds ? ({ id }) => joinRef(id, copy) : null);
  const changes = changesFor(null, 0);

  // Writes one item, with the containers inside it in their new order.
  const writeItem = (item, copy) => {
    if (copy) return splice(html, changesFor(item, copy), item.start, item.end);
    let { start } = item;
    const parts = (item.inner ?? []).map((container) => {
      const before = splice(html, changes, start, container.start);
      start = container.end;
      const items = orderOf(container, layout).map((entry) =>
        writeItem(container.items[entry.index], entry.copy),
      );
      return before + items.join("");
    });
    return parts.join("") + splice(html, changes, start, item.end);
  };
  return writeItem({ start: 0, end: html.length, inner: [root] }, 0);
};

// The keys of the links that lead nowhere yet, in the order of the email. The first
// one is the next after the given key or element, and those before it come last.
export const findUnfinishedLinks = (html, edits, layout, after = null) => {
  const { html: marked, nodes } = parseEmail(
    buildEmail(html, edits, layout, { withIds: true }),
  );
  const read = (node, name) => getAttribute(marked.slice(node.start, node.end), name);
  const keyOf = (node) =>
    `${read(node, "data-edit-id")}:${read(node, "data-edit-link") ?? "href"}`;
  const start = nodes.findIndex(
    (node) =>
      node.isBody && [keyOf(node), read(node, "data-edit-id")].includes(String(after)),
  );
  return [...nodes.slice(start + 1), ...nodes.slice(0, start + 1)]
    .filter((node) => {
      const href = node.isBody && node.tag === "a" ? read(node, "href") : null;
      return href !== null && isUnfinishedLink(decodeEntities(href));
    })
    .map(keyOf);
};

// The length of the longest run that is still in the file's order. A section with
// duplicates is in it once at most.
const countInOrder = (indexes) => {
  const lengths = [];
  indexes.forEach((index, at) => {
    const before = lengths.filter((_, other) => indexes[other] < index);
    lengths[at] = Math.max(0, ...before) + 1;
  });
  return Math.max(0, ...lengths);
};

// How many sections were removed, duplicated or moved, by what the email shows. A
// duplicate takes the place of its original once that is removed. The rows of a
// list do not count once the section around them is removed.
const countSectionChanges = (containers, layout) =>
  containers
    .filter(({ id }) => layout.has(id) && isPresent(containers, layout, id))
    .reduce((count, container) => {
      const isSection = (entry) => isMovable(kindAt(container, entry));
      const indexes = layout.get(container.id).filter(isSection).map(({ index }) => index);
      const kept = new Set(indexes).size;
      const removed = originalOrder(container).filter(isSection).length - kept;
      const duplicated = indexes.length - kept;
      const moved = kept - countInOrder(indexes);
      return count + removed + duplicated + moved;
    }, 0);

// An edit stays in the list when its section, or the link that it was made to, is
// removed, but is not counted.
export const countChanges = (doc, containers, layout, edits) =>
  countSectionChanges(containers, layout) +
  findUsedKeys(doc, edits).filter((key) =>
    isPresent(containers, layout, parseKey(key).ref),
  ).length;
