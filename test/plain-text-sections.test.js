import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { parseEmail, readText } from "../email-edits.js";
import { findSections } from "../email-sections.js";
import { mapPlainText } from "../plain-text-sections.js";

const TEMPLATES = new URL("../templates/", import.meta.url);
const read = (file) => readFile(new URL(file, TEMPLATES), "utf8");

const indent = (text) => text.replace(/^(?=.)/gm, "    ");

const describeMatches = async (file) => {
  const doc = parseEmail(await read(file));
  const plain = await read(file.replace(/html$/, "txt"));
  const { parts } = mapPlainText(plain, doc, findSections(doc));
  const sections = [...parts.values()].map(({ first, last, start, end, isShared }) => {
    const texts = doc.nodes
      .slice(first, last + 1)
      .flatMap((node) => node.texts.map((range) => readText(doc, range)));
    const title = `[${texts.join(" | ").slice(0, 70) || "no text"}]`;
    const match = start === null ? "(nothing)" : plain.slice(start, end);
    return `${title}${isShared ? " NOT UPDATED" : ""}\n${indent(match)}`;
  });
  return `# ${file}\n\n${sections.join("\n\n")}\n`;
};

// The matching is a best guess, so read the diff of this file when a template
// is added or changed: each section must have its own lines of the plain text.
// To accept the changes, run: node --test --test-update-snapshots
test("each section is matched to its lines of the plain text", async (t) => {
  const files = (await readdir(TEMPLATES)).filter((file) => file.endsWith(".html"));
  const matches = await Promise.all(files.sort().map(describeMatches));
  t.assert.fileSnapshot(
    matches.join("\n"),
    new URL("plain-text-sections.snapshot.txt", import.meta.url).pathname,
    { serializers: [(value) => value] },
  );
});
