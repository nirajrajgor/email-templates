import assert from "node:assert/strict";
import test from "node:test";

import { load } from "cheerio";

import { addBarSizes, getBars, readNumber } from "../src/email/email-bars.js";
import { createEditedEmail } from "../src/email/edited-email.js";
import { getAttribute, parseEmail, sourceTag } from "../src/email/email-edits.js";
import { previewTemplates } from "../src/editor/preview-templates.js";
import { templates } from "./templates.js";

const BAR_COUNTS = {
  "replenishment-reminder": 3,
  "usage-limit": 6,
  "weekly-report": 14,
  "year-in-review": 2,
};

const open = (id) => {
  const email = createEditedEmail(previewTemplates[id]);
  email.load(templates.get(`${id}.html`));
  const doc = parseEmail(templates.get(`${id}.html`));
  const bars = getBars(doc).flatMap((group) => group.bars);
  const findBar = (source) => bars.find(({ number }) => number.source === source);
  const setNumber = (source, value, copy = "") => {
    const [ref, property] = findBar(source).number.key.split(":");
    const at = `${ref}${copy}`;
    const field = email.describe(at).fields.find(({ key }) => key === `${at}:${property}`);
    email.setEdit(field, field.kind === "rich" ? [[value]] : value);
    email.record({ name: "text change", target: at });
  };
  // The sizes of a bar and the space beside it, by their ref in the preview.
  const readSizes = (source, copy = "") => {
    const $ = load(email.getHtml({ withIds: true }));
    const { fill, rest, isWide } = findBar(source);
    return [fill, rest].filter(Boolean).map(({ id }) => {
      const cell = $(`[data-edit-id="${id}${copy}"]`);
      if (!cell.length) return null;
      if (isWide) return cell.attr("width");
      assert.match(cell.attr("style"), new RegExp(`\\bheight: ${cell.attr("height")}px`));
      return cell.attr("height");
    });
  };
  return { email, findBar, setNumber, readSizes };
};

test("only the charts and meters have bars", () => {
  const counts = [...templates]
    .map(([file, html]) => [
      file.replace(".html", ""),
      getBars(parseEmail(html)).flatMap(({ bars }) => bars).length,
    ])
    .filter(([, count]) => count);
  assert.deepEqual(Object.fromEntries(counts), BAR_COUNTS);
});

test("every bar in the files has the size that its number gives", () => {
  for (const id of Object.keys(BAR_COUNTS)) {
    const doc = parseEmail(templates.get(`${id}.html`));
    const numbers = getBars(doc).flatMap(({ bars }) => bars.map(({ number }) => number));
    const edits = new Map(numbers.map(({ key, source }) => [key, source]));
    const sizes = [...addBarSizes(doc, edits)].slice(edits.size);
    assert.ok(sizes.length >= BAR_COUNTS[id]);
    sizes.forEach(([key, size]) => {
      const [node, property] = key.split(":");
      const inFile = getAttribute(sourceTag(doc, doc.nodes[node]), property);
      assert.equal(size.replace("px", ""), inFile, `${id} ${key}`);
    });
  }
});

test("numbers are read the way people write them", () => {
  const numbers = {
    "812 miles": 812,
    "1,180": 1180,
    "1,234,567 visits": 1234567,
    "1 240 km": 1240,
    "15.2 miles": 15.2,
    "15,2 km": 15.2,
    "1.2k": 1200,
    "3M views": 3000000,
    "410 km": 410,
    "$4,180.50": 4180.5,
    "A slow year": null,
    "": null,
  };
  Object.entries(numbers).forEach(([text, number]) =>
    assert.equal(readNumber(text), number, text),
  );
});

test("the highest number gets the full width, and the other its share", () => {
  const { email, setNumber, readSizes } = open("year-in-review");
  setNumber("640 miles", "410 miles");
  assert.deepEqual(readSizes("812 miles"), ["100%"]);
  assert.deepEqual(readSizes("640 miles"), ["50%", "50%"]);

  setNumber("640 miles", "1,015 miles");
  assert.deepEqual(readSizes("640 miles"), ["100%", null]);
  assert.deepEqual(readSizes("812 miles"), ["80%"]);
  // The space after the shorter bar was not in the file.
  assert.match(email.getHtml(), /<td width="20%" height="30" style="[^"]*">&nbsp;<\/td>/);

  // Without a number, the bar goes by the one in the file.
  setNumber("640 miles", "A slow year");
  assert.deepEqual(readSizes("640 miles"), ["79%", "21%"]);
  setNumber("640 miles", "0 miles");
  assert.deepEqual(readSizes("640 miles"), [null, "100%"]);
  setNumber("640 miles", "1 mile");
  assert.deepEqual(readSizes("640 miles"), ["1%", "99%"]);
  setNumber("640 miles", "0");
  setNumber("812 miles", "0");
  assert.deepEqual(readSizes("812 miles"), [null]);
});

test("an undo or a reset takes the bars back to the exact file", () => {
  for (const [id, source] of [
    ["year-in-review", "640 miles"],
    ["usage-limit", "72%"],
    ["weekly-report", "1,510"],
    ["replenishment-reminder", "About 4 days left"],
  ]) {
    const { email, setNumber } = open(id);
    setNumber(source, "20");
    assert.equal(email.countChanges(), 1);
    assert.notEqual(email.getHtml(), templates.get(`${id}.html`));
    email.undo();
    assert.equal(email.getHtml(), templates.get(`${id}.html`));
  }
});

test("a meter shows its percentage, and leaves the other meters alone", () => {
  const { setNumber, readSizes } = open("usage-limit");
  setNumber("72%", "35%");
  assert.deepEqual(readSizes("72%"), ["35%", "65%"]);
  assert.deepEqual(readSizes("90%"), ["90%", "10%"]);
  setNumber("72%", "104%");
  assert.deepEqual(readSizes("72%"), ["100%", null]);
  setNumber("72%", "450 of 500 GB");
  assert.deepEqual(readSizes("72%"), ["90%", "10%"]);
  setNumber("72%", "0%");
  assert.deepEqual(readSizes("72%"), [null, "100%"]);
});

test("a percentage counts, whatever other numbers are beside it", () => {
  const { setNumber, readSizes } = open("usage-limit");
  const texts = {
    "2 GB / 4 GB (50%)": 50,
    "50% (2 GB / 4 GB)": 50,
    "2 of 4 GB, 50 %": 50,
    "50% of 4 GB": 50,
    "3 GB / 4 GB": 75,
  };
  Object.entries(texts).forEach(([text, percent]) => {
    setNumber("72%", text);
    assert.deepEqual(readSizes("72%"), [`${percent}%`, `${100 - percent}%`], text);
  });
  setNumber("46%", "120 calls (46%)");
  assert.deepEqual(["46%", "31%", "23%"].flatMap((source) => readSizes(source)), [
    "46%",
    "31%",
    "23%",
  ]);
});

test("the parts of a whole always fill the bar", () => {
  const { setNumber, readSizes } = open("usage-limit");
  setNumber("46%", "26%");
  setNumber("23%", "43%");
  assert.deepEqual(["46%", "31%", "23%"].flatMap((source) => readSizes(source)), [
    "26%",
    "31%",
    "43%",
  ]);
  setNumber("31%", "131%");
  assert.deepEqual(readSizes("31%"), ["66%"]);
});

test("the parts of a whole follow the rows that are removed and duplicated", () => {
  const { email, findBar, setNumber, readSizes } = open("usage-limit");
  const readAll = () => ["46%", "31%", "23%"].flatMap((source) => readSizes(source));
  const row = findBar("31%").number.key.split(":")[0];
  const change = (action, ref) => {
    email.changeSection(action, email.findSection(ref), ref);
    email.record({ name: action, target: ref });
  };
  change("up", row);
  assert.deepEqual(readAll(), ["46%", "31%", "23%"]);
  change("remove", row);
  assert.deepEqual(readAll(), ["67%", null, "33%"]);
  email.undo();
  assert.deepEqual(readAll(), ["46%", "31%", "23%"]);

  // Both rows have the color of the same part.
  change("duplicate", row);
  setNumber("31%", "11%", "~1");
  setNumber("31%", "20%");
  assert.deepEqual(readAll(), ["46%", "31%", "23%"]);
  change("remove", row);
  assert.deepEqual(readAll(), ["57%", "14%", "29%"]);
});

test("a new best day makes the other days of both weeks lower", () => {
  const { setNumber, readSizes } = open("weekly-report");
  setNumber("1,180", "3,020");
  assert.deepEqual(readSizes("1,180"), ["100"]);
  assert.deepEqual(readSizes("1,510"), ["50"]);
  assert.deepEqual(readSizes("last week 1,330"), ["44"]);
  setNumber("last week 1,330", "last week 2,416");
  assert.deepEqual(readSizes("last week 1,330"), ["80"]);
});

test("a jar shows the time left out of a month, in each duplicate on its own", () => {
  const { email, findBar, setNumber, readSizes } = open("replenishment-reminder");
  setNumber("About 4 days left", "About 15 days left");
  assert.deepEqual(readSizes("About 4 days left"), ["26", "26"]);
  setNumber("About 4 days left", "About 2 weeks left");
  assert.deepEqual(readSizes("About 4 days left"), ["24", "28"]);
  setNumber("About 4 days left", "50% left");
  assert.deepEqual(readSizes("About 4 days left"), ["26", "26"]);
  setNumber("About 4 days left", "None left, 0 days");
  assert.deepEqual(readSizes("About 4 days left"), ["3", "49"]);
  setNumber("About 4 days left", "2 months left");
  assert.deepEqual(readSizes("About 4 days left"), ["51", "1"]);

  const ref = findBar("About 4 days left").number.key.split(":")[0];
  email.changeSection("duplicate", email.findSection(ref), ref);
  setNumber("About 4 days left", "3 days left", "~1");
  assert.deepEqual(readSizes("About 4 days left", "~1"), ["5", "47"]);
  assert.deepEqual(readSizes("About 4 days left"), ["51", "1"]);
  assert.deepEqual(readSizes("About 6 days left"), ["10", "42"]);
});

test("a bar keeps its own color, and a brand color its size", () => {
  const { email, findBar, setNumber, readSizes } = open("year-in-review");
  const { id } = findBar("640 miles").fill;
  setNumber("640 miles", "406 miles");
  const background = email.describe(id).fields.find(({ kind }) => kind === "color");
  email.setEdit(background, "#123456");
  email.setColor(email.colors[0], "#7c3aed");
  assert.deepEqual(readSizes("640 miles"), ["50%", "50%"]);
  assert.match(email.getHtml(), /<td width="50%" height="30" bgcolor="#123456"/);
});

const noteAtRest = ({ email, findBar }) =>
  email.describe(findBar("72%").rest.id).fields[0].note;

test("the panel says what a bar goes by", () => {
  const { email, findBar, setNumber } = open("year-in-review");
  const { fill, number } = findBar("640 miles");
  const [text] = number.key.split(":");
  const noteAt = (ref) => email.describe(ref).fields[0].note;
  assert.equal(noteAt(text), "The bars resize to match the numbers.");
  assert.equal(email.describe(fill.id).label, "Bar");
  assert.equal(noteAt(fill.id), "Its length follows “640 miles” in the email.");
  setNumber("640 miles", "A slow year");
  assert.equal(
    noteAt(text),
    "There is no number here, so the bar goes by “640 miles” from the sample.",
  );

  assert.equal(
    noteAt(fill.id),
    "The text for this bar has no number, so it goes by “640 miles” from the sample.",
  );

  const usage = open("usage-limit");
  assert.equal(noteAtRest(usage), "The rest of the bar for “72%”.");
  const [percent] = usage.findBar("72%").number.key.split(":");
  assert.equal(
    usage.email.describe(percent).fields[0].note,
    "The bar resizes to match this number.",
  );

  // Last week's numbers are only in the description of their bars.
  const report = open("weekly-report");
  const [field] = report.email.describe(report.findBar("last week 1,090").fill.id).fields;
  assert.equal(field.label, "Description");
  assert.equal(field.value, "last week 1,090");
  assert.equal(field.note, "Not visible in the email. The bars resize to match the numbers.");
});
