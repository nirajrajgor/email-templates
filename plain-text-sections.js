// Carries section changes over to the plain-text copy of an email.
//
// The plain-text files are written by hand and follow the order of the email,
// with some lines added and some left out. Each paragraph is given to the
// section it shares the most words with, without ever going back in the order.

import {
  findInboxPreview,
  getAttribute,
  getPlainTextChanges,
  locateInboxPreview,
  parseEmail,
  readText,
  sourceTag,
  splice,
} from "./email-edits.js";
import {
  contains,
  createCopyCache,
  findSections,
  isPresent,
  listSectionChanges,
  parseKey,
  renderLayout,
  toKey,
  viewEdits,
} from "./email-sections.js";

const PARAGRAPH_RE = /\S(?:.|\r?\n(?!\s*(?:\n|$)))*/g;
const PLACEHOLDER_LINK_RE = /\[add ([^\]\n]*?)(?: url)?\]/gi;
// A link is written as "Label:" with its target on the next line.
const LINK_LINE_RE = /(:[ \t]*\r?\n[ \t]*)(\{\{[^}\n]+\}\}|\$\{[^}\n]+\}|https?:\S+)/g;
// A section without a link can still mention what a link says.
const NO_LINK_PENALTY = 0.2;
const FILLED_IN_WEIGHT = 2;

// A value that the email tool fills in, such as {{ .Token }}, counts as a word.
const WORD_RE = /\{\{[^}\n]+\}\}|\$\{[^}\n]+\}|[\p{L}\p{N}]+/gu;
const toWords = (text) => text.toLowerCase().match(WORD_RE) ?? [];
const toPhrase = (text) => ` ${toWords(text).join(" ")} `;

const readSection = (doc, item) => {
  const nodes = doc.nodes.slice(item.first, item.last + 1);
  const texts = nodes.flatMap((node) =>
    node.texts.map((range) => readText(doc, range)),
  );
  const alts = nodes
    .filter(({ tag }) => tag === "img")
    .map((node) => getAttribute(sourceTag(doc, node), "alt") ?? "");
  return {
    item,
    phrases: texts.map(toPhrase).filter((phrase) => phrase.trim()),
    alts: alts.map(toPhrase),
    phrase: toPhrase([...texts, ...alts].join(" ")),
    words: new Set([...texts, ...alts].flatMap(toWords)),
    hasLink: nodes.some(({ tag }) => tag === "a"),
  };
};

const readParagraphs = (plainText, from) =>
  [...plainText.slice(from).matchAll(PARAGRAPH_RE)].map((match) => {
    const text = match[0].trimEnd();
    const start = from + match.index;
    const words = text
      .replace(PLACEHOLDER_LINK_RE, "")
      .replace(LINK_LINE_RE, "$1");
    return {
      start,
      end: start + text.length,
      text,
      words: new Set(toWords(words)),
      isLink: words !== text,
      links: [...text.matchAll(PLACEHOLDER_LINK_RE), ...text.matchAll(LINK_LINE_RE)]
        .map((link) => toWords(link.at(-1))),
    };
  });

// A title that only the plain text has, such as "Cart items", belongs to the
// paragraph below it. A few words out of a longer sentence do not count as one
// that the email has.
const isOwnTitle = ({ text }, sections) => {
  const title = toPhrase(text);
  const isFragment = (phrase) => phrase !== title && phrase.includes(title);
  return (
    /^[^\d\n:]*[^\d\n:.!?]$/.test(text) &&
    !sections.some(
      ({ phrase, phrases }) => phrase.includes(title) && !phrases.some(isFragment),
    )
  );
};

const assignParagraphs = (paragraphs, sections) => {
  const countSections = (word) =>
    sections.filter(({ words }) => words.has(word)).length;
  const getScore = (paragraph, { words, hasLink }) => {
    const score = [...paragraph.words]
      .filter((word) => words.has(word))
      .reduce((sum, word) => {
        const weight = /^[{$]/.test(word) ? FILLED_IN_WEIGHT : 1;
        return sum + weight / countSections(word) ** 2;
      }, 0);
    return paragraph.isLink && !hasLink ? score * NO_LINK_PENALTY : score;
  };

  // best[p][s] is the highest total for the paragraphs from p on, when they can
  // only go to the sections from s on.
  const best = paragraphs.map(() => []);
  best.push(sections.map(() => 0));
  const isHere = paragraphs.map(() => []);
  for (let p = paragraphs.length - 1; p >= 0; p -= 1) {
    for (let s = sections.length - 1; s >= 0; s -= 1) {
      const score = getScore(paragraphs[p], sections[s]);
      const here = score + best[p + 1][s];
      const later = best[p][s + 1] ?? -1;
      isHere[p][s] = score > 0 ? here >= later : here > later;
      best[p][s] = Math.max(here, later);
    }
  }

  let s = 0;
  const assigned = paragraphs.map((_, p) => {
    while (!isHere[p][s]) s += 1;
    return s;
  });
  for (let p = paragraphs.length - 2; p >= 0; p -= 1) {
    if (isOwnTitle(paragraphs[p], sections)) assigned[p] = assigned[p + 1];
  }
  return assigned;
};

// Returns the part of the plain text that belongs to each section, by the id of
// its first element. isShared marks a part that also has text of another
// section, or a section whose text ended up elsewhere. linkFrom is the section
// whose part has the only copy of a link that this section shows too.
export const mapPlainText = (plainText, doc, containers) => {
  const preview = findInboxPreview(doc);
  const from =
    (preview &&
      locateInboxPreview(plainText, readText(doc, preview.texts[0]))?.end) ??
    0;
  const sections = containers
    .flatMap(({ items }) => items.filter(({ kind }) => kind === "section"))
    .sort((a, b) => a.start - b.start)
    .map((item) => readSection(doc, item));
  const paragraphs = readParagraphs(plainText, from);
  const assigned = assignParagraphs(paragraphs, sections);

  const parts = sections.map(({ item, phrases }, index) => {
    const own = paragraphs.filter((_, p) => assigned[p] === index);
    return {
      first: item.first,
      last: item.last,
      start: own[0]?.start ?? null,
      end: own.at(-1)?.end ?? null,
      phrase: toPhrase(own.map(({ text }) => text).join("\n")),
      links: own.flatMap(({ links }) => links),
      isShared: phrases.length > 0 && !own.length,
    };
  });
  const findNearest = (index, isMatch) =>
    parts.slice(0, index).findLast(isMatch) ?? parts.slice(index + 1).find(isMatch);
  sections.forEach(({ phrases, alts, words }, index) => {
    const part = parts[index];
    // Short texts such as "View order" can be in several sections.
    [...phrases, ...alts]
      .filter((phrase) => toWords(phrase).length > 1)
      .filter((phrase) => !part.phrase.includes(phrase))
      .forEach((phrase) => {
        const other = findNearest(index, (candidate) =>
          candidate.phrase.includes(phrase) &&
          !sections[parts.indexOf(candidate)].phrase.includes(phrase),
        );
        if (!other) return;
        other.isShared = true;
        part.isShared = true;
      });
    // "Button not working? Use this link" is often left out of the plain text,
    // which then has the link only with the button.
    if (part.start === null) {
      part.linkFrom = findNearest(index, ({ links }) =>
        links.some((link) => link.length && link.every((word) => words.has(word))),
      )?.first;
    }
  });
  return { from, parts: new Map(parts.map((part) => [part.first, part])) };
};

// A removed section whose text is shared goes back to where it was, below the
// item that it follows in the file.
const restoreShared = (layout, containers, isShared) => {
  const next = new Map(layout);
  containers.forEach(({ id, items }) => {
    if (!layout.has(id)) return;
    const order = layout
      .get(id)
      .filter(({ index, copy }) => !copy || !isShared(items[index]));
    items.forEach((item, index) => {
      if (!isShared(item)) return;
      if (order.some((entry) => entry.index === index && !entry.copy)) return;
      const at = order.findLastIndex((entry) => entry.index < index && !entry.copy);
      order.splice(at + 1, 0, { index, copy: 0 });
    });
    next.set(id, order);
  });
  return next;
};

// What the email itself says in a section, for one that has no lines of its own.
const writeSection = (doc, { first, last }, edits) =>
  doc.nodes
    .slice(first, last + 1)
    .flatMap((node) =>
      node.texts.map(
        (range, index) =>
          edits.get(toKey(node.id, 0, `text${index}`)) ?? readText(doc, range),
      ),
    )
    .filter((text) => text.trim())
    .join("\n");

// missed holds the keys of the edits, and "section:id" for each section with a
// change, that the plain text does not have. A move can be seen from both of the
// sections that traded places, so missedCount is what to tell people.
export const buildPlainText = (plainText, html, edits, layout) => {
  if (!edits.size && !layout.size) {
    return { text: plainText, missed: new Set(), missedCount: 0 };
  }
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const missed = new Set();
  // The edits of a removed section are only kept for an undo.
  const shown = new Map(
    [...edits].filter(([key]) => isPresent(containers, layout, parseKey(key).ref)),
  );
  const changesFor = createCopyCache(shown, (view, item, copy) => {
    const result = getPlainTextChanges(plainText, doc, view);
    result.missed.forEach((viewKey) => {
      const { id, property } = parseKey(viewKey);
      if (copy && !contains(item, id)) return;
      missed.add(toKey(id, copy, property));
    });
    return result.changes;
  });
  const changes = changesFor(null, 0);
  if (!layout.size) {
    return { text: splice(plainText, changes), missed, missedCount: missed.size };
  }

  const { from, parts } = mapPlainText(plainText, doc, containers);
  const present = new Set();
  renderLayout({
    containers,
    layout,
    join: () => "",
    render: ({ first }, copy, renderInner) => {
      present.add(first);
      return renderInner?.();
    },
  });
  // Without the section that had its link, a section gets lines of its own.
  const isWritten = ({ linkFrom }) => linkFrom !== undefined && !present.has(linkFrom);
  // Asks about all sections inside when the item is a group.
  const isShared = (item) =>
    [...parts.values()].some(
      (part) => part.isShared && !isWritten(part) && contains(item, part.first),
    );

  const join = (texts) => texts.filter((text) => text.trim()).join("\n\n");
  const sections = renderLayout({
    containers,
    layout: restoreShared(layout, containers, isShared),
    join,
    render: (item, copy, renderInner) => {
      if (renderInner) return renderInner();
      const part = parts.get(item.first);
      if (part && isWritten(part)) {
        return writeSection(doc, item, viewEdits(shown, item, copy));
      }
      return part && part.start !== null
        ? splice(plainText, changesFor(item, copy), part.start, part.end)
        : "";
    },
  });
  const text = join([splice(plainText, changes, 0, from), sections]);

  // Rendering a duplicate can add its edits to missed, so this comes after it.
  const written = [...parts.values()].filter(isWritten);
  missed.forEach((key) => {
    const { id, property } = parseKey(key);
    const isText = property.startsWith("text");
    if (isText && written.some((part) => contains(part, id))) missed.delete(key);
  });
  let missedCount = missed.size;
  listSectionChanges(containers, layout).forEach(({ ref, item, crossed = [] }) => {
    const others = crossed.filter((other) => isShared(item) || isShared(other));
    if (!others.length && !isShared(item)) return;
    missedCount += 1;
    missed.add(`section:${ref}`);
    others.forEach(({ first }) => missed.add(`section:${first}`));
  });
  return { text: `${text}\n`, missed, missedCount };
};
