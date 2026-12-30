// Lists what people changed in the email, one entry for each thing that they can take back
// on its own. It compares the email with the file, so it knows nothing about the steps in
// between, and works the same on a later visit.

import { isTextProperty } from "./email-edits.js";
import {
  describeItem,
  describeOwner,
  findSectionChanges,
  isCard,
  isRow,
  listShownEdits,
  parseKey,
} from "./email-sections.js";
import { toText } from "./rich-text.js";

const listWords = (words) => words.join(", ").replace(/, ([^,]*)$/, " and $1");
const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
// A name can have a line break in the email.
const toLine = (text) => text.replace(/\s+/g, " ").trim();
const count = (number, noun) => `${number} ${noun}${number === 1 ? "" : "s"}`;

// What an edit changes, in the order that people read it.
const PARTS = ["text", "picture", "description", "link", "color"];
const partOf = ({ kind, label }) => {
  if (kind === "rich" || kind === "text") return "text";
  if (kind === "color") return "color";
  if (label === "Image link") return "picture";
  if (label === "Description") return "description";
  return kind === "url" ? "link" : label.toLowerCase();
};
// The part that goes without saying.
const isMainPart = (label, part) =>
  part === "text" ||
  (label === "Image" && part === "picture") ||
  (label === "Background" && part === "color") ||
  label.toLowerCase() === part;

const describeElement = ({ label, fields }, keys) => {
  const own = fields.filter(({ key }) => keys.includes(key));
  const parts = [...new Set(own.map(partOf))].sort((a, b) => PARTS.indexOf(a) - PARTS.indexOf(b));
  const isPlain = parts.length < 2 && parts.every((part) => isMainPart(label, part));
  const texts = fields.filter(({ key }) => isTextProperty(parseKey(key).property));
  // A link in a sentence is known by its own words.
  const linked = own.map(({ mark }) => mark).filter((mark) => mark !== undefined);
  if (linked.length && linked.length === own.length) {
    const runs = texts[0].value.filter(([, ...marks]) => marks.some((mark) => linked.includes(mark)));
    return { label: linked.length > 1 ? "Links" : "Link", detail: toLine(runs.map(([text]) => text.trim()).join(", ")) };
  }
  const description = fields.find((field) => partOf(field) === "description");
  const shown = texts.length ? texts : [description ?? own[0]].filter(Boolean);
  const words = toLine(shown.map(({ value }) => toText(value)).join(" "));
  return {
    label: isPlain ? label : `${label} ${listWords(parts)}`,
    detail: words || (texts.length ? "Empty text" : "No description"),
  };
};

// Each change has:
// - id: the same for as long as the change is there, also when others are taken back
// - label and detail: what it is, and the words by which people know it
// - kind: "removed", "copied", "moved" or "edited"
// - ref: where to look at it once it was taken back, if there is one place
// - keys: the edits that it is made of, if any
// - section: what revertSectionChange takes, for a change to a section
//
// skip are the keys that belong to another change, such as the brand.
export const listEmailChanges = ({ doc, containers, layout, edits, logoName, inboxPreview, skip }) => {
  const nameOf = (container) => {
    if (isCard({ container })) return "card";
    return isRow({ container }) ? "row" : "section";
  };
  const sections = findSectionChanges(containers, layout).map((section) => {
    const { kind, container, index, copy } = section;
    const noun = nameOf(container);
    if (kind === "moved") {
      return {
        id: `moved:${container.id}`,
        kind,
        noun: `${noun} order`,
        label: `Order of ${noun}s`,
        detail: `${count(section.count, noun)} moved`,
        place: container.id,
        ref: String(container.id),
        section,
      };
    }
    const item = container.items[index];
    const isCopy = kind === "copied";
    return {
      id: `${kind}:${item.first}~${copy ?? 0}`,
      kind,
      noun,
      label: `${capitalize(kind)} ${noun}`,
      detail: toLine(describeItem(doc, item, copy ?? 0, edits)),
      place: item.first,
      ref: isCopy ? null : String(item.first),
      item,
      copy: copy ?? 0,
      section,
    };
  });

  // What was typed in a duplicate goes away with it.
  const isInCopy = ({ id, copy }) =>
    sections.some(
      (change) =>
        change.kind === "copied" &&
        change.copy === copy &&
        change.item.first <= id &&
        id <= change.item.last,
    );
  const elements = new Map();
  listShownEdits(doc, containers, layout, edits)
    .filter((key) => !skip.has(key) && !isInCopy(parseKey(key)))
    .forEach((key) => {
      const isInbox = inboxPreview?.key === key;
      const element = isInbox ? inboxPreview : describeOwner(doc, containers, key, edits, logoName);
      if (!element) return;
      const id = isInbox ? "inbox" : `element:${element.id}`;
      if (!elements.has(id)) elements.set(id, { id, isInbox, element, keys: [] });
      elements.get(id).keys.push(key);
    });
  const edited = [...elements.values()].map(({ id, isInbox, element, keys }) => ({
    id,
    kind: "edited",
    keys,
    ref: isInbox ? null : element.id,
    // Nobody sees it in the email, so it is not in the order of that.
    place: isInbox ? -1 : parseKey(`${element.id}:`).id,
    ...(isInbox
      ? { label: element.label, detail: element.value }
      : describeElement(element, keys)),
  }));
  return [...sections, ...edited].sort((a, b) => a.place - b.place);
};
