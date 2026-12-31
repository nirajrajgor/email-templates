import assert from "node:assert/strict";
import test from "node:test";

import { load } from "cheerio";
import sharp from "sharp";

import { createEditedEmail } from "../src/email/edited-email.js";
import { isDriveLink, isLocalFile, isSvgLink } from "../src/email/email-edits.js";
import { SAMPLE_LOGO_RATIO } from "../src/email/new-logo.js";
import { previewTemplates } from "../src/editor/preview-templates.js";
import { templates } from "./templates.js";

const LONG = { width: 851, height: 120 };
const SQUARE = { width: 400, height: 400 };
const LINK = "https://example.com/logo.png";
const isSample = (src) => /\/acme(_white)?\.png$/.test(src);

const open = (id, saved) => {
  const email = createEditedEmail(previewTemplates[id]);
  email.load(templates.get(`${id}.html`), saved);
  return email;
};
const read = (email) => load(email.getHtml({ withIds: true }));
const findLogos = (email) =>
  read(email)("img")
    .toArray()
    .filter(({ attribs }) => isSample(attribs.src))
    .map(({ attribs }) => attribs["data-edit-id"]);
const setImage = (email, ref, value) => {
  const field = email.describe(ref).fields.find(({ key }) => key === `${ref}:src`);
  email.setEdit(field, value);
  email.record({ name: "image link change", target: ref });
};
const readImage = (email, ref) => read(email)(`img[data-edit-id="${ref}"]`).attr();
const readSize = ({ width, height, style }) => ({ width, height, style });

// The logo of an email with a new picture in it.
const fit = (id, size, index = 0) => {
  const email = open(id);
  const ref = findLogos(email)[index];
  setImage(email, ref, LINK);
  email.setPictureSize(LINK, size);
  return readImage(email, ref);
};

test("the sample logos have the ratio that a new one is measured against", async () => {
  for (const file of ["acme.png", "acme_white.png"]) {
    const { width, height } = await sharp(`public/${file}`).metadata();
    assert.equal(width / height, SAMPLE_LOGO_RATIO);
  }
});

test("a new logo gets the area of the old one", () => {
  const long = fit("price-drop", LONG);
  assert.deepEqual([long.width, long.height], ["98", "14"]);
  assert.match(long.style, /width: 98px; height: auto; border: 0; max-width: 100%/);
  const square = fit("price-drop", SQUARE);
  assert.deepEqual([square.width, square.height], ["37", "37"]);
});

test("the size in the file can be a height, an attribute or a limit", () => {
  assert.equal(fit("back-in-stock", LONG).width, "98");
  assert.equal(fit("ecommerce-order", LONG).width, "98");
  assert.equal(fit("product-review", LONG).width, "126");
  assert.equal(fit("password-reset", LONG).width, "209");
  const limited = fit("gift-decor", LONG);
  assert.equal(limited.width, "174");
  assert.match(limited.style, /max-width: 100%/);
});

test("a new logo gets the same area in every template", () => {
  let count = 0;
  for (const [file] of templates) {
    const id = file.replace(".html", "");
    const email = open(id);
    findLogos(email).forEach((ref, index) => {
      const { style } = readImage(email, ref);
      const long = fit(id, LONG, index);
      // The tiles of a grid are as wide as the grid makes them.
      if (/width: 100%/.test(style) && !/max-width/.test(style)) {
        assert.deepEqual(readSize(long), readSize(readImage(email, ref)), id);
        return;
      }
      count += 1;
      const square = fit(id, SQUARE, index);
      const areas = [long, square].map(({ width, height }) => width * height);
      assert.ok(Math.abs(areas[0] / areas[1] - 1) < 0.1, `${id}: ${areas}`);
      assert.ok(Number(long.width) > Number(square.width), id);
    });
  }
  assert.equal(count, 42);
});

test("a picture that is not a logo, or is not known, keeps the size in the file", () => {
  const email = open("price-drop");
  const [logo] = findLogos(email);
  const before = readImage(email, logo);
  setImage(email, logo, "{{ .Logo }}");
  assert.deepEqual(readSize(readImage(email, logo)), readSize(before));

  const product = read(email)("img")
    .toArray()
    .find(({ attribs }) => attribs["data-edit-id"] !== logo).attribs;
  setImage(email, product["data-edit-id"], LINK);
  email.setPictureSize(LINK, LONG);
  assert.deepEqual(readSize(readImage(email, product["data-edit-id"])), readSize(product));
});

test("the size goes with the link, in an undo, a reset, a duplicate and a visit later", () => {
  const email = open("price-drop");
  const [ref] = findLogos(email);
  const original = email.getHtml();
  setImage(email, ref, LINK);
  assert.equal(email.setPictureSize(LINK, LONG), true);
  assert.equal(email.setPictureSize(LINK, LONG), false);
  assert.equal(email.countChanges(), 1);
  const fitted = email.getHtml();

  const saved = JSON.parse(JSON.stringify(email.getSaved()));
  assert.equal(open("price-drop", saved).getHtml(), fitted);

  const copy = email.changeSection("duplicate", email.findSection(ref), ref);
  assert.equal(readImage(email, copy).width, "98");
  email.resetEdit(`${copy}:src`);
  assert.equal(readImage(email, copy).width, "56");
  assert.equal(readImage(email, ref).width, "98");

  email.reset();
  assert.equal(email.getHtml(), original);
  assert.deepEqual(email.getSaved().pictures, []);

  setImage(email, ref, LINK);
  assert.equal(email.getHtml(), fitted);
  email.undo();
  assert.equal(email.getHtml(), original);
});

const readAlt = (email, ref) => readImage(email, ref).alt;
const findAltField = (email, ref) =>
  email.describe(ref).fields.find(({ key }) => key === `${ref}:alt`);

test("a new logo is not described with the name in the file", () => {
  for (const [file] of templates) {
    const email = open(file.replace(".html", ""));
    findLogos(email).forEach((ref) => {
      setImage(email, ref, LINK);
      assert.equal(readAlt(email, ref), "Logo", file);
      assert.equal(findAltField(email, ref).value, "Logo", file);
      email.resetEdit(`${ref}:src`);
    });
    assert.equal(email.getHtml(), templates.get(file));
  }
});

test("a new logo is described with the company name, or with what people wrote", () => {
  const email = open("password-reset");
  const [ref] = findLogos(email);
  email.setName("Nova & Co");
  assert.equal(readAlt(email, ref), "Company Logo");
  setImage(email, ref, LINK);
  assert.equal(readAlt(email, ref), "Nova & Co");
  assert.match(email.getHtml(), /alt="Nova &amp; Co"/);
  assert.equal(email.isEdited(`${ref}:alt`), false);
  assert.equal(email.countChanges(), 2);

  email.setEdit(findAltField(email, ref), "Nova, the shoe store");
  email.setName("Other");
  assert.equal(readAlt(email, ref), "Nova, the shoe store");
  email.setEdit(findAltField(email, ref), "Other");
  assert.equal(email.isEdited(`${ref}:alt`), false);
  email.setName("");
  assert.equal(readAlt(email, ref), "Logo");
});

test("a file on a computer is told by its path", () => {
  ["C:\\logos\\a.png", '"C:\\a.png"', "file:///a.png", "/Users/me/a.png", "~/a.png"].forEach(
    (link) => assert.ok(isLocalFile(link), link),
  );
  ["https://a.co/Users/a.png", "cid:logo", "{{ logo }}", "data:image/png;base64,x"].forEach(
    (link) => assert.ok(!isLocalFile(link), link),
  );
});

test("an SVG is told by its link", () => {
  ["https://a.co/logo.svg", "https://a.co/logo.SVG?v=2", "data:image/svg+xml,x"].forEach(
    (link) => assert.ok(isSvgLink(link), link),
  );
  ["https://a.co/logo.png", "https://a.co/logo.png?from=a.svg", "https://svg.co/a"].forEach(
    (link) => assert.ok(!isSvgLink(link), link),
  );
});

test("a Google Drive link is told by its address", () => {
  [
    "https://drive.google.com/file/d/1aB2/view?usp=sharing",
    "http://drive.google.com/uc?export=view&id=1aB2",
    "https://drive.google.com",
  ].forEach((link) => assert.ok(isDriveLink(link), link));
  [
    "https://a.co/drive.google.com/logo.png",
    "https://drive.google.com.a.co/logo.png",
    "https://a.co/logo.png?from=https://drive.google.com/",
  ].forEach((link) => assert.ok(!isDriveLink(link), link));
});
