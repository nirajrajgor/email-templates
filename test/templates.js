// The HTML of every template by its file name, for the tests to share.
import { readdir, readFile } from "node:fs/promises";

const FOLDER = new URL("../templates/", import.meta.url);
const files = (await readdir(FOLDER)).filter((file) => file.endsWith(".html"));

export const templates = new Map(
  await Promise.all(
    files.map(async (file) => [file, await readFile(new URL(file, FOLDER), "utf8")]),
  ),
);
