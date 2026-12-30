import assert from "node:assert/strict";
import test from "node:test";

import { load } from "cheerio";

import { createEditedEmail } from "../src/email/edited-email.js";
import { applyEdits, describeElement, listTexts, parseEmail, readSource } from "../src/email/email-edits.js";
import {
  addMark,
  countShown,
  findCaretAfter,
  findMarked,
  findShownPlace,
  findTyped,
  findTypingMarks,
  findWord,
  joinRuns,
  removeMarks,
  replaceRuns,
  toText,
} from "../src/email/rich-text.js";
import { templates } from "./templates.js";

const LINK = 5;
const BOLD = 7;
const isLink = (mark) => mark === LINK;
const isBold = (mark) => mark === BOLD;
const RUNS = [["Nothing to do.", BOLD], [" Open your "], ["settings", LINK], [" today."]];

const findUnfinished = (email) =>
  email.listLinks().filter(({ isUnfinished }) => isUnfinished).map(({ key }) => key);

const type = (runs, start, end, characters) =>
  replaceRuns(runs, start, end, characters, findTypingMarks(runs, start, end, isLink));

test("typed text takes the marks of what it replaces, or of the text before it", () => {
  const link = toText(RUNS).indexOf("settings");
  const end = toText(RUNS).length;
  assert.deepEqual(type(RUNS, 8, 10, "for you to"), [["Nothing for you to do.", BOLD], ...RUNS.slice(1)]);
  assert.deepEqual(type(RUNS, link, link + 8, "account")[2], ["account", LINK]);
  // Nothing is shared by all of it, so the new sentence is plain.
  assert.deepEqual(type(RUNS, 0, end, "New"), [["New"]]);
  assert.deepEqual(type(RUNS, 0, 0, "Good: ")[0], ["Good: Nothing to do.", BOLD]);
  assert.deepEqual(type(RUNS, 14, 14, " Ok.")[0], ["Nothing to do. Ok.", BOLD]);
  // A link grows in the middle, but not at its ends.
  assert.deepEqual(type(RUNS, link + 3, link + 3, "x")[2], ["setxtings", LINK]);
  assert.deepEqual(type(RUNS, link, link, "x")[1], [" Open your x"]);
  assert.deepEqual(type(RUNS, link + 8, link + 8, "x")[3], ["x today."]);
  assert.deepEqual(type([["Go", LINK]], 0, 0, "x"), [["x"], ["Go", LINK]]);
});

test("a link stays one link around words that are bold", () => {
  const bold = addMark([["Read our new terms"]], 9, 12, BOLD, isBold);
  assert.deepEqual(bold, [["Read our "], ["new", BOLD], [" terms"]]);
  const linked = addMark(bold, 5, 18, LINK, isLink, { isOuter: true });
  assert.deepEqual(linked, [["Read "], ["our ", LINK], ["new", LINK, BOLD], [" terms", LINK]]);
  for (const place of [5, 10, 18]) {
    assert.deepEqual(findMarked(linked, place, isLink), { start: 5, end: 18 });
  }
  assert.equal(findMarked(linked, 2, isLink), null);
  assert.deepEqual(removeMarks(linked, 5, 18, isLink), bold);
  assert.deepEqual(removeMarks(bold, 0, 18, isBold), [["Read our new terms"]]);
  assert.deepEqual(joinRuns([["", LINK], ["a"], ["b"]]), [["ab"]]);
});

const HTML = `<body><p style="color: #333333"><strong>No action
needed.</strong> Using &amp; paying means yes. <a href="#" style="color: #2563eb">Privacy settings</a></p><p>Bye</p></body>`;

test("a sentence is one text, whatever is clicked in it", () => {
  const doc = parseEmail(HTML);
  for (const id of [1, 2, 3]) {
    const { id: root, fields } = describeElement(doc, id);
    assert.equal(root, 1);
    assert.deepEqual(
      fields.map(({ key, label, value }) => [key, label, value]),
      [
        ["1:rich", "Text", [["No action needed.", 2], [" Using & paying means yes. "], ["Privacy settings", 3]]],
        ["3:href", "Link on “Privacy settings”", "#"],
        ["1:color", "Text color", "#333333"],
        ["1:boldColor", "Bold color", "#333333"],
        ["1:linkColor", "Link color", "#2563eb"],
      ],
    );
  }
});

test("a sentence is written back with the tags that it had", () => {
  const text = [["Relax.", 2], [" Your "], ["settings", 3], [" stay."]];
  assert.equal(
    applyEdits(HTML, new Map([["1:rich", text], ["3:href", "https://a.co"], ["1:boldColor", "#ff0000"]])),
    `<body><p style="color: #333333"><strong style="color: #ff0000">Relax.</strong> Your <a href="https://a.co" style="color: #2563eb">settings</a> stay.</p><p>Bye</p></body>`,
  );
});

test("new links and bold words look like those that the text had", () => {
  const text = [["All ", "link1"], ["good", "link1", "bold"], [" "], ["here", "link2"]];
  const edits = new Map([["1:rich", text], ["1:link1", 'https://a.co/"b']]);
  assert.equal(
    applyEdits(HTML, edits).match(/<p[\s\S]*?<\/p>/)[0],
    `<p style="color: #333333"><a href="https://a.co/&quot;b" style="color: #2563eb">All <strong>good</strong></a> <a href="#" style="color: #2563eb">here</a></p>`,
  );
  const { fields } = describeElement(parseEmail(HTML), 1, edits);
  assert.equal(fields.find(({ label }) => label === "Link color").value, "#2563eb");
  // Without one, a link is in the color of the text, which is readable anywhere.
  assert.equal(
    applyEdits(`<body><p style="color: #333333">Hi</p></body>`, new Map([["1:rich", [["Hi", "link1"]]], ["1:color", "#ffffff"]])),
    `<body><p style="color: #ffffff"><a href="#" style="color: #ffffff; text-decoration: underline">Hi</a></p></body>`,
  );
});

// The rule has to cover the templates without an exception for any of them.
test("almost every text of every template is one piece", () => {
  const others = [];
  let split = 0;
  let count = 0;
  for (const [file, html] of templates) {
    const doc = parseEmail(html);
    const isShown = (node) => node.isBody && !/display:\s*none/.test(html.slice(node.start, node.end));
    for (const node of doc.nodes.filter((item) => item.texts.length && isShown(item))) {
      const { fields } = describeElement(doc, node.id);
      const texts = fields.filter(({ kind }) => kind === "rich" || kind === "text");
      if (texts.length !== 1 || texts[0].kind !== "rich") others.push(file);
    }
    for (const { key, value } of listTexts(doc).filter((text) => text.key.endsWith(":rich"))) {
      count += 1;
      if (value.length > 1) split += 1;
      assert.ok(toText(value).trim(), `${file} ${key}`);
      assert.doesNotMatch(toText(value), /^ | $| {2}| \n|\n /, `${file} ${key}`);
    }
  }
  assert.deepEqual(others, ["promotional-offer.html", "promotional-offer.html"]);
  assert.ok(split >= 99, `${split} split texts`);
  assert.ok(count > 1100, `${count} texts`);
});

test("writing a text back as it was changes nothing that people see", () => {
  const show = (html) => {
    const $ = load(html);
    const walk = (node) => {
      if (node.type === "text") return node.data.replace(/[ \t\r\n]+/g, " ");
      if (node.type === "comment") return `<!--${node.data}-->`;
      const attributes = JSON.stringify(node.attribs ?? {});
      return `<${node.name}${attributes}>${(node.children ?? []).map(walk).join("")}</>`;
    };
    return walk($("body")[0]).replace(/ *(<\/?[^>]*>) */g, "$1");
  };
  for (const [file, html] of templates) {
    const texts = listTexts(parseEmail(html)).filter(({ key }) => key.endsWith(":rich"));
    const edits = new Map(texts.map(({ key, value }) => [key, value]));
    const written = applyEdits(html, edits);
    assert.equal(show(written), show(html), file);
    const again = parseEmail(written);
    texts.forEach(({ key, value }) => assert.deepEqual(readSource(again, key), value, file));
  }
});

const open = (html, saved) => {
  const email = createEditedEmail({ background: "#ffffff" });
  email.load(html, saved);
  return email;
};
const fieldOf = (email, label) =>
  email.describe("1").fields.find((field) => field.label.startsWith(label));

// People's browsers hold saves like this one, from when a sentence was in parts.
test("a save with a sentence in parts opens with the sentence as one", () => {
  const saved = {
    html: HTML,
    edits: [["2:text0", "Relax & rest."], ["1:text0", "Line one\nline <two>"], ["3:href", "https://a.co"]],
    layout: [],
    colors: [],
    copyCount: 0,
  };
  const email = open(HTML, saved);
  assert.deepEqual(fieldOf(email, "Text").value, [
    ["Relax & rest.", 2],
    [" Line one\nline <two> "],
    ["Privacy settings", 3],
  ]);
  assert.equal(email.countChanges(), 1);
  assert.match(email.getHtml(), /<strong>Relax &amp; rest\.<\/strong> Line one<br \/>line &lt;two&gt; <a href="https:\/\/a\.co"/);
  assert.deepEqual(open(HTML, JSON.parse(JSON.stringify(email.getSaved()))).getHtml(), email.getHtml());

  const cleared = open(HTML, { ...saved, edits: ["1", "2", "3"].map((id) => [`${id}:text0`, ""]) });
  assert.deepEqual(fieldOf(cleared, "Text").value, []);
  assert.match(cleared.getHtml({ withIds: true }), /<p[^>]* data-edit-empty/);
  cleared.resetEdit("1:rich");
  assert.equal(cleared.getHtml(), HTML);
});

test("a save in parts keeps the company name in all of them", () => {
  const html = `<body><p><b>The Acme</b> team at Acme. <a href="#">Go</a></p><p>Bye</p></body>`;
  const saved = {
    html,
    edits: [["1:text0", "best of \uFDD0."]],
    layout: [],
    colors: [],
    name: { from: "Acme", to: "The" },
    copyCount: 0,
  };
  const email = open(html, saved);
  const read = () => toText(fieldOf(email, "Text").value);
  assert.equal(read(), "The The best of The. Go");
  email.setName("Lumen");
  assert.equal(read(), "The Lumen best of Lumen. Go");
  assert.equal(email.countNamePlaces(), 2);
});

test("the address of a link that was taken out is kept, but not counted", () => {
  const email = open(HTML);
  email.setEdit(fieldOf(email, "Link on"), "https://a.co");
  assert.equal(email.countChanges(), 1);
  assert.deepEqual(findUnfinished(email), []);
  email.setEdit(fieldOf(email, "Text"), [["All new"]]);
  assert.equal(email.countChanges(), 1);
  assert.equal(fieldOf(email, "Link on"), undefined);
  email.setEdit(fieldOf(email, "Text"), [["All "], ["new", 3], [" "], ["here", "link1"]]);
  assert.equal(email.countChanges(), 1);
  assert.equal(email.listChanges()[0].keys.length, 2);
  assert.match(email.getHtml(), /All <a href="https:\/\/a\.co"[^>]*>new<\/a> <a href="#"/);
  assert.deepEqual(findUnfinished(email), ["1:link1"]);
  assert.doesNotMatch(email.getHtml(), /data-edit/);
});

test("a reset forgets the address and color of what was added to the text", () => {
  const html = `<body><p>All good here</p><p>Two</p></body>`;
  const linked = [["All "], ["good", "link1"], [" "], ["here", "bold"]];
  const email = open(html);
  const link = () => {
    email.setEdit(fieldOf(email, "Text"), linked);
    email.setEdit(fieldOf(email, "Link on"), "https://a.co");
    email.setEdit(fieldOf(email, "Bold color"), "#ff0000");
    assert.equal(email.listChanges()[0].keys.length, 3);
  };
  const isForgotten = (item) => {
    assert.equal(item.countChanges(), 0);
    assert.equal(item.getHtml(), html);
    item.setEdit(fieldOf(item, "Text"), [["All good "], ["here", "link1"]]);
    assert.equal(fieldOf(item, "Link on").value, "#");
  };
  link();
  email.record({ name: "link change" });
  email.resetEdit("1:rich");
  email.record({ name: "text reset" });
  isForgotten(email);
  // Typing the words of the file again is a reset too.
  link();
  email.setEdit(fieldOf(email, "Text"), [["All good here"]]);
  isForgotten(email);
  // Edits that were saved before this was so.
  const saved = { ...open(html).getSaved(), edits: [["1:link1", "https://a.co"]] };
  isForgotten(open(html, saved));
});

test("bold words in a link are in the color of the link", () => {
  const text = [["Open ", 3], ["settings", 3, 2], [" now", 2]];
  const html = HTML.replace("<strong>", '<strong style="color: #111111">');
  assert.match(
    applyEdits(html, new Map([["1:rich", text], ["1:linkColor", "#ff0000"]])),
    /<a href="#" style="color: #ff0000">Open <strong style="color: #ff0000">settings<\/strong><\/a><strong style="color: #111111"> now<\/strong>/,
  );
});

test("a duplicate has its own links, and a new name changes every part of a text", () => {
  const html = `<body><p><strong>Acme</strong> is here. Ask Acme.</p><p>Two</p><p>Three</p></body>`;
  const email = createEditedEmail({ background: "#ffffff" });
  email.load(html);
  email.setEdit(fieldOf(email, "Text"), [["Acme", 2], [" and "], ["Acme shop", "link1"]]);
  email.setEdit(fieldOf(email, "Link on"), "https://a.co");
  const copy = email.changeSection("duplicate", email.findSection("1"), "1");
  const field = email.describe(copy).fields.find(({ mark }) => mark === "link1");
  assert.deepEqual([field.key, field.value], ["1~1:link1", "https://a.co"]);
  email.setEdit(field, "#");
  assert.deepEqual(findUnfinished(email), ["1~1:link1"]);
  email.setName("Lumen");
  assert.equal(email.countNamePlaces(), 4);
  const later = open(html, JSON.parse(JSON.stringify(email.getSaved())));
  assert.equal(later.getHtml(), email.getHtml());
  assert.equal(
    later.getHtml().replace(/ style="[^"]*"/g, ""),
    `<body><p><strong>Lumen</strong> and <a href="https://a.co">Lumen shop</a></p><p><strong>Lumen</strong> and <a href="#">Lumen shop</a></p><p>Two</p><p>Three</p></body>`,
  );
});

test("what was typed is found for every keyboard", () => {
  const find = (before, after, caret, selection) => {
    const { start, end, characters } = findTyped(before, after, caret, selection);
    return [start, end, characters];
  };
  assert.deepEqual(find("a cat", "a caat", 4), [3, 3, "a"]);
  assert.deepEqual(find("aaa", "aaaa", 1), [0, 0, "a"]);
  assert.deepEqual(find("aaa", "aa", 1), [1, 2, ""]);
  assert.deepEqual(find("teh end", "the end", 3), [1, 3, "he"]);
  // The new text can start with the same letter as the one it replaces.
  assert.deepEqual(find("No action", "N", 1, { start: 0, end: 9 }), [0, 9, "N"]);
  assert.deepEqual(find("No action", "", 0, { start: 0, end: 9 }), [0, 9, ""]);
  // A selection that does not fit what happened is ignored.
  assert.deepEqual(find("one two", "one twos", 8, { start: 0, end: 3 }), [7, 7, "s"]);
});

test("a place in the email is found in the text, whatever spaces the file has", () => {
  // A line of the file and the space around it show as one space, or as none.
  assert.deepEqual(countShown("a  b"), [0, 1, 2, 2, 3]);
  assert.deepEqual(countShown(" a \n b "), [0, 0, 1, 1, 2, 2, 3, 3]);
  const text = "Hello there,\nfriend of Acme.";
  const shown = "     Hello there,   \n       friend   of Acme.     ";
  const find = (words, offset = 0) => findShownPlace(text, shown, shown.indexOf(words) + offset);
  assert.equal(find("Hello"), 0);
  assert.equal(find("there"), text.indexOf("there"));
  assert.equal(find("friend"), text.indexOf("friend"));
  assert.equal(find("of", 2), text.indexOf("of") + 2);
  // After the last word, and after the space that the file has behind it.
  assert.equal(find("Acme.", 5), text.length);
  assert.equal(findShownPlace(text, shown, shown.length), text.length);
  // Spaces that someone typed are in the text, and show as one in the email too.
  assert.equal(findShownPlace("a  b", "a  b", 3), 3);
  assert.equal(findShownPlace("  Hi", "Hi", 0), 2);
  // A space that never breaks is a character like any other.
  assert.equal(findShownPlace("a\u00a0\u00a0b", " a\u00a0\u00a0b", 4), 3);
  assert.equal(findShownPlace("😀 hi", "  😀   hi", 7), 3);
  // The email can still show the text from before the last key or undo.
  const [old, now] = ["No action required. Using Acme", "No action needed. Using Acme"];
  assert.equal(findShownPlace(now, old, old.indexOf("action")), now.indexOf("action"));
  assert.equal(findShownPlace(now, old, old.indexOf("Using")), now.indexOf("Using"));
  assert.equal(findShownPlace(now, old, old.indexOf(". Using")), now.indexOf(". Using"));
  // In the word that is gone, the place is in the one that came back.
  assert.equal(findShownPlace(now, old, old.indexOf("quired")), now.indexOf("ed."));
  assert.equal(findShownPlace(now, old, old.length), now.length);
  assert.equal(findShownPlace("", old, 4), 0);
});

// The characters of an element as a page has them, with "\n" only for a line break.
const readPage = (node) =>
  node.children
    .map((child) => {
      if (child.type === "text") return child.data.replace(/\n/g, " ");
      return child.name === "br" ? "\n" : readPage(child);
    })
    .join("");

test("every text of every template shows the characters that its box has", () => {
  const show = (text) => {
    const counts = countShown(text);
    return text.split("").filter((_, index) => counts[index + 1] > counts[index]).join("");
  };
  templates.forEach((html, file) => {
    const $ = load(applyEdits(html, new Map(), { withIds: true }));
    listTexts(parseEmail(html))
      .filter(({ key }) => key.endsWith(":rich"))
      .forEach(({ key, value }) => {
        const [element] = $(`[data-edit-id="${key.split(":")[0]}"]`);
        assert.equal(show(readPage(element)), show(toText(value)), `${file} ${key}`);
      });
  });
});

test("a double-click finds the word, and an undo the place of its change", () => {
  const text = "Review the changes.";
  const find = (place) => {
    const { start, end } = findWord(text, place);
    return text.slice(start, end);
  };
  assert.deepEqual([0, 3, 7, 9, 11].map(find), ["Review", "Review", "the", "the", "changes"]);
  // On the last letter, the place is the end of the word.
  assert.deepEqual([6, 10, 18].map(find), ["Review", "the", "changes"]);
  assert.equal(find(19), ".");
  assert.deepEqual(findWord("", 0), { start: 0, end: 0 });

  // After an undo, the caret is where the typed words were, or behind those that are back.
  assert.equal(findCaretAfter("We are AAA updating", 11, "We are updating"), 7);
  assert.equal(findCaretAfter("We are updating", 7, "We are AAA updating"), 11);
  // Both words end the same, which says nothing about where the change ended.
  assert.equal(findCaretAfter("No action required.", 18, "No action needed."), 16);
  assert.equal(findCaretAfter("Same text", 4, "Same text"), 4);
  // The change is behind the caret, so that is where it goes.
  assert.equal(findCaretAfter("Go now", 2, "Go right now"), 8);
  assert.equal(findCaretAfter("", 0, "Back"), 4);
});
