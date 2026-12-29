import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { previewTemplates } from "../src/editor/preview-templates.js";

const inRepo = (path) => new URL(`../${path}`, import.meta.url);
const readText = (path) => readFile(inRepo(path), "utf8");

// A new template has to be added to each of these by hand.
test("the preview page, the catalog and the README list every template", async () => {
  const files = (await readdir(inRepo("templates")))
    .filter((file) => file.endsWith(".html"))
    .map((file) => file.replace(/\.html$/, ""))
    .sort();
  const metadata = JSON.parse(await readText("scripts/template-metadata.json"));
  const readme = await readText("README.md");
  const lists = {
    "preview-templates.js": Object.keys(previewTemplates),
    "scripts/template-metadata.json": Object.keys(metadata).map((file) =>
      file.replace(/\.html$/, ""),
    ),
    "README.md": [...readme.matchAll(/preview\.html\?template=([\w-]+)/g)].map(([, id]) => id),
  };
  for (const [name, ids] of Object.entries(lists)) {
    assert.deepEqual(ids.sort(), files, name);
  }
});
