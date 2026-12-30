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
  joinTextEdits,
  listTexts,
  parseEmail,
  sourceTag,
  splice,
} from "./email-edits.js";
import { findLists, fitRow, writeCards } from "./email-lists.js";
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

// A row with more cells is a line of a list or a price table.
const hasNestedSections = (doc, { parts }) =>
  parts.length >= MIN_NESTED_SECTIONS &&
  parts.every(
    (part) => part.tag !== "tr" || getChildren(doc, part).length === 1,
  );

// Most emails put a footer below a card that holds everything else. The parts
// of that card are the sections people see.
const isMainPart = (doc, stack, total) =>
  hasNestedSections(doc, stack) && countContent(doc, stack.node) > total / 2;

// A large block that is a stack of its own, such as a logo, a banner and offers on one
// background. Its parts are sections too, and the block is one more.
const isLargeBlock = (doc, stack, total) =>
  hasNestedSections(doc, stack) &&
  countContent(doc, stack.node) > total / 3 &&
  stack.parts.every(({ tag }) => tag === "tr");

// A row of colored cells is worth a section. A single line or gap is not.
const isDrawing = (doc, node) =>
  doc.nodes
    .slice(node.id, node.last + 1)
    .filter(({ id }) => describeElement(doc, id)?.id === id).length > 1;

// Returns the containers. The items of each one follow each other without gaps, except
// for cards, which have cells around them:
// - section: what people remove, duplicate and move
// - group: holds other containers, which are the card or the rows of its lists
// - separator: a gap or line between sections
// - fixed: Outlook's own wrappers and hidden text, which never move
//
// An email that was saved before some lists had rows can have a duplicate of the section
// around one. Such a section in the layout stays one piece.
export const findSections = (doc, layout = new Map()) => {
  const containers = [];
  const body = doc.nodes.find(({ tag }) => tag === "body");
  const root = findStack(doc, body);
  const total = countContent(doc, body);

  const addCards = ({ cardRows }) => {
    const items = cardRows
      .flatMap((row) => getChildren(doc, row))
      .map(({ id, last, start, outerEnd }) => ({
        kind: "section",
        start,
        end: outerEnd,
        first: id,
        last,
      }));
    const [{ id, start }] = cardRows;
    const container = {
      id,
      items,
      start,
      end: cardRows.at(-1).outerEnd,
      isList: true,
      cardRows,
    };
    containers.push(container);
    return container;
  };

  // The rows are set for a list, where every row is a section.
  const addContainer = ({ node, rows }) => {
    const items = [];
    let start = node.end;
    const addItem = (kind, end, child) => {
      items.push({ kind, start, end, first: child?.id, last: child?.last });
      start = end;
    };
    const container = { id: node.id, items, start, isList: Boolean(rows), rows };
    containers.push(container);

    getChildren(doc, node).forEach((child) => {
      const gap = doc.html.slice(start, child.start);
      const outlook = [...gap.matchAll(CONDITIONAL_COMMENT_RE)].at(-1);
      if (outlook) addItem("fixed", start + outlook.index + outlook[0].length);

      const hasContent = countContent(doc, child) > 0;
      const isWhole =
        rows || layout.get(node.id)?.some(({ index, copy }) => index === items.length && copy);
      const stack = !isWhole && findStack(doc, child);
      const isMain = stack && isMainPart(doc, stack, total);
      const isBlock = stack && !isMain && isLargeBlock(doc, stack, total);
      const lists = isMain || isBlock || isWhole ? [] : findLists(doc, child);
      if (isHidden(doc, child) || (rows && hasContent && !rows.includes(child))) {
        addItem("fixed", child.outerEnd, child);
      } else if (isMain || isBlock || lists.length) {
        addItem("group", child.outerEnd, child);
        const item = items.at(-1);
        item.inner = lists.length
          ? lists.map((list) => (list.cardRows ? addCards(list) : addContainer(list)))
          : [addContainer(stack)];
        item.isBlock = !isMain;
        item.hasOnlyItems =
          isBlock ||
          (lists.length === 1 &&
            countContent(doc, child) ===
              (lists[0].rows ?? lists[0].cardRows).reduce(
                (count, row) => count + countContent(doc, row),
                0,
              ));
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
// list that is the row or the card, or the block with the list for its heading or total.
export const findSection = (containers, layout, ref) => {
  const { id, copy } = splitRef(ref);
  let block = null;
  for (const container of containers) {
    const index = container.items.findIndex(
      (item) => isMovable(item.kind) && contains(item, id),
    );
    if (index < 0) continue;
    const { kind, first, isBlock } = container.items[index];
    const copyAt = kind === "group" ? 0 : copy;
    const at = orderOf(container, layout).findIndex(
      (entry) => entry.index === index && entry.copy === copyAt,
    );
    if (at < 0) return null;
    const section = { container, index, at, copy: copyAt, ref: joinRef(first, copyAt), block };
    if (kind === "section") return section;
    if (isBlock) block = section;
  }
  return block;
};

export const isCard = ({ container }) => Boolean(container.cardRows);
export const isRow = ({ container }) => container.isList && !container.cardRows;
// A section with others in it, which are the items of its lists or its own parts.
export const isBlock = ({ container, index }) => container.items[index].kind === "group";
// One of those, to name it: { container } for isCard and isRow.
export const getInner = ({ container, index }) => ({
  container: container.items[index].inner[0],
});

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
  // item of a list takes the block along, unless that shows something else too.
  if (order.filter(isSection).length < 2) {
    const hasOnlyItems = block?.container.items[block.index].hasOnlyItems;
    return hasOnlyItems ? removeSection(layout, block) : null;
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
  // A heading or a total next to a row had no line there before either.
  const isEdge = (entry) => !entry || (container.isList && kindAt(container, entry) === "fixed");
  const isBetween = lines.length === 1 && !isEdge(before) && !isEdge(after);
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

// A block cannot be duplicated, since what is in it already can.
export const duplicateSection = (layout, section, copy) => {
  if (isBlock(section)) return null;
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

// Gives the edits of a duplicate to the original, which is not in the email anymore.
export const moveEdits = (edits, { container, index, copy }) => {
  const item = container.items[index];
  const own = [...edits].filter(([key]) => contains(item, parseKey(key).id));
  own.filter(([key]) => !parseKey(key).copy).forEach(([key]) => edits.delete(key));
  own
    .filter(([key]) => parseKey(key).copy === copy)
    .forEach(([key, value]) => {
      const { id, property } = parseKey(key);
      edits.set(toKey(id, 0, property), value);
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
  // The rows of a list that need another line or gap in the place they have now. They go
  // first, so that a color for the row still counts.
  const listSpacings = (copy) =>
    containers
      .filter(({ id, rows }) => rows && layout.has(id))
      .flatMap((container) => {
        const order = layout.get(container.id).filter(({ index }) =>
          isMovable(container.items[index].kind),
        );
        return order.flatMap((entry, at) => {
          if (entry.copy !== copy) return [];
          const row = doc.nodes[container.items[entry.index].first];
          const place = { isFirst: at === 0, isLast: at === order.length - 1 };
          return fitRow(doc, container.rows, row, place);
        });
      })
      .map(([id, spacing]) => [toKey(id, 0, "spacing"), spacing]);
  const viewSized = (item, copy) => {
    const view = addLogos(addBarSizes(doc, viewEdits(edits, item, copy), viewCopies));
    return new Map([...listSpacings(copy), ...view]);
  };
  const changesFor = (item, copy) =>
    getChanges(doc, viewSized(item, copy), withIds ? ({ id }) => joinRef(id, copy) : null);
  const changes = changesFor(null, 0);

  // The card in a cell, without the cell.
  const writeCard = (item, copy) => {
    const { id, end, innerEnd } = doc.nodes[item.first];
    const own = copy ? changesFor(item, copy) : changes;
    return { id: withIds && joinRef(id, copy), html: splice(html, own, end, innerEnd) };
  };

  // Writes one item, with the containers inside it in their new order.
  const writeItem = (item, copy) => {
    if (copy) return splice(html, changesFor(item, copy), item.start, item.end);
    let { start } = item;
    const parts = (item.inner ?? []).map((container) => {
      const before = splice(html, changes, start, container.start);
      start = container.end;
      return before + writeContainer(container);
    });
    return parts.join("") + splice(html, changes, start, item.end);
  };
  const writeContainer = (container) => {
    const { id, items, start, end, cardRows } = container;
    if (!cardRows) {
      return orderOf(container, layout)
        .map(({ index, copy }) => writeItem(items[index], copy))
        .join("");
    }
    if (!layout.has(id)) return splice(html, changes, start, end);
    const cards = layout.get(id).map(({ index, copy }) => writeCard(items[index], copy));
    return writeCards(doc, cardRows, cards);
  };
  return writeItem({ start: 0, end: html.length, inner: [root] }, 0);
};

// The links of the email, which has its edits and ids here, in the order of the email. Each
// has its key, its address, and the words that people know it by, which can be those of its
// picture.
export const findLinks = ({ html, nodes }) => {
  const read = (node, name) => getAttribute(html.slice(node.start, node.end), name);
  const isLink = (node) => node.isBody && node.tag === "a" && read(node, "href") !== null;
  const readWords = (node) => {
    const inner = html.slice(node.end, node.innerEnd).replace(/<!--[\s\S]*?-->/g, "");
    const words = decodeEntities(inner.replace(/<[^>]*>/g, " "));
    const pictures = nodes
      .slice(node.id + 1, node.last + 1)
      .filter(({ tag }) => tag === "img")
      .map((image) => decodeEntities(read(image, "alt") ?? ""));
    return [words, ...pictures].map((text) => text.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  };
  return nodes.filter(isLink).map((node) => ({
    key: `${read(node, "data-edit-id")}:${read(node, "data-edit-link") ?? "href"}`,
    link: decodeEntities(read(node, "href")),
    words: readWords(node),
  }));
};

export const toPlaceKey = ({ container, index }) => `${container.id}:${index}`;

// The longest run that is still in the file's order. A section with duplicates is in it
// once at most. Two sections that changed places can both be the one that moved, so those
// that people did not move themselves count first.
const findInOrder = (indexes, isMovedByHand) => {
  const score = (run) =>
    run.length + run.filter((index) => !isMovedByHand(index)).length * indexes.length;
  const pickBest = (runs) =>
    runs.reduce((best, run) => (score(run) > score(best) ? run : best), []);
  const runs = [];
  indexes.forEach((index) => {
    runs.push([...pickBest(runs.filter((run) => run.at(-1) < index)), index]);
  });
  return pickBest(runs);
};

// What was removed, duplicated or moved, by what the email shows. A duplicate takes the
// place of its original once that is removed. The rows of a list are left out once the
// section around them is removed. Each change has its container, and:
// - removed: the index of the item
// - copied: the index of the item, with its copy number
// - moved: the entries of the sections that are out of the file's order
//
// moves has the sections that people moved, by toPlaceKey.
export const findSectionChanges = (containers, layout, moves = new Set()) =>
  containers
    .filter(({ id }) => layout.has(id) && isPresent(containers, layout, id))
    .flatMap((container) => {
      const isSection = (entry) => isMovable(kindAt(container, entry));
      const sections = layout.get(container.id).filter(isSection);
      const indexes = sections.map(({ index }) => index);
      const isKept = ({ index }) => indexes.includes(index);
      const isExtra = ({ index, copy }, at) =>
        copy > 0 &&
        sections.some(
          (other, place) => other.index === index && (!other.copy || (place < at && other.copy)),
        );
      const inOrder = findInOrder(indexes, (index) => moves.has(toPlaceKey({ container, index })));
      const moved = sections.filter(
        ({ index }, at) => !inOrder.includes(index) && indexes.indexOf(index) === at,
      );
      return [
        ...(moved.length ? [{ kind: "moved", container, moved }] : []),
        ...originalOrder(container)
          .filter((entry) => isSection(entry) && !isKept(entry))
          .map(({ index }) => ({ kind: "removed", container, index })),
        ...sections.filter(isExtra).map(({ index, copy }) => ({ kind: "copied", container, index, copy })),
      ];
    });

// The moves that still say something: one that is back in its place would give its name to
// the next move. While a section is removed nothing is sure, because it can come back.
export const findCurrentMoves = (containers, layout, moves) => {
  const changes = findSectionChanges(containers, layout, moves);
  const moved = changes.flatMap(({ container, moved: entries = [] }) =>
    entries.map(({ index }) => toPlaceKey({ container, index })),
  );
  const isOpen = ({ id }) =>
    !isPresent(containers, layout, id) ||
    changes.some(({ kind, container }) => kind === "removed" && container.id === id);
  const open = containers.filter(isOpen).map(({ id }) => `${id}:`);
  return new Set(
    [...moves].filter((key) => moved.includes(key) || open.some((id) => key.startsWith(id))),
  );
};

// The layout with these sections in this order, and the lines and gaps that the file has
// between them.
const arrangeSections = (layout, container, sections) => {
  const find = (order, index) => ({
    container,
    index,
    copy: 0,
    at: orderOf(container, order).findIndex((entry) => entry.index === index && !entry.copy),
  });
  let next = withOrder(layout, container, originalOrder(container));
  sections
    .filter(({ copy }) => copy)
    .forEach(({ index, copy }) => {
      next = duplicateSection(next, find(next, index), copy);
    });
  originalOrder(container)
    .filter((entry) => isMovable(kindAt(container, entry)))
    .filter(({ index }) => !sections.some((entry) => entry.index === index && !entry.copy))
    .forEach(({ index }) => {
      next = removeSection(next, find(next, index));
    });
  const left = [...sections];
  const order = orderOf(container, next).map((entry) =>
    isMovable(kindAt(container, entry)) ? placeIn(entry, left.shift()) : entry,
  );
  return withOrder(next, container, order);
};

const listSections = (layout, container) =>
  orderOf(container, layout).filter((entry) => isMovable(kindAt(container, entry)));

// For a section that is about to be removed, the index of the section before it, or -1 for
// the first place.
export const findPlaceBefore = (layout, { container, index, copy }) => {
  const sections = listSections(layout, container);
  const at = sections.findIndex((entry) => entry.index === index && entry.copy === copy);
  return sections[at - 1]?.index ?? -1;
};

// Where a removed section comes back: in the place that people moved it to, or else between
// its neighbors in the file that nobody moved. Those can have others between them, and then
// it goes back behind the same one if it can.
const findReturn = (sections, container, index, { places, moves }) => {
  const isMovedByHand = (other) => moves.has(toPlaceKey({ container, index: other }));
  const indexes = sections.map((entry) => entry.index);
  const before = places.get(toPlaceKey({ container, index }));
  const place = before === -1 ? 0 : indexes.lastIndexOf(before) + 1 || null;
  if (place !== null && isMovedByHand(index)) return place;
  const stayed = indexes.filter((other) => !isMovedByHand(other));
  const inOrder = findInOrder(stayed, () => false);
  const last = inOrder.findLast((other) => other < index);
  const next = inOrder.find((other) => other > index);
  const start = last === undefined ? 0 : indexes.lastIndexOf(last) + 1;
  const end = next === undefined ? indexes.length : indexes.indexOf(next);
  if (place !== null && start <= place && place <= end) return place;
  return last === undefined ? end : start;
};

// Takes back one change of findSectionChanges, and returns the new layout. places has what
// findPlaceBefore returned for the sections that were removed, and moves those that people
// moved, both by toPlaceKey.
export const revertSectionChange = (containers, layout, history, { kind, container, index, copy }) => {
  const sections = listSections(layout, container);
  if (kind === "copied") {
    return removeSection(layout, findSection(containers, layout, joinRef(container.items[index].first, copy)));
  }
  if (kind === "moved") {
    sections.sort((a, b) => a.index - b.index || a.copy - b.copy);
    return arrangeSections(layout, container, sections);
  }
  const at = findReturn(sections, container, index, history);
  return arrangeSections(layout, container, sections.toSpliced(at, 0, { index, copy: 0 }));
};

// The keys of the edits that show in the email. An edit stays in the list when its
// section, or the link that it was made to, is removed.
export const listShownEdits = (doc, containers, layout, edits) =>
  findUsedKeys(doc, edits).filter((key) => isPresent(containers, layout, parseKey(key).ref));

// The element that has a field for this key. People change the link or the background of
// a button on the button, and those can be on an element around it.
export const describeOwner = (doc, containers, key, edits, logoName) => {
  const { id, copy, ref } = parseKey(key);
  const { last } = doc.nodes[id];
  for (let inner = last; inner > id; inner -= 1) {
    const element = describeRef(doc, containers, joinRef(inner, copy), edits, logoName);
    if (element?.id !== ref && element?.fields.some((field) => field.key === key)) return element;
  }
  return describeRef(doc, containers, ref, edits, logoName);
};

// The first words in a section, or in this duplicate of it, as people changed them, or the description of
// its first picture.
export const describeItem = (doc, item, copy, allEdits) => {
  const { first, last } = item;
  const edits = viewEdits(allEdits, item, copy);
  const isInside = ({ key }) => first <= parseKey(key).id && parseKey(key).id <= last;
  const texts = listTexts(doc)
    .filter(isInside)
    .map(({ key, value }) => toText(edits.get(key) ?? value).trim());
  const pictures = doc.nodes
    .slice(first, last + 1)
    .filter(({ tag }) => tag === "img")
    .map((node) => decodeEntities(getAttribute(sourceTag(doc, node), "alt") ?? "").trim());
  // An icon can be a text, such as a check mark.
  const words = [...texts, ...pictures].filter(Boolean);
  const names = words.filter((text) => /[\p{L}\p{N}]{2}/u.test(text));
  // The discount on a product comes before its name.
  return names.find((text) => !/^\d+% off$/i.test(text)) ?? names[0] ?? words[0] ?? "";
};
