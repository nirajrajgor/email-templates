// The bars of the charts and meters in an email, which follow the numbers beside them.
//
// An email has no charts, so a bar is an empty colored cell, and its size is part of
// the file. An edited number changes that size too. The sizes are not edits of their
// own: they are worked out from the numbers each time, so an undo or a reset of a
// number takes its bar along.

import {
  countContent,
  decodeEntities,
  getAttribute,
  getBackground,
  getChildren,
  listTexts,
  sourceTag,
} from "./email-edits.js";
import { toText } from "./rich-text.js";

// The thin lines between sections are colored cells too.
const MIN_BAR_HEIGHT = 10;
// The jars of a reorder email show how much is left of about a month.
const DAYS_IN_FULL_BAR = 30;
const DAYS_IN = { hour: 1 / 24, day: 1, week: 7, wk: 7, month: 30, "%": DAYS_IN_FULL_BAR / 100 };
// A lower one could hardly be seen or clicked.
const MIN_FILLED_HEIGHT = 3;

const NUMBER_RE = /\d{1,3}(?:[,\s]\d{3})+(?!\d)(?:\.\d+)?|\d+(?:[.,]\d+)?/;
const THOUSANDS_RE = /[,\s](?=\d{3}(?!\d))/g;

// The first number in a text, such as 1180 in "1,180 visitors" or 1200 in "1.2k".
export const readNumber = (text) => {
  const match = text.match(NUMBER_RE);
  if (!match) return null;
  const number = Number(match[0].replace(THOUSANDS_RE, "").replace(",", "."));
  const rest = text.slice(match.index + match[0].length);
  if (/^k\b/i.test(rest)) return number * 1000;
  return /^M\b/.test(rest) ? number * 1_000_000 : number;
};

const readDays = (text) => {
  const number = readNumber(text);
  const unit = text.slice(text.search(/\d/)).match(/hour|day|week|wk|month|%/i)?.[0];
  return number === null ? null : number * DAYS_IN[unit?.toLowerCase() ?? "day"];
};

const PERCENT_RE = /\d+(?:[.,]\d+)?\s*%/;

// A percentage in the text counts, as in "2 GB / 4 GB (50%)". Without one, "450 of 500"
// and "45/50" are 90%.
const readPercent = (text) => {
  const percent = text.match(PERCENT_RE);
  if (percent) return readNumber(percent[0]);
  const [part, whole] = text.split(/\bof\b|\//);
  const full = whole === undefined ? null : readNumber(whole);
  const number = readNumber(part);
  return number !== null && full ? (number / full) * 100 : number;
};

const describeCell = (doc, node) => {
  const tag = sourceTag(doc, node);
  return {
    id: node.id,
    start: node.start,
    isBlank: node.last === node.id && !countContent(doc, node),
    isColored: getBackground(tag) !== null,
    width: getAttribute(tag, "width") ?? "",
    height: Number(getAttribute(tag, "height") ?? 0),
    label: getAttribute(tag, "aria-label"),
  };
};

const isBar = ({ isBlank, isColored, height }) =>
  isBlank && isColored && height >= MIN_BAR_HEIGHT;

// A row of blank cells: a bar with or without the space after it, or the parts of a
// whole beside each other.
const findRowBar = (doc, node) => {
  const cells = getChildren(doc, node).map((cell) => describeCell(doc, cell));
  const parts = cells.filter(({ width }) => width.endsWith("%"));
  if (!parts.length || !isBar(parts[0]) || !cells.every(({ isBlank }) => isBlank)) return null;
  if (parts.length > 2) return { parts };
  return { fill: parts[0], rest: parts[1], isWide: true };
};

// A column that stands on the line below it, or a jar with a space above its filling.
const findColumnBar = (doc, node) => {
  const rows = getChildren(doc, node).map((row) => getChildren(doc, row));
  if (!rows.length || rows.some(({ length }) => length !== 1)) return null;
  const cells = rows.map(([cell]) => describeCell(doc, cell));
  if (cells.some(({ isBlank, isColored, height }) => !isBlank || !isColored || !height)) return null;
  if (cells.length === 2) return { rest: cells[0], fill: cells[1] };
  const parent = sourceTag(doc, doc.nodes[node.parent]);
  const isStanding = getAttribute(parent, "valign") === "bottom";
  return cells.length === 1 && isStanding ? { fill: cells[0] } : null;
};

const findNumber = (texts, { id, start, label }) => {
  if (label !== null) return { key: `${id}:aria-label`, source: decodeEntities(label) };
  const after = texts.findIndex((text) => text.start > start);
  const before = texts[after - 1];
  return before && readNumber(before.source) !== null ? before : texts[after];
};

// Returns groups of bars that share a scale, each bar with the number it shows.
const findBars = (doc) => {
  const texts = listTexts(doc)
    .map(({ key, start, value }) => ({ key, start, source: toText(value) }))
    .sort((a, b) => a.start - b.start);
  const groups = [];
  const compared = [];

  for (const node of doc.nodes) {
    const bar =
      (node.tag === "tr" && findRowBar(doc, node)) ||
      (node.tag === "table" && findColumnBar(doc, node));
    if (!bar) continue;
    if (bar.parts) {
      const shares = texts.filter(
        ({ start, source }) => start > node.start && /^\d+%$/.test(source),
      );
      const bars = bar.parts.map((fill, index) => ({ fill, isWide: true, number: shares[index] }));
      groups.push({ scale: "total", bars });
      continue;
    }
    const number = findNumber(texts, bar.fill);
    const found = { ...bar, number };
    if (number.source.endsWith("%")) groups.push({ scale: "percent", bars: [found] });
    else if (/\bdays?\b/.test(number.source)) groups.push({ scale: "days", bars: [found] });
    else compared.push(found);
  }
  if (compared.length) groups.push({ scale: "highest", bars: compared });
  return groups;
};

const cache = new WeakMap();
export const getBars = (doc) => {
  if (!cache.has(doc)) cache.set(doc, findBars(doc));
  return cache.get(doc);
};

const READERS = { percent: readPercent, total: readPercent, days: readDays };

// Without a number, the bar goes by the one in the file.
const readValue = ({ scale }, { source, key }, edits) => {
  const read = READERS[scale] ?? readNumber;
  return read(toText(edits.get(key) ?? source)) ?? read(source);
};

const sum = (values) => values.reduce((total, value) => total + value, 0);

const getFullValue = (scale, values) => {
  if (scale === "percent") return 100;
  if (scale === "days") return DAYS_IN_FULL_BAR;
  return scale === "highest" ? Math.max(...values) : sum(values);
};

// Adds the size of every bar whose number, or a number it is compared with, was
// changed. The other bars stay exactly as they are in the file.
//
// The parts of a whole have their numbers in the rows of a list. getCopies returns the
// edits of each copy of the row that is in the email: none once it is removed. A
// duplicate has the color of its original, so both count for the same part.
export const addBarSizes = (doc, edits, getCopies = () => [edits]) => {
  const sized = new Map(edits);
  getBars(doc).forEach((group) => {
    const { scale, bars } = group;
    const copies = bars.map(({ number }) =>
      scale === "total" ? getCopies(parseInt(number.key, 10)) : [edits],
    );
    const isChanged = bars.some(
      ({ number }, index) =>
        copies[index].length !== 1 || copies[index][0].has(number.key),
    );
    if (!isChanged) return;
    const values = bars.map(({ number }, index) =>
      sum(copies[index].map((copy) => readValue(group, number, copy))),
    );
    const full = getFullValue(scale, values);
    const tallest = Math.max(...bars.map(({ fill }) => fill.height));

    bars.forEach(({ fill, rest, isWide }, index) => {
      const share = full && Math.min(1, values[index] / full);
      if (isWide) {
        // A bar for a small number must not disappear.
        const percent = share && Math.max(1, Math.round(share * 100));
        sized.set(`${fill.id}:width`, `${percent}%`);
        if (rest) sized.set(`${rest.id}:width`, `${100 - percent}%`);
        else if (scale !== "total" && percent < 100) {
          sized.set(`${fill.id}:space`, `${100 - percent}%`);
        }
        return;
      }
      const height = rest ? fill.height + rest.height : tallest;
      const most = rest ? height - 1 : height;
      const filled = Math.min(most, Math.max(MIN_FILLED_HEIGHT, Math.round(share * height)));
      sized.set(`${fill.id}:height`, `${filled}px`);
      if (rest) sized.set(`${rest.id}:height`, `${height - filled}px`);
    });
  });
  return sized;
};

const FOLLOWS = {
  percent: "The bar resizes to match this number.",
  days: `The bar resizes to match this number. ${DAYS_IN_FULL_BAR} days fill it.`,
};

// Adds what people need to know about a bar to the panel's fields for an element: a
// note at its number, or at the bar itself.
export const describeBar = (doc, element, edits) => {
  const withNote = (field, note) => ({ ...field, note });
  for (const { scale, bars } of getBars(doc)) {
    for (const { fill, rest, isWide, number } of bars) {
      const value = toText(edits.get(number.key) ?? number.source);
      const isMissing = readNumber(value) === null;
      const sample = `goes by “${number.source}” from the sample.`;
      const follows = FOLLOWS[scale] ?? "The bars resize to match the numbers.";
      const numberNote = isMissing ? `There is no number here, so the bar ${sample}` : follows;

      if (number.key === `${element.id}:aria-label`) {
        const description = {
          key: number.key,
          kind: "line",
          label: "Description",
          source: number.source,
          value,
          note: isMissing ? numberNote : `Not visible in the email. ${follows}`,
        };
        return { ...element, label: "Bar", fields: [description, ...element.fields] };
      }
      if (element.id === fill.id || element.id === rest?.id) {
        const size = isWide ? "length" : "height";
        const barNote = isMissing
          ? `The text for this bar has no number, so it ${sample}`
          : `Its ${size} follows “${value}” in the email.`;
        const note = element.id === fill.id ? barNote : `The rest of the bar for “${value}”.`;
        const [background, ...others] = element.fields;
        return { ...element, label: "Bar", fields: [withNote(background, note), ...others] };
      }
      if (element.fields.some(({ key }) => key === number.key)) {
        const fields = element.fields.map((field) =>
          field.key === number.key ? withNote(field, numberNote) : field,
        );
        return { ...element, fields };
      }
    }
  }
  return element;
};
