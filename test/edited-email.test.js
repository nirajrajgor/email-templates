import assert from "node:assert/strict";
import test from "node:test";

import { createEditedEmail } from "../src/email/edited-email.js";
import { parseEmail, readText } from "../src/email/email-edits.js";
import { previewTemplates } from "../src/editor/preview-templates.js";
import { findMainElement, templates } from "./templates.js";

const html = templates.get("back-in-stock.html");

const setUp = () => {
  const email = createEditedEmail(previewTemplates["back-in-stock"]);
  email.load(html);
  const ref = String(findMainElement(html).id);
  const setText = (value, at = ref) => {
    const field = email.describe(at).fields.find(({ kind }) => kind === "rich");
    email.setEdit(field, [[value]]);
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
  // The duplicate takes the place of the section that moves up, so the email still
  // has just one section more.
  const steps = [
    [() => setColor("#2563eb"), 1],
    [() => change("duplicate"), 2],
    [() => change("up"), 2],
    [() => setText("Almost out?"), 3],
  ];
  steps.forEach(([step, count]) => {
    step();
    assert.equal(email.countChanges(), count);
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

test("saved edits give the same email on a later visit", () => {
  const { email, setText, setColor, change } = setUp();
  setColor("#2563eb");
  const first = change("duplicate");
  setText("Only in the first duplicate", first);
  const saved = JSON.parse(JSON.stringify(email.getSaved()));

  const later = setUp();
  later.email.load(html, saved);
  assert.equal(later.email.getHtml(), email.getHtml());
  assert.equal(later.email.countChanges(), email.countChanges());
  assert.equal(later.email.lastStep(), null);
  assert.notEqual(later.change("duplicate"), first);

  later.email.reset();
  assert.equal(later.email.getHtml(), html);
});

test("the edits in a removed section are saved, but not those in a removed duplicate", () => {
  const { email, setText, change } = setUp();
  const copy = change("duplicate");
  setText("Only in the duplicate", copy);
  change("remove", copy);
  assert.deepEqual(email.getSaved().edits, []);
  setText("Kept");
  change("remove");
  assert.match(JSON.stringify(email.getSaved().edits), /Kept/);
  assert.doesNotMatch(email.getHtml(), /Kept/);
});

test("saved edits stay on the file they were made on, until a reset", () => {
  const { email, setText, setColor } = setUp();
  setText("Almost out?");
  setColor("#2563eb");
  const saved = JSON.parse(JSON.stringify(email.getSaved()));

  // The new file has one element more at the top, and another brand color.
  const newHtml = html.replace(/<body[^>]*>/, "$&<p>New</p>");
  assert.notEqual(newHtml, html);
  const later = createEditedEmail({ ...previewTemplates["back-in-stock"], brand: "#b42318" });
  later.load(newHtml, saved);
  assert.equal(later.getHtml(), email.getHtml());
  assert.equal(later.countChanges(), 2);

  later.reset();
  later.record({ name: "reset all" });
  assert.equal(later.getHtml(), newHtml);
  assert.equal(later.colors[0].from, "#b42318");
  assert.equal(later.countChanges(), 0);
  later.undo();
  assert.equal(later.getHtml(), email.getHtml());
});

// People's browsers hold saves like this one. When this test fails, theirs would
// open wrong too, so change the code and not the save.
test("a save from the first version still opens", () => {
  const saved = {
    html: `<body>
<div style="display: none">Your order</div>
<h1>Thanks</h1>
<p>It ships today.</p>
<table>
<tr><td>Mug</td><td>$8</td></tr>
<tr><td>Bowl</td><td>$9</td></tr>
</table>
<div><a href="#" style="background: #2563eb">Track</a></div>
</body>`,
    edits: [
      ["6~1:text0", "Plate"],
      ["12:href", "https://example.com"],
      ["2:text0", "Thank you"],
    ],
    layout: [
      [4, [{ index: 0, copy: 0 }, { index: 0, copy: 1, slot: 1 }, { index: 1, copy: 0 }]],
      [0, [0, 2, 1, 3, 4].map((index) => ({ index, copy: 0 }))],
    ],
    colors: [{ label: "Brand color", from: "#2563eb", to: "#b42318" }],
    copyCount: 1,
  };
  const email = createEditedEmail({ brand: "#2563eb", background: "#ffffff" });
  email.load(html, saved);
  assert.equal(
    email.getHtml(),
    `<body>
<div style="display: none">Your order</div>
<p>It ships today.</p>
<h1>Thank you</h1>
<table>
<tr><td>Mug</td><td>$8</td></tr>
<tr><td>Plate</td><td>$8</td></tr>
<tr><td>Bowl</td><td>$9</td></tr>
</table>
<div><a href="https://example.com" style="background: #b42318">Track</a></div>
</body>`,
  );
});

test("a saved edit to nothing leaves out only itself", () => {
  const { email, ref } = setUp();
  email.setEdit(email.describe(ref).fields[0], [["Good morning"]]);
  const saved = email.getSaved();
  const html = email.getHtml();
  // Fixing the color of a bold text once saved this.
  saved.edits.push(["null:color", "#1f1f1f"]);
  const next = setUp().email;
  next.load(saved.html, saved);
  assert.equal(next.getHtml(), html);
  assert.ok(!JSON.stringify(next.getSaved()).includes("null:"));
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

test("changes to the rows of a removed list are not counted, until an undo", () => {
  const report = templates.get("weekly-report.html");
  const doc = parseEmail(report);
  const refOf = (text) =>
    String(doc.nodes.find((node) => node.texts.some((range) => readText(doc, range) === text)).id);
  const email = createEditedEmail(previewTemplates["weekly-report"]);
  email.load(report);
  const change = (action, text) => {
    const ref = refOf(text);
    email.changeSection(action, email.findSection(ref), ref);
    email.record({ name: action });
    return email.countChanges();
  };
  assert.equal(change("duplicate", "/pricing"), 1);
  assert.equal(change("down", "/docs/start"), 2);
  assert.equal(change("remove", "Top pages"), 1);
  email.undo();
  assert.equal(email.countChanges(), 2);
  email.undo();
  assert.equal(email.countChanges(), 1);
  email.undo();
  assert.equal(email.countChanges(), 0);
  assert.equal(email.getHtml(), report);
});

test("what an email says after any change is what a newly opened one says", () => {
  const { email, ref, setText, setColor, change } = setUp();
  const logo = "https://logo.example/long.png";
  const ask = (other) => [
    other.getHtml(),
    other.getHtml({ withIds: true }),
    other.findLogos(),
    other.listLinks(),
    other.checkReadability(() => null),
    [...other.findOldNames()],
  ];
  const reopen = () => {
    const other = createEditedEmail(previewTemplates["back-in-stock"]);
    other.load(html, JSON.parse(JSON.stringify(email.getSaved())));
    return other;
  };
  // Each one is asked before the next change, so an answer that is kept too long shows.
  [
    () => setText("Almost out?"),
    () => setColor("#fef9c3"),
    () => email.setName("Lumen"),
    () => email.setLogo(logo),
    () => email.setPictureSize(logo, { width: 700, height: 100 }),
    () => change("duplicate"),
    () => setText("Second", `${ref}~1`),
    () => change("up", `${ref}~1`),
    () => email.fixColors(email.checkReadability(() => null).found.flatMap(({ fixes }) => fixes)),
    () => email.resetLogos(),
    () => change("remove"),
    () => email.undo(),
    () => email.reset(),
  ].forEach((step, index) => {
    const before = email.getHtml();
    step();
    assert.notEqual(email.getHtml(), before, `step ${index}`);
    assert.deepEqual(ask(email), ask(reopen()), `step ${index}`);
  });
});

test("the links to add keep their place in the list once they have an address", () => {
  const email = createEditedEmail(previewTemplates["replenishment-reminder"]);
  email.load(templates.get("replenishment-reminder.html"));
  const read = () => email.listLinks().map(({ words, isUnfinished }) => [words, isUnfinished]);
  const words = ["Reorder all, $49.00", "1 week", "2 weeks", "Subscribe and save 10%", "Stop reorder reminders"];
  assert.deepEqual(read(), words.map((text) => [text, true]));

  const [, { field }] = email.listLinks();
  email.setEdit(field, "https://a.example/week");
  assert.deepEqual(read(), words.map((text) => [text, text !== "1 week"]));
  assert.equal(email.listLinks()[1].link, "https://a.example/week");
  email.setEdit(field, field.source);
  assert.deepEqual(read(), words.map((text) => [text, true]));
});

test("every link without an address can be given one from the list", () => {
  templates.forEach((html, file) => {
    const email = createEditedEmail(previewTemplates[file.replace(".html", "")]);
    email.load(html);
    const count = (html.replace(/<!--[\s\S]*?-->/g, "").match(/<a\b[^>]*\shref="#"/g) ?? []).length;
    assert.equal(email.listLinks().length, count, file);
    email.listLinks().forEach(({ field }) => email.setEdit(field, "https://a.example"));
    assert.ok(email.listLinks().every(({ isUnfinished }) => !isUnfinished), file);
  });
});
