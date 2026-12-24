import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createEditedEmail } from "../edited-email.js";
import { previewTemplates } from "../preview-templates.js";

const html = await readFile(
  new URL("../templates/back-in-stock.html", import.meta.url),
  "utf8",
);

const setUp = () => {
  const email = createEditedEmail(previewTemplates["back-in-stock"]);
  email.load(html);
  const ref = email.findMainRef();
  const setText = (value, at = ref) => {
    const field = email.describe(at).fields.find(({ kind }) => kind === "text");
    email.setEdit(field, value);
    email.record({ name: "text change", target: at });
  };
  const setColor = (value) => {
    email.setColor(email.colors[0], value);
    email.record({ name: "brand color change" });
  };
  const change = (action, at = ref) => {
    const next = email.changeSection(action, email.findSection(at), at);
    email.record({ name: `${action} section`, target: at });
    return next;
  };
  return { email, ref, setText, setColor, change };
};

test("an email can be asked about before it has loaded", () => {
  const email = createEditedEmail({ background: "#ffffff" });
  assert.equal(email.isLoaded(), false);
  assert.equal(email.countChanges(), 0);
  assert.equal(email.lastStep(), null);
  assert.equal(email.undo(), null);
  assert.equal(email.getBackground(), "#ffffff");
});

test("one undo covers texts, colors and sections, back to the exact file", () => {
  const { email, setText, setColor, change } = setUp();
  const versions = [email.getHtml()];
  assert.equal(versions[0], html);
  const steps = [
    () => setColor("#2563eb"),
    () => change("duplicate"),
    () => change("up"),
    () => setText("Almost out?"),
  ];
  steps.forEach((step, index) => {
    step();
    assert.equal(email.countChanges(), index + 1);
    versions.push(email.getHtml());
  });
  assert.equal(new Set(versions).size, versions.length);

  for (const version of versions.slice(0, -1).reverse()) {
    assert.ok(email.undo());
    assert.equal(email.getHtml(), version);
  }
  assert.equal(email.countChanges(), 0);
  assert.equal(email.undo(), null);
});

test("a reset takes everything back, and can be undone", () => {
  const { email, setText, setColor, change } = setUp();
  const background = email.getBackground();
  setText("Almost out?");
  setColor("#2563eb");
  change("duplicate");
  const changed = email.getHtml();
  const changedBackground = email.getBackground();
  assert.notEqual(changedBackground, background);

  email.reset();
  email.record({ name: "reset all" });
  assert.equal(email.getHtml(), html);
  assert.equal(email.getBackground(), background);
  assert.equal(email.colors[0].to, email.colors[0].from);

  email.undo();
  assert.equal(email.getHtml(), changed);
  assert.equal(email.getBackground(), changedBackground);
});

test("a new duplicate never gets the edits of one that was undone", () => {
  const { email, setText, change } = setUp();
  const first = change("duplicate");
  setText("Only in the first duplicate", first);
  email.undo();
  email.undo();
  const second = change("duplicate");
  assert.notEqual(second, first);
  assert.equal(email.isPresent(first), false);
  assert.doesNotMatch(email.getHtml(), /Only in the first duplicate/);
});

test("a section change that is not possible leaves the email as it is", () => {
  const { email, ref, change } = setUp();
  while (email.canChangeSection("up", email.findSection(ref))) change("up");
  const before = email.getHtml();
  assert.equal(email.changeSection("up", email.findSection(ref), ref), ref);
  assert.equal(email.getHtml(), before);
  change("duplicate");
  assert.notEqual(email.getHtml(), before);
  email.undo();
  assert.equal(email.getHtml(), before);
});

test("an unknown section action is an error", () => {
  const { email, ref } = setUp();
  const section = email.findSection(ref);
  assert.throws(() => email.changeSection("sideways", section, ref), /sideways/);
  assert.throws(() => email.canChangeSection("sideways", section), /sideways/);
  assert.equal(email.getHtml(), html);
});
