// Writes the plain text of an email from its HTML, so the two always match.
//
// The email becomes blocks, which a blank line separates. A block has lines, and
// - isLink: only a link, with its label and address on lines of their own
// - isRow: lines of a table or list, which follow each other without a blank line
// - isTitle: a heading
//
// The rules are about how emails are built, never about one template.

import {
  decodeEntities,
  findInboxPreview,
  getAttribute,
  isHidden,
  parseEmail,
  readText,
  sourceTag,
} from "./email-edits.js";

const INLINE_TAGS = new Set(
  "a b br code del em font i img s small span strong sub sup u".split(" "),
);
const NO_ADDRESS = "[add link]";
// A longer line is a sentence, and not one of a few facts beside each other.
const MAX_FACT = 60;
const MAX_FACTS = 6;

const hasWords = (text) => /[\p{L}\p{N}]|\{\{|\$\{/u.test(text);
const isSide = (style) => /display:\s*(?:inline-block|table-cell)/i.test(style);
const isStruck = (style) => /line-through/i.test(style);
const MARKER_RE = /^(?:[•✓✔–-]|\d\.?)$/;
// An avatar without a picture, such as "MC" beside "Maya Chen".
const isInitials = (mark, name) =>
  /^\p{Lu}{1,2}$/u.test(mark) &&
  name
    .split(" ")
    .map(([letter]) => letter)
    .join("")
    .startsWith(mark);

const joinFacts = (facts) =>
  facts.reduce((all, fact) => {
    // "St." is not the end of a sentence.
    const isEnded = /[:!?,]$|\p{L}{3}\.$/u.test(all);
    return `${all}${isEnded ? "" : ","} ${fact}`;
  });

const NUMBER_RE = /^[~<>+−-]?[$€£]?\d[\d.,]*[%+km]?$/i;
const MONTH_RE = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i;
const startsWithNumber = (text) => /^[^\p{L}]?[$€£]?\d/u.test(text);
const startsLowercase = (text) => /^\p{Ll}+(?:\s|$)/u.test(text);

// Writes a few short lines as one: "Signups: 312, up from 289". The label can
// also come last, as below a bar of a chart: "Mon: 1,180".
const toFact = (lines) => {
  const [first, second, ...rest] = lines;
  if (!second) return first;
  if (NUMBER_RE.test(first) && !/^\p{Ll}|\d/u.test(lines.at(-1))) {
    return `${lines.at(-1)}: ${joinFacts(lines.slice(0, -1))}`;
  }
  // "$48.00 per month", "Free shipping", "Nov 12" and "#1 Rated".
  const isPhrase =
    startsLowercase(second) || MONTH_RE.test(first) || /^\S*\d\S*$/.test(first);
  if (isPhrase) return joinFacts([`${first} ${second}`, ...rest]);
  if (startsWithNumber(first) || /[:.!?,]$/.test(first)) return joinFacts(lines);
  return joinFacts([`${first}: ${second}`, ...rest]);
};

// The price to pay comes before the one that is crossed out.
const orderPrices = (line) =>
  line[0]?.isStruck && line[1]?.text ? [line[1], line[0], ...line.slice(2)] : line;

// A link that shows its own address, or a phone number without the country.
const isPhone = (text) => /^[+\d\s().-]+$/.test(text);
const isSameAddress = (label, address) =>
  isPhone(label) && isPhone(address)
    ? address.replace(/\D/g, "").endsWith(label.replace(/\D/g, ""))
    : label.replace(/^https?:\/\//, "") === address.replace(/^https?:\/\//, "");

const mergeRows = (blocks) =>
  blocks.reduce((merged, block) => {
    const last = merged.at(-1);
    const isSameTable = !last?.isDone && !block.isDone;
    if (last?.isRow && block.isRow && isSameTable) last.lines.push(...block.lines);
    else merged.push({ ...block, lines: [...block.lines] });
    return merged;
  }, []);

const writeLink = ({ label, address }) =>
  isSameAddress(label, address)
    ? [label]
    : [`${label}${label.endsWith("?") ? "" : ":"}`, address];

// Links beside each other can have one address, such as a picture and its name, or
// "Manage preferences" and "Unsubscribe". It is written once, after all the names.
const joinSameLinks = (all) =>
  all.flatMap((link, index) => {
    if (link.address === NO_ADDRESS) return [link];
    const same = all.filter(({ address }) => address === link.address);
    if (all.indexOf(same[0]) !== index) return [];
    const label = [...new Set(same.map((item) => item.label))].join(", ");
    return [{ ...link, label, isPicture: link.isPicture && same.length === 1 }];
  });

const toLinkBlocks = (all) => {
  const links = joinSameLinks(all);
  return links.length > 1
    ? [{ isRow: true, lines: links.map((link) => writeLink(link).join(" ")) }]
    : links.map((link) => ({ isLink: true, link, lines: writeLink(link) }));
};

// The picture of a product often links to it, with the name below it.
const toCard = (blocks) => {
  const lines = [];
  blocks.forEach(({ link, lines: own }, index) => {
    const [before, after] = [blocks[index - 1], blocks[index + 1]];
    if (link?.isPicture && after && !after.link) {
      lines.push(...writeLink({ ...link, label: after.lines[0] }));
    } else {
      lines.push(...(before?.link?.isPicture && !link ? own.slice(1) : own));
    }
  });
  return { lines };
};

// A picture is left out when the text link below it goes to the same place. Links
// that have no address yet must also have the same name.
const isRepeatedPicture = ({ link, lines }, next) =>
  link?.isPicture &&
  !next?.link?.isPicture &&
  next?.lines[1] === link.address &&
  (link.address !== NO_ADDRESS || next.lines[0] === lines[0]);

// Side by side content is read one cell after the other.
const joinCells = (cells) => {
  if (cells.length < 2) return cells.flat();
  const [marker, ...others] = cells;
  const mark = marker.length === 1 && marker[0].lines.length === 1 ? marker[0].lines[0] : "";
  if (isInitials(mark, others[0][0].lines[0])) return joinCells(others);
  if (MARKER_RE.test(mark)) {
    const [first, ...rest] = others.flat();
    const [line, ...lines] = first.lines;
    const bullet = /^\d/.test(mark) ? mark.replace(/\.?$/, ".") : "-";
    return [
      { isRow: !lines.length && !rest.length, lines: [`${bullet} ${line}`, ...lines] },
      ...rest,
    ];
  }
  const blocks = cells.flat();
  if (blocks.every(({ isLink }) => isLink)) {
    return toLinkBlocks(blocks.map(({ link }) => link));
  }

  const facts = cells.map((cell) => cell.filter(({ isLink }) => !isLink));
  const isFacts = facts.every((cell) => {
    const lines = cell.flatMap((block) => block.lines);
    return (
      cell.every(({ isRow }) => !isRow) &&
      lines.length <= MAX_FACTS &&
      lines.every((line) => line.length <= MAX_FACT)
    );
  });
  if (!isFacts) return blocks;

  const lines = facts
    .map((cell) => cell.flatMap((block) => block.lines))
    .filter((cell) => cell.length);
  const withLinks = cells.filter((cell) => cell.some(({ isLink }) => isLink));
  // Products beside each other, each with its own link.
  if (withLinks.filter((cell) => cell.some(({ isLink }) => !isLink)).length > 1) {
    return cells.map(toCard);
  }
  // A title keeps its own line beside a date or an icon.
  if (others.some((cell) => cell[0].isTitle)) {
    return cells.flatMap((cell) =>
      cell.some(({ isTitle, isLink }) => isTitle || isLink)
        ? cell
        : [{ lines: [toFact(cell.flatMap((block) => block.lines))] }],
    );
  }
  if (lines.filter((cell) => cell.length > 1).length > 1) {
    return [{ isRow: true, lines: lines.map(toFact) }];
  }
  // A product, with its name and details in one cell and its price in another.
  if (lines[0].length > 1 || withLinks.length) return [toCard(blocks)];
  if (lines.length > 2) return [{ isRow: true, lines: [lines.flat().join(" | ")] }];
  const [[label], value] = lines;
  const text = startsWithNumber(value[0]) ? toFact(value) : joinFacts(value);
  const isLabel = !startsWithNumber(label) && !/[:.!?,]$/.test(label);
  return [{ isRow: true, lines: [isLabel ? `${label}: ${text}` : joinFacts([label, text])] }];
};

export const emailToText = (html) => {
  const doc = parseEmail(html);
  const { nodes } = doc;
  const attribute = (node, name) =>
    decodeEntities(getAttribute(sourceTag(doc, node), name) ?? "").trim();
  const childrenOf = (node) =>
    nodes.slice(node.id + 1, node.last + 1).filter(({ parent }) => parent === node.id);

  // A word can change its style halfway, as in TRAIL<span>FORGE</span>.
  const readToken = (range) => ({
    text: readText(doc, range),
    isGlued: /[^\s>]<[^>]*>$/.test(html.slice(0, range.start)),
  });

  const isLeftOut = (node) =>
    isHidden(doc, node) || attribute(node, "aria-hidden") === "true";

  const readAddress = (node) => {
    const href = attribute(node, "href");
    return !href || href === "#" ? NO_ADDRESS : href.replace(/^(?:mailto|tel):(?!\?)/, "");
  };
  const readLabel = (node) => {
    const inside = nodes.slice(node.id, node.last + 1);
    const texts = inside.flatMap((item) => item.texts.map((range) => readText(doc, range)));
    const names = inside
      .filter(({ tag }) => tag === "img")
      .map((item) => attribute(item, "alt").replace(/ (?:icon|logo)$/i, ""));
    return (texts.length ? texts : names)
      .filter(hasWords)
      .join(", ")
      .replace(/\s+/g, " ")
      .replace(/[\s.:!→]+$/, "");
  };
  // A link without a name often repeats the one beside it. It is left out then,
  // or when it has no address either.
  const readLink = (node) => {
    const address = readAddress(node);
    const isRepeated = () =>
      nodes.some((item) => item.tag === "a" && readAddress(item) === address && readLabel(item));
    const label =
      readLabel(node) || (address === NO_ADDRESS || isRepeated() ? "" : "Link");
    const isPicture = nodes.slice(node.id, node.last + 1).every(({ texts }) => !texts.length);
    return { label, address, isPicture };
  };

  // One paragraph. A link has a place of its own when there are only separators
  // around it, and stays in the sentence otherwise.
  const toBlocks = (tokens, tag) => {
    const lines = [[]];
    tokens.forEach((token) => {
      if (token.isBreak) lines.push([]);
      else lines.at(-1).push(token);
    });
    const blocks = [];
    let isNew = true;
    lines.forEach((line) => {
      const links = line.filter(({ label }) => label);
      const text = line.map((token) => token.text ?? "").join(" ");
      if (links.length && !hasWords(text)) {
        blocks.push(...toLinkBlocks(links));
        isNew = true;
        return;
      }
      const written = orderPrices(line)
        .map(({ text, label, address, isStruck, isGlued }) => {
          if (isStruck && line.length > 1) return ` (was ${text})`;
          if (text !== undefined) return isGlued ? text : ` ${text}`;
          return isSameAddress(label, address)
            ? ` ${label}`
            : ` ${label} ${address === NO_ADDRESS ? address : `(${address})`}`;
        })
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      if (!hasWords(written) && !MARKER_RE.test(written)) return;
      if (isNew) blocks.push({ isTitle: tag === "h1" || tag === "h2", lines: [] });
      blocks.at(-1).lines.push(written);
      isNew = false;
    });
    return blocks;
  };

  const readInline = (node) => {
    const style = attribute(node, "style");
    if (node.tag === "br") return [{ isBreak: true }];
    if (node.tag === "img") return [];
    // A link that was emptied still is one, unlike an <a> that never had any.
    if (node.tag === "a" && getAttribute(sourceTag(doc, node), "href") !== null) {
      const link = readLink(node);
      return link.label ? [link] : [];
    }
    const tokens = readParts(node);
    if (node.tag === "s" || node.tag === "del" || isStruck(style)) {
      const text = tokens.map(({ text }) => text).join(" ");
      return hasWords(text) ? [{ text, isStruck: true }] : [];
    }
    return /display:\s*block/i.test(style)
      ? [{ isBreak: true }, ...tokens, { isBreak: true }]
      : tokens;
  };
  const partsOf = (node) =>
    [...node.texts, ...childrenOf(node)]
      .filter((part) => !part.tag || !isLeftOut(part))
      .sort((a, b) => a.start - b.start);
  const readParts = (node) =>
    partsOf(node).flatMap((part) => (part.tag ? readInline(part) : [readToken(part)]));

  const isShort = ({ lines, isRow, isLink }) =>
    !isRow && !isLink && lines.every((line) => line.length <= MAX_FACT && !/[.!?]$/.test(line));

  const isInline = (part) =>
    !part.tag ||
    part.tag === "a" ||
    nodes.slice(part.id, part.last + 1).every(({ tag }) => INLINE_TAGS.has(tag));

  const readBlock = (node) => {
    // What a drawing says to a screen reader, such as a bar of a chart.
    if (attribute(node, "role") === "img") {
      return [{ lines: [attribute(node, "aria-label")] }];
    }
    const blocks = [];
    let tokens = [];
    let side = [];
    let previous = null;
    const endLine = () => {
      blocks.push(...toBlocks(tokens, node.tag));
      tokens = [];
    };
    const endSide = () => {
      blocks.push(...joinCells(side));
      side = [];
    };
    partsOf(node).forEach((part) => {
      if (isInline(part)) {
        endSide();
        tokens.push(...(part.tag ? readInline(part) : [readToken(part)]));
        return;
      }
      endLine();
      const inner = readBlock(part);
      if (!inner.length) return;
      if (part.tag === "td" || part.tag === "th" || isSide(attribute(part, "style"))) {
        side.push(inner);
        return;
      }
      endSide();
      const last = blocks.at(-1);
      if (part.tag === "li") {
        const [line, ...lines] = inner[0].lines;
        inner[0] = { isRow: true, lines: [`- ${line}`, ...lines] };
      }
      // A few short paragraphs, such as a name, a price and a note.
      const isFollowUp = part.tag === "p" && previous === "p";
      if (isFollowUp && inner.length === 1 && isShort(last) && isShort(inner[0])) {
        last.lines.push(...inner[0].lines);
      } else blocks.push(...inner);
      previous = part.tag;
    });
    endLine();
    endSide();
    blocks.forEach((block) => {
      const isPair = block.lines.length === 1 && /^[^:.!?]{1,30}: \S/.test(block.lines[0]);
      if (isPair) block.isRow = true;
    });
    const merged = mergeRows(blocks);
    // The rows of one table do not run on into the next.
    if (/^(?:table|ul|ol)$/.test(node.tag)) {
      merged.forEach((block) => {
        block.isDone ||= block.lines.length > 1;
      });
    }
    return merged;
  };

  const preview = findInboxPreview(doc);
  const blocks = readBlock(nodes.find(({ tag }) => tag === "body")).filter(
    (block, index, all) => !isRepeatedPicture(block, all[index + 1]),
  );
  const first = preview ? [{ lines: [readText(doc, preview.texts[0])] }] : [];
  return `${[...first, ...blocks].map(({ lines }) => lines.join("\n")).join("\n\n")}\n`;
};
