import assert from "node:assert/strict";
import test from "node:test";

import { findBackPage } from "../src/editor/back-page.js";
import { COLLECTIONS } from "../src/gallery/collections.js";

const SITE = "https://nirajrajgor.github.io/email-templates/";
const EDITOR = `${SITE}preview.html?template=gift-card`;

const pageFrom = (referrer) => findBackPage(referrer, EDITOR)?.page ?? null;

test("each page of the gallery is found, with or without .html", () => {
  for (const { page, label } of COLLECTIONS) {
    assert.deepEqual(findBackPage(`${SITE}${page}`, EDITOR)?.label, label);
    assert.equal(pageFrom(`${SITE}${page.replace(".html", "")}`), page);
  }
});

test("the homepage is found under each of its addresses", () => {
  for (const address of ["", "index.html", "index", "?category=auth", "#faq"]) {
    assert.equal(pageFrom(`${SITE}${address}`), "index.html", address);
  }
});

test("any other page is not one to go back to", () => {
  const others = [
    "",
    "https://www.google.com/",
    "https://example.com/email-templates/supabase.html",
    "https://nirajrajgor.github.io/",
    "https://nirajrajgor.github.io/other/supabase.html",
    EDITOR,
    `${SITE}templates/gift-card.html`,
  ];
  for (const referrer of others) assert.equal(pageFrom(referrer), null, referrer);
});
