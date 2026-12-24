import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { isHidden, parseEmail, readText } from "../email-edits.js";
import { emailToText } from "../email-to-text.js";

const TEMPLATES = new URL("../templates/", import.meta.url);
const files = (await readdir(TEMPLATES)).filter((file) => file.endsWith(".html"));
const squash = (text) => text.replace(/[^\p{L}\p{N}$%{}]+/gu, " ").trim();
// The avatars beside "Maya Chen" and "Daniel Okafor".
const LEFT_OUT = ["MC", "DO"];

test("the plain text has every text and placeholder that an email shows", async () => {
  for (const file of files) {
    const html = await readFile(new URL(file, TEMPLATES), "utf8");
    const doc = parseEmail(html);
    const isShown = (node) =>
      !node || (!isHidden(doc, node) && isShown(doc.nodes[node.parent]));
    const text = emailToText(html);
    doc.nodes
      .filter((node) => node.isBody && isShown(node))
      .flatMap((node) => node.texts.map((range) => readText(doc, range)))
      .filter((shown) => !LEFT_OUT.includes(shown))
      .forEach((shown) => assert.ok(squash(text).includes(squash(shown)), `${shown} in ${file}`));
    for (const [placeholder] of html.matchAll(/\{\{[^}\n]+\}\}|\$\{[^}\n]+\}/g)) {
      assert.ok(text.includes(placeholder), `${placeholder} in ${file}`);
    }
    assert.doesNotMatch(text, /undefined|<\w|&\w+;|\n{3}/, file);
  }
});
