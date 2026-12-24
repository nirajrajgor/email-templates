// Removes, duplicates and moves whole sections of an email.
//
// A section keeps the element ids it has in the file, wherever it ends up, so
// the edits made to it need no updates when the order changes. A duplicate has
// the same ids with its copy number behind them: "12" becomes "12~1".
//
// The layout is a Map of container id to the order of its items. It holds only
// the containers that changed, so an empty layout is the original email.

import {
  applyEdits,
  countContent,
  describeElement,
  getChanges,
  isHidden,
  parseEmail,
  splice,
} from "./email-edits.js";

const BLOCK_TAGS = new Set(
  "center div h1 h2 h3 h4 h5 h6 hr ol p table ul".split(" "),
);
const CONDITIONAL_COMMENT_RE = /<!--\s*(?:\[if|<!\[endif)[\s\S]*?-->/gi;
// Fewer parts than this inside a section are its content, not sections.
const MIN_NESTED_SECTIONS = 4;

const getChildren = ({ nodes }, node) =>
  nodes
    .slice(node.id + 1, node.last + 1)
    .filter(({ parent }) => parent === node.id);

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

// A row of colored cells is worth a section. A single line or gap is not.
const isDrawing = (doc, node) =>
  doc.nodes
    .slice(node.id, node.last + 1)
    .filter(({ id }) => describeElement(doc, id)?.id === id).length > 1;

// Returns the containers. The items of each one follow each other without gaps:
// - section: what people remove, duplicate and move
// - group: holds another container, and others can move past it
// - separator: a gap or line between sections
// - fixed: Outlook's own wrappers and hidden text, which never move
export const findSections = (doc) => {
  const containers = [];
  const body = doc.nodes.find(({ tag }) => tag === "body");
  const root = body && findStack(doc, body);
  if (!root) return containers;
  const total = countContent(doc, body);

  const addContainer = ({ node }) => {
    const items = [];
    let start = node.end;
    const addItem = (kind, end, child) => {
      items.push({ kind, start, end, first: child?.id, last: child?.last });
      start = end;
    };
    const container = { id: node.id, items, start };
    containers.push(container);

    getChildren(doc, node).forEach((child) => {
      const gap = doc.html.slice(start, child.start);
      const outlook = [...gap.matchAll(CONDITIONAL_COMMENT_RE)].at(-1);
      if (outlook) addItem("fixed", start + outlook.index + outlook[0].length);

      const hasContent = countContent(doc, child) > 0;
      const stack = hasContent && findStack(doc, child);
      if (isHidden(doc, child)) {
        addItem("fixed", child.outerEnd, child);
      } else if (stack && isMainPart(doc, stack, total)) {
        addItem("group", child.outerEnd, child);
        items.at(-1).container = addContainer(stack);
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

// Copy numbers are never used twice, so a removed duplicate cannot lend its
// edits to a new one.
export const createArrangement = () => ({
  layout: new Map(),
  copyCount: 0,
});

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

// Finds the section around an element, or null for the page and the card.
export const findSection = (containers, layout, ref) => {
  const { id, copy } = splitRef(ref);
  for (const container of containers) {
    const index = container.items.findIndex(
      (item) => item.kind === "section" && contains(item, id),
    );
    if (index < 0) continue;
    const at = orderOf(container, layout).findIndex(
      (entry) => entry.index === index && entry.copy === copy,
    );
    if (at < 0) return null;
    const { first } = container.items[index];
    return { container, index, at, copy, ref: joinRef(first, copy) };
  }
  return null;
};

// The copy numbers that an element is in the email with, where 0 is the original.
const findCopies = (containers, layout, id) => {
  for (const container of containers) {
    const index = container.items.findIndex(
      (item) => item.kind !== "group" && contains(item, id),
    );
    if (index < 0) continue;
    return orderOf(container, layout)
      .filter((entry) => entry.index === index)
      .map(({ copy }) => copy);
  }
  return [0];
};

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
      const value = (edits.get(key) ?? source).trim();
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
const isMovable = (kind) => kind === "section" || kind === "group";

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

export const removeSection = (layout, { container, at, copy }) => {
  const isSection = (entry) => isMovable(kindAt(container, entry));
  const isSeparator = (entry) => kindAt(container, entry) === "separator";
  let order = orderOf(container, layout);
  // An empty table can still take up space, so its last section stays.
  if (order.filter(isSection).length < 2) return null;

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

  // Leave no double line, and none at the start or end.
  const place = order.indexOf(removed);
  const [before, after] = [order[place - 1], order[place + 1]];
  const lines = [before, after].filter(isSeparator);
  const isBetween = lines.length === 1 && before && after;
  const extraLine = isBetween ? null : (lines.find((line) => line.copy) ?? lines[0]);
  return withOrder(
    layout,
    container,
    order.filter((entry) => entry !== removed && entry !== extraLine),
  );
};

// A duplicate brings the line or gap next to its section along.
const findSeparator = (layout, { container, at }) => {
  const order = orderOf(container, layout);
  return [order[at - 1], order[at + 1]].find(
    (entry) => kindAt(container, entry) === "separator",
  );
};

export const duplicateSection = (layout, section, copy) => {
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
    .find((item) => !item.container && contains(item, id));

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
export const describeRef = (doc, containers, ref, edits) => {
  const { id, copy } = splitRef(ref);
  const item = itemOf(containers, id);
  const element = describeElement(doc, id, viewEdits(edits, item, copy));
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

// Calls render for each item in its new order, and joins what it returns.
const renderLayout = ({ containers, layout, render, join }) => {
  const renderContainer = (container) =>
    join(
      orderOf(container, layout).map(({ index, copy }) => {
        const item = container.items[index];
        return render(item, copy, item.container && (() => renderContainer(item.container)));
      }),
    );
  return renderContainer(containers[0]);
};

// Keeps one result for each copy, since every section of it needs the same one.
const createCopyCache = (edits, compute) => {
  const cache = new Map();
  return (item, copy) => {
    const key = copy ? joinRef(item.first, copy) : "";
    if (!cache.has(key)) cache.set(key, compute(viewEdits(edits, item, copy), item, copy));
    return cache.get(key);
  };
};

export const buildEmail = (html, edits, layout, { withIds = false } = {}) => {
  if (!layout.size) return applyEdits(html, viewEdits(edits, null, 0), { withIds });
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const changesFor = createCopyCache(edits, (view, item, copy) =>
    getChanges(doc, view, withIds ? ({ id }) => joinRef(id, copy) : null),
  );
  const changes = changesFor(null, 0);
  const sections = renderLayout({
    containers,
    layout,
    join: (parts) => parts.join(""),
    render: (item, copy, renderInner) =>
      renderInner
        ? splice(html, changes, item.start, item.container.start) +
          renderInner() +
          splice(html, changes, item.container.end, item.end)
        : splice(html, changesFor(item, copy), item.start, item.end),
  });
  const [root] = containers;
  return (
    splice(html, changes, 0, root.start) +
    sections +
    splice(html, changes, root.end)
  );
};

// The fewest sections that have to move to get from the file's order to this
// one: all but the longest run that is still in order.
const findMoved = (indexes) => {
  const runs = [];
  indexes.forEach((index) => {
    const best = runs
      .filter((run) => run.at(-1) < index)
      .reduce((a, b) => (b.length > a.length ? b : a), []);
    runs.push([...best, index]);
  });
  const longest = runs.reduce((a, b) => (b.length > a.length ? b : a), []);
  return indexes.filter((index) => !longest.includes(index));
};

// How many sections were removed, duplicated or moved.
const countSectionChanges = (containers, layout) =>
  containers
    .filter(({ id }) => layout.has(id))
    .reduce((count, container) => {
      const isSection = ({ index }) => container.items[index].kind === "section";
      const order = layout.get(container.id).filter((entry) => isMovable(kindAt(container, entry)));
      const kept = order.filter(({ copy }) => !copy).map(({ index }) => index);
      const total = originalOrder(container).filter(isSection).length;
      const left = order.filter((entry) => !entry.copy && isSection(entry)).length;
      return count + (total - left) + (order.length - kept.length) + findMoved(kept).length;
    }, 0);

// An edit stays in the list when its section is removed, but is not counted.
export const countChanges = (containers, layout, edits) =>
  countSectionChanges(containers, layout) +
  [...edits.keys()].filter((key) =>
    isPresent(containers, layout, parseKey(key).ref),
  ).length;
