// The HTML of every template by its file name, for the tests to share.
import { readdir, readFile } from "node:fs/promises";

import { ancestorsOf, describeElement, isHidden, parseEmail } from "../src/email/email-edits.js";

const FOLDER = new URL("../templates/", import.meta.url);
const files = (await readdir(FOLDER)).filter((file) => file.endsWith(".html"));

export const templates = new Map(
  await Promise.all(
    files.map(async (file) => [file, await readFile(new URL(file, FOLDER), "utf8")]),
  ),
);

// The main heading of an email, or its first visible text.
export const findMainElement = (html) => {
  const doc = parseEmail(html);
  const elements = doc.nodes
    .filter((node) => node.texts.length)
    .filter((node) => ancestorsOf(doc, node).every((item) => !isHidden(doc, item)))
    .map((node) => describeElement(doc, node.id));
  return elements.find(({ label }) => label === "Heading") ?? elements[0];
};
