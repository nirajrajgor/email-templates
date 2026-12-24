// Writes the plain text of an email from its HTML, so the two always match.
//
// The email becomes blocks, which a blank line separates. A block has lines, and
// - isLink: only a link, with its label and address on lines of their own
// - isRow: label and value pairs, which follow each other without a blank line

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
  name.split(" ").map(([letter]) => letter).join("").startsWith(mark);

const joinFacts = (facts) =>
  facts.reduce((all, fact) => `${all}${/[:!?,]$/.test(all) ? "" : ","} ${fact}`);

// "Signups: 312", but "$48.00 per month", "Free shipping" and "Nov 12".
const VALUE_RE = /^(?:[~#<>+−-]?[$€£]?\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$)/i;
const toFact = ([first, second, ...rest]) => {
  if (!second) return first;
  const isPhrase = VALUE_RE.test(first) || /^\p{Ll}+(?:\s|$)/u.test(second) || /[:.!?,]$/.test(first);
  return joinFacts([`${first}${isPhrase ? "" : ":"} ${second}`, ...rest]);
};

// The price to pay comes before the one that is crossed out.
const orderPrices = (line) =>
  line[0]?.isStruck && line[1]?.text ? [line[1], line[0], ...line.slice(2)] : line;

const mergeRows = (blocks) =>
  blocks.reduce((merged, block) => {
    const last = merged.at(-1);
    if (last?.isRow && block.isRow && !last.isDone && !block.isDone) last.lines.push(...block.lines);
    else merged.push({ ...block, lines: [...block.lines] });
    return merged;
  }, []);

const toLinkBlocks = (all) => {
  // An icon, a name and a button beside each other often have the same link.
  const links = all.filter(
    ({ address }, index) =>
      address === NO_ADDRESS ||
      all.findIndex((link) => link.address === address) === index,
  );
  return links.length > 1
    ? [{ isRow: true, lines: links.map(({ label, address }) => `${label}: ${address}`) }]
    : links.map(({ label, address }) => ({ isLink: true, lines: [`${label}:`, address] }));
};

// The picture of a product often links to it, with the name as its description.
const toCard = (blocks) => {
  const labels = blocks.filter(({ isLink }) => isLink).map(({ lines }) => lines[0]);
  const lines = blocks.flatMap((block) =>
    block.isLink ? block.lines : block.lines.filter((line) => !labels.includes(`${line}:`)),
  );
  return { lines };
};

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
    return toLinkBlocks(
      blocks.map(({ lines: [label, address] }) => ({ label: label.slice(0, -1), address })),
    );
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
  if (withLinks.length > 1) return cells.map(toCard);
  if (lines.filter((cell) => cell.length > 1).length > 1) {
    return [{ isRow: true, lines: lines.map(toFact) }];
  }
  // A product, with its name and details in one cell and its price in another.
  if (lines[0].length > 1 || withLinks.length) return [toCard(blocks)];
  if (lines.length > 2) return [{ isRow: true, lines: [lines.flat().join(" | ")] }];
  return [{ isRow: true, lines: [toFact([lines[0][0], (VALUE_RE.test(lines[1][0]) ? toFact : joinFacts)(lines[1])])] }];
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

  const readLink = (node) => {
    const inside = nodes.slice(node.id, node.last + 1);
    const texts = inside.flatMap((item) => item.texts.map((range) => readText(doc, range)));
    const alts = inside.filter(({ tag }) => tag === "img").map((item) => attribute(item, "alt"));
    const label = (texts.length ? texts : alts.map((alt) => alt.replace(/ (?:icon|logo)$/i, "")))
      .filter(hasWords)
      .join(", ")
      .replace(/\s+/g, " ")
      .replace(/[\s.:!→]+$/, "");
    const href = attribute(node, "href");
    const address = !href || href === "#" ? NO_ADDRESS : href.replace(/^(?:mailto|tel):(?!\?)/, "");
    return { label, address };
  };

  // One paragraph. A link has a place of its own when there is only separators
  // around it, and stays in the sentence otherwise.
  const toBlocks = (tokens) => {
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
          return address.replace(/\W/g, "").endsWith(label.replace(/^https?:|\W/g, ""))
            ? ` ${label}`
            : ` ${label} ${address === NO_ADDRESS ? address : `(${address})`}`;
        })
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      if (!hasWords(written) && !MARKER_RE.test(written)) return;
      if (isNew) blocks.push({ lines: [] });
      blocks.at(-1).lines.push(written);
      isNew = false;
    });
    return blocks;
  };

  const readInline = (node) => {
    const style = attribute(node, "style");
    if (node.tag === "br") return [{ isBreak: true }];
    if (node.tag === "img") return [];
    if (node.tag === "a" && attribute(node, "href")) {
      const link = readLink(node);
      return link.label ? [link] : [];
    }
    const tokens = readParts(node);
    if (node.tag === "s" || node.tag === "del" || isStruck(style)) {
      return [{ text: tokens.map(({ text }) => text).join(" "), isStruck: true }];
    }
    return /display:\s*block/i.test(style)
      ? [{ isBreak: true }, ...tokens, { isBreak: true }]
      : tokens;
  };
  const partsOf = (node) =>
    [...node.texts, ...childrenOf(node)]
      .filter((part) => !part.tag || !isHidden(doc, part))
      .sort((a, b) => a.start - b.start);
  const readParts = (node) =>
    partsOf(node).flatMap((part) =>
      part.tag ? readInline(part) : [readToken(part)],
    );

  const isShort = ({ lines, isRow, isLink }) =>
    !isRow && !isLink && lines.every((line) => line.length <= MAX_FACT && !/[.!?]$/.test(line));

  const readBlock = (node) => {
    const blocks = [];
    let tokens = [];
    let side = [];
    let previous = null;
    const endLine = () => {
      blocks.push(...toBlocks(tokens));
      tokens = [];
    };
    const endSide = () => {
      blocks.push(...joinCells(side));
      side = [];
    };
    partsOf(node).forEach((part) => {
      const isInline = !part.tag || (INLINE_TAGS.has(part.tag) &&
        !nodes.slice(part.id + 1, part.last + 1).some(({ tag }) => !INLINE_TAGS.has(tag) && part.tag !== "a"));
      if (isInline) {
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
      if (part.tag === "li") inner[0] = { ...inner[0], isRow: true, lines: inner[0].lines.map((line, index) => (index ? line : `- ${line}`)) };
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
      if (block.lines.length === 1 && /^[^:.!?]{1,30}: \S/.test(block.lines[0]) && !block.isLink) block.isRow = true;
    });
    const merged = mergeRows(blocks);
    // The rows of one table do not run on into the next.
    if (/^(?:table|ul|ol)$/.test(node.tag)) {
      merged.forEach((block) => { block.isDone ||= block.lines.length > 1; });
    }
    return merged;
  };

  const preview = findInboxPreview(doc);
  const blocks = readBlock(nodes.find(({ tag }) => tag === "body"));
  const first = preview ? [{ lines: [readText(doc, preview.texts[0])] }] : [];
  return `${[...first, ...blocks].map(({ lines }) => lines.join("\n")).join("\n\n")}\n`;
};
