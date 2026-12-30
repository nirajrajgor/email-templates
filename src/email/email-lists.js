// Finds the lists in an email, such as the products of an order, so that people can
// remove, duplicate and move one item of them.
//
// The items are rows below each other, or cards beside each other. The lines and gaps
// between them belong to the place and not to the item: the first row can have no line
// above it, and that stays so when another row gets there.

import {
  countContent,
  getAttribute,
  getBackground,
  getChildren,
  getSpacing,
  isHidden,
  setAttribute,
  sourceTag,
} from "./email-edits.js";

const TABLE_TAGS = new Set(["table", "tbody"]);
const SPACING_STYLE_RE = /^(?:border|padding)/i;
const TEXT_STYLE_RE = /^(?:font|letter|text)/i;
// What tells a heading or a total from the rows, and a code from the others does not.
const SIZE_STYLE_RE = /^(?:font-(?:size|weight)|text)/i;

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
const describeLabel = (doc, { id, last }, styleRe = TEXT_STYLE_RE) => {
  const label = doc.nodes.slice(id, last + 1).find(({ texts }) => texts.length);
  return label ? describeStyles(sourceTag(doc, label), styleRe) : "";
};

// The value that more than half of them are, if there is one.
const findCommon = (values) =>
  values.find(
    (value) => values.filter((other) => other === value).length > values.length / 2,
  );

const isFilled = (doc, node) => !isHidden(doc, node) && countContent(doc, node) > 0;

const countFullCells = (doc, row) =>
  getChildren(doc, row).filter((cell) => countContent(doc, cell) > 1).length;

// A single text is a line of a footer or a date, and two cells with more than one are
// cards beside each other.
const isItem = (doc, row) => countContent(doc, row) > 1 && countFullCells(doc, row) < 2;

// The rows of a table where they share their spacing and lines, or null for another one.
const findEvenRows = (doc, table) => {
  const filled = getChildren(doc, table).filter((child) => isFilled(doc, child));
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

  // A heading or a total has its own text style. Another row that looks like these is
  // the first or last one, with another line or gap.
  const isEndRow = (row) => !similar.includes(row) && textStyles.includes(textStyleOf(row));
  return rows.every((row) => isItem(doc, row)) && !filled.some(isEndRow) ? rows : null;
};

// The longest run of similar ones that follow each other, with only gaps between them.
const findRun = (doc, nodes, describe, shortest = 2) => {
  const runs = [];
  let last = null;
  nodes
    .filter((node) => isFilled(doc, node))
    .forEach((node) => {
      const shape = describe(node);
      if (shape === null || shape !== last) runs.push([]);
      if (shape !== null) runs.at(-1).push(node);
      last = shape;
    });
  const longest = Math.max(0, ...runs.map(({ length }) => length));
  return longest >= shortest ? runs.find(({ length }) => length === longest) : null;
};

const describeRow = (doc, row) =>
  isItem(doc, row)
    ? `${describeCells(doc, row, SIZE_STYLE_RE)}/${describeLabel(doc, row, SIZE_STYLE_RE)}`
    : null;

const findRows = (doc, table) =>
  findEvenRows(doc, table) ??
  findRun(doc, getChildren(doc, table), (row) => describeRow(doc, row));

// Boxes beside each other, such as two answers to pick from.
const hasTwinCells = (doc, row) => {
  const looks = getChildren(doc, row)
    .filter((cell) => isFilled(doc, cell))
    .map((cell) => describeStyles(sourceTag(doc, cell), /./));
  return new Set(looks).size < looks.length;
};

// Each item can also be a table of its own, below the one before it.
const findStackedTables = (doc, node) =>
  findRun(doc, getChildren(doc, node), (child) => {
    const [row] = child.tag === "table" ? getChildren(doc, child) : [];
    const shape = row && describeRow(doc, row);
    if (!shape || hasTwinCells(doc, row)) return null;
    return `${describeStyles(sourceTag(doc, child), /^(?!margin)/i)}/${shape}`;
  });

const listTags = (doc, { id, last }) =>
  doc.nodes.slice(id, last + 1).map(({ tag }) => tag);

// The rows of a table that hold products beside each other. The cell of a card has no
// look of its own, since the card in it moves to another cell. Boxes with a number or a
// text stay together, because they were made to fill their row.
const findCardRows = (doc, table) => {
  const describe = (row) => {
    const cells = getChildren(doc, row);
    const [tags] = cells.map((cell) => listTags(doc, cell));
    const isCard = (cell) =>
      countContent(doc, cell) > 1 &&
      listTags(doc, cell).includes("img") &&
      String(listTags(doc, cell)) === String(tags) &&
      !cell.texts.length &&
      !getBackground(sourceTag(doc, cell));
    return cells.length > 1 && cells.every(isCard) ? `${cells.length}/${tags}` : null;
  };
  return findRun(doc, getChildren(doc, table), describe, 1);
};

// A section can have several, such as the products of an order and its prices. Each has
// the node around it, with its rows or its cardRows.
export const findLists = (doc, { id, last }) => {
  const lists = [];
  const isInList = (node) => lists.some((list) => list.node.id <= node.id && node.id <= list.node.last);
  const nodes = doc.nodes.slice(id, last + 1);
  for (const node of nodes) {
    if (!TABLE_TAGS.has(node.tag) || isInList(node)) continue;
    if (!getChildren(doc, node).every(({ tag }) => tag === "tr")) continue;
    const cardRows = findCardRows(doc, node);
    const rows = cardRows ? null : findRows(doc, node);
    if (cardRows ?? rows) lists.push({ node, rows, cardRows });
  }
  for (const node of nodes) {
    const hasList = lists.some((list) => node.id <= list.node.id && list.node.id <= node.last);
    if (node.tag === "tr" || hasList || isInList(node)) continue;
    const rows = findStackedTables(doc, node);
    if (rows) lists.push({ node, rows, cardRows: null });
  }
  return lists.sort((a, b) => a.node.id - b.node.id);
};

// The parts of a row that have its lines and gaps: its cells, or the item itself.
const spacedParts = (doc, item) => (item.tag === "tr" ? getChildren(doc, item) : [item]);

// What to change in a row for the place it has now. rows are those of the file. Above
// the first one can be no line, and below the last one no gap. Returns the spacing for
// each part that needs another one, by its id.
export const fitRow = (doc, rows, row, { isFirst, isLast }) => {
  const [first, second] = rows;
  const end = rows.at(-1);
  const above = isFirst ? first : row === first ? second : row;
  const below = isLast ? end : row === end ? first : row;
  const [upper, lower] = [above, below].map((item) => spacedParts(doc, item));
  return spacedParts(doc, row).flatMap((part, at) => {
    const read = (node) => getSpacing(sourceTag(doc, node));
    const own = read(part);
    const next = { above: read(upper[at]).above, below: read(lower[at]).below };
    return JSON.stringify(own) === JSON.stringify(next) ? [] : [[part.id, next]];
  });
};

const buildGap = (columns) =>
  `<tr><td colspan="${columns}" style="height: 16px; padding: 0; font-size: 0; line-height: 0">&nbsp;</td></tr>`;

// Puts the cards in the cells of their rows. Each has its html, and the id to mark its
// cell with if there is one. The cells after the last card stay empty, so that the others
// keep their size. More cards than the file has get another row like the last one.
export const writeCards = (doc, rows, cards) => {
  const { html } = doc;
  const columns = getChildren(doc, rows[0]).length;
  const readGap = (row, next) => html.slice(row.outerEnd, next.start);
  const newGap = rows[1] ? readGap(rows[0], rows[1]) : buildGap(columns);
  let written = "";
  for (let at = 0; at * columns < cards.length; at += 1) {
    const row = rows[at] ?? rows.at(-1);
    if (at) written += rows[at] ? readGap(rows[at - 1], rows[at]) : newGap;
    let end = row.start;
    getChildren(doc, row).forEach((cell, column) => {
      const { id, html: content = "" } = cards[at * columns + column] ?? {};
      const tag = sourceTag(doc, cell);
      written += html.slice(end, cell.start);
      written += (id ? setAttribute(tag, "data-edit-id", id) : tag) + content;
      end = cell.innerEnd;
    });
    written += html.slice(end, row.outerEnd);
  }
  return written;
};
