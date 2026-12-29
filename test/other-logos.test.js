import assert from "node:assert/strict";
import test from "node:test";

import { load } from "cheerio";

import { createEditedEmail } from "../edited-email.js";
import { previewTemplates } from "../preview-templates.js";
import { templates } from "./templates.js";

const LINK = "https://example.com/logo.png";
const NEW_LINK = "https://example.com/new-logo.png";
const NONE = new Set();

const open = (id) => {
  const email = createEditedEmail(previewTemplates[id]);
  email.load(templates.get(`${id}.html`));
  return email;
};
const findImages = (email) =>
  load(email.getHtml({ withIds: true }))("img")
    .toArray()
    .map(({ attribs }) => attribs);
const findSamples = (email) =>
  findImages(email)
    .filter(({ src }) => /\/acme(_white)?\.png$/.test(src))
    .map((attribs) => attribs["data-edit-id"]);
const edit = (email, ref, property, value) => {
  const key = `${ref}:${property}`;
  email.setEdit(email.describe(ref).fields.find((field) => field.key === key), value);
};
const readImage = (email, ref) =>
  findImages(email).find((attribs) => attribs["data-edit-id"] === ref);

test("only the emails with a second logo of the company get an offer", () => {
  const found = {};
  for (const [file] of templates) {
    const id = file.replace(".html", "");
    findSamples(open(id)).forEach((ref, index) => {
      const email = open(id);
      edit(email, ref, "src", LINK);
      const other = email.findOtherLogos(ref, NONE);
      if (other) (found[id] ??= []).push([index, other.refs.length, other.version, other.place]);
    });
  }
  // The five in the middle of the last two stand for other brands.
  assert.deepEqual(found, {
    "gift-card": [[0, 1, "light", "down"], [1, 1, "dark", "up"]],
    "gift-decor": [[0, 1, null, "down"], [6, 1, null, "up"]],
    "shopping-deals": [[0, 1, null, "down"], [6, 1, null, "up"]],
  });
});

test("the sample logo says which backgrounds are dark", () => {
  for (const id of ["gift-card", "gift-decor", "shopping-deals"]) {
    const refs = findSamples(open(id));
    const isWhite = (ref) => readImage(open(id), ref).src.includes("acme_white");
    const [first, last] = [refs[0], refs.at(-1)];
    const email = open(id);
    edit(email, first, "src", LINK);
    const { version } = email.findOtherLogos(first, NONE);
    assert.equal(version !== null, isWhite(first) !== isWhite(last), id);
  }
});

test("replacing takes the description along and is one step", () => {
  const email = open("shopping-deals");
  const refs = findSamples(email);
  const [first, last] = [refs[0], refs.at(-1)];
  assert.equal(email.findOtherLogos(first, NONE), null);
  edit(email, first, "src", LINK);
  edit(email, first, "alt", "Nova shoes");
  email.record({ name: "image link change", target: first });
  email.copyLogo(first, email.findOtherLogos(first, NONE).refs);
  email.record({ name: "other logo change", target: first });
  assert.equal(readImage(email, last).src, LINK);
  assert.equal(readImage(email, last).alt, "Nova shoes");
  assert.equal(findSamples(email).length, 5);
  assert.equal(email.findOtherLogos(first, NONE), null);
  email.undo();
  assert.equal(readImage(email, first).src, LINK);
  assert.deepEqual(email.findOtherLogos(first, NONE).refs, [last]);
});

test("a logo that people changed themselves stays out, one with the last picture does not", () => {
  const email = open("shopping-deals");
  const refs = findSamples(email);
  const [first, last] = [refs[0], refs.at(-1)];
  edit(email, first, "src", LINK);
  edit(email, last, "src", LINK);
  edit(email, first, "src", NEW_LINK);
  assert.equal(email.findOtherLogos(first, NONE), null);
  const other = email.findOtherLogos(first, new Set([LINK, NEW_LINK]));
  assert.deepEqual([other.refs, other.isOld], [[last], true]);
});

test("the last picture is the right one on another background", () => {
  const email = open("gift-card");
  const [header, card] = findSamples(email);
  edit(email, header, "src", LINK);
  edit(email, card, "src", NEW_LINK);
  assert.equal(email.findOtherLogos(card, new Set([LINK, NEW_LINK])), null);
});

test("removed logos are left out, and duplicates on the same background come first", () => {
  const email = open("gift-card");
  const [header, card] = findSamples(email);
  email.changeSection("duplicate", email.findSection(card), card);
  edit(email, card, "src", LINK);
  const copy = `${card}~1`;
  assert.deepEqual(email.findOtherLogos(card, NONE).refs, [copy]);
  assert.equal(email.findOtherLogos(card, NONE).version, null);
  email.copyLogo(card, [copy]);
  const rest = email.findOtherLogos(card, NONE);
  assert.deepEqual([rest.refs, rest.version, rest.place], [[header], "dark", "up"]);
  email.changeSection("remove", email.findSection(header), header);
  assert.equal(email.findOtherLogos(card, NONE), null);
});

test("the background counts as it is now", () => {
  const email = open("gift-card");
  const [header] = findSamples(email);
  edit(email, header, "src", LINK);
  email.setColor(email.colors[0], "#ffe08a");
  assert.equal(email.findOtherLogos(header, NONE).version, null);
});
