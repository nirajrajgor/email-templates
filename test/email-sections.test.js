import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { load } from "cheerio";

import { applyEdits, findWrittenLink, parseEmail, readText } from "../email-edits.js";
import {
  buildEmail,
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findLinkMismatches,
  findSection,
  findSections,
  isPresent,
  moveSection,
  removeSection,
} from "../email-sections.js";
import { buildPlainText, mapPlainText } from "../plain-text-sections.js";

const TEMPLATES = new URL("../templates/", import.meta.url);
const files = (await readdir(TEMPLATES)).filter((file) => file.endsWith(".html"));
const read = (file) => readFile(new URL(file, TEMPLATES), "utf8");
const emails = await Promise.all(
  files.map(async (file) => {
    const html = await read(file);
    const doc = parseEmail(html);
    return {
      file,
      html,
      doc,
      plain: await read(file.replace(/html$/, "txt")),
      containers: findSections(doc),
    };
  }),
);

const NO_EDITS = new Map();
const ORIGINAL = new Map();
const VOID_TAGS = /^(?:area|base|br|col|hr|img|input|link|meta|source|wbr)$/i;

const sectionsOf = (containers, layout = ORIGINAL) =>
  containers.flatMap(({ items }) =>
    items
      .filter(({ kind }) => kind === "section")
      .map(({ first }) => findSection(containers, layout, first)),
  );
const textsOf = (doc, { container, index }) => {
  const { first, last } = container.items[index];
  return doc.nodes
    .slice(first, last + 1)
    .flatMap((node) => node.texts.map((range) => readText(doc, range)));
};

// What Outlook reads, and what every other client reads.
const forOutlook = (html) =>
  html
    .replace(/<!--\[if !mso\]>(?:<!-->| -->)[\s\S]*?<!--<!\[endif\]-->/g, "")
    .replace(/<!--\[if [^\]]*\]>([\s\S]*?)<!\[endif\]-->/g, "$1");
const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, "");

const findUnbalanced = (html) => {
  const open = [];
  const tags = withoutComments(html)
    .replace(/<(style|script|title|xml)\b[\s\S]*?<\/\1>/gi, "")
    .matchAll(/<(\/?)([a-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/gi);
  for (const [tag, slash, name] of tags) {
    if (VOID_TAGS.test(name) || tag.endsWith("/>")) continue;
    if (!slash) open.push(name);
    else if (open.pop() !== name) return tag;
  }
  return open[0] ?? null;
};

// Every row must sit in a table, and every cell in a row, for every client.
const assertValid = (html, message) => {
  for (const view of [withoutComments(html), forOutlook(html)]) {
    assert.equal(findUnbalanced(view), null, message);
    assert.doesNotMatch(view, /<\/tr>\s*<td\b|<\/table>\s*<tr\b(?![\s\S]*<\/table>)/, message);
  }
};

const actionsOf = (section) => ({
  remove: removeSection(ORIGINAL, section),
  duplicate: duplicateSection(ORIGINAL, section, 1),
  up: moveSection(ORIGINAL, section, -1),
  down: moveSection(ORIGINAL, section, 1),
});

test("every template has sections that follow each other without gaps", () => {
  for (const { file, html, containers } of emails) {
    assert.ok(sectionsOf(containers).length >= 3, file);
    for (const { items, start, end } of containers) {
      assert.equal(items[0].start, start, file);
      assert.equal(items.at(-1).end, end, file);
      items.slice(1).forEach((item, index) => {
        assert.equal(item.start, items[index].end, file);
      });
    }
    assert.equal(buildEmail(html, NO_EDITS, ORIGINAL), html, file);
  }
});

test("every action on every section leaves a valid email", () => {
  let count = 0;
  for (const { file, html, doc, containers } of emails) {
    assertValid(html, file);
    for (const section of sectionsOf(containers)) {
      const text = textsOf(doc, section).join(" ");
      for (const [action, layout] of Object.entries(actionsOf(section))) {
        if (!layout) continue;
        count += 1;
        const message = `${action} "${text.slice(0, 40)}" in ${file}`;
        const next = buildEmail(html, NO_EDITS, layout);
        assertValid(next, message);
        assert.doesNotMatch(next, /data-edit/, message);
        const difference = { remove: -1, duplicate: 1 }[action] ?? 0;
        const size = section.container.items[section.index];
        const separators = section.container.items.some(
          ({ kind }) => kind === "separator",
        );
        if (!separators) {
          assert.equal(
            next.length - html.length,
            difference * (size.end - size.start),
            message,
          );
        }
        assert.equal(countChanges(containers, layout, NO_EDITS), 1, message);
      }
    }
  }
  assert.ok(count > 1000, `${count} actions`);
});

test("moving a section back restores the exact file", () => {
  for (const { file, html, containers } of emails) {
    for (const section of sectionsOf(containers)) {
      const down = moveSection(ORIGINAL, section, 1);
      if (!down) continue;
      const moved = findSection(containers, down, section.ref);
      const back = moveSection(down, moved, -1);
      assert.equal(back.size, 0, file);
      assert.equal(buildEmail(html, NO_EDITS, back), html, file);
    }
  }
});

const SMALL = `<body><table><tr><td><h1>One</h1></td></tr><tr><td><p style="color: #111111">Two</p></td></tr><tr><td><a href="#" bgcolor="#eeeeee">Three</a></td></tr></table></body>`;
const small = findSections(parseEmail(SMALL));
const idOf = (text) =>
  parseEmail(SMALL).nodes.find(({ start, end }) => SMALL.slice(end).startsWith(`${text}<`) && start).id;
const at = (layout, ref) => findSection(small, layout, ref);
const wordsOf = (html) => load(html)("td").toArray().map((cell) => load(html)(cell).text());

test("edits stay on their section when it moves or others are removed", () => {
  const [one, two, three] = ["One", "Two", "Three"].map(idOf);
  const edits = new Map([
    [`${two}:text0`, "Edited"],
    [`${three}:href`, "https://acme.com"],
  ]);
  let layout = moveSection(ORIGINAL, at(ORIGINAL, two), -1);
  assert.deepEqual(wordsOf(buildEmail(SMALL, edits, layout)), ["Edited", "One", "Three"]);
  layout = removeSection(layout, at(layout, one));
  const html = buildEmail(SMALL, edits, layout);
  assert.deepEqual(wordsOf(html), ["Edited", "Three"]);
  assert.match(html, /href="https:\/\/acme\.com"[^>]*>Three/);
});

test("a duplicate starts with the edits so far and then changes on its own", () => {
  const two = idOf("Two");
  const edits = new Map([[`${two}:text0`, "Edited"]]);
  const section = at(ORIGINAL, two);
  const layout = duplicateSection(ORIGINAL, section, 1);
  copyEdits(edits, ORIGINAL, section, 1);
  edits.set(`${two}~1:color`, "#ff0000");
  edits.set(`${two}:text0`, "First");
  assert.deepEqual(wordsOf(buildEmail(SMALL, edits, layout)), ["One", "First", "Edited", "Three"]);

  const html = buildEmail(SMALL, edits, layout, { withIds: true });
  const $ = load(html);
  assert.equal($(`[data-edit-id="${two}"]`).css("color"), "#111111");
  assert.equal($(`[data-edit-id="${two}~1"]`).css("color"), "#ff0000");
  const ids = $("[data-edit-id]").toArray().map((item) => $(item).attr("data-edit-id"));
  assert.equal(new Set(ids).size, ids.length);

  const element = describeRef(parseEmail(SMALL), small, `${two}~1`, edits);
  assert.equal(element.id, `${two}~1`);
  assert.deepEqual(
    element.fields.map(({ key, value }) => [key, value]),
    [[`${two}~1:text0`, "Edited"], [`${two}~1:color`, "#ff0000"]],
  );

  // The first one can go while the duplicate stays.
  const removed = removeSection(layout, at(layout, two));
  assert.deepEqual(wordsOf(buildEmail(SMALL, edits, removed)), ["One", "Edited", "Three"]);
  assert.equal(isPresent(small, removed, String(two)), false);
  assert.equal(isPresent(small, removed, `${two}~1`), true);
  // One removed, one duplicated, and two edits that are still in the email.
  assert.equal(countChanges(small, removed, edits), 4);
});

test("a card's last section cannot be removed", () => {
  let layout = ORIGINAL;
  for (const text of ["One", "Two"]) {
    layout = removeSection(layout, at(layout, idOf(text)));
  }
  assert.equal(removeSection(layout, at(layout, idOf("Three"))), null);
  assert.equal(moveSection(ORIGINAL, at(ORIGINAL, idOf("One")), -1), null);
  assert.equal(moveSection(ORIGINAL, at(ORIGINAL, idOf("Three")), 1), null);
});

test("lines between sections stay between sections", () => {
  const html = `<body><h1>A</h1><hr><p>B</p><hr><p>C</p></body>`;
  const containers = findSections(parseEmail(html));
  const [a, b, c] = sectionsOf(containers);
  const tags = (layout) =>
    buildEmail(html, NO_EDITS, layout).replace(/<\/?(?:body|h1|p)>/g, "").replace(/<hr>/g, "-");
  assert.equal(tags(moveSection(ORIGINAL, c, -1)), "A-C-B");
  assert.equal(tags(removeSection(ORIGINAL, a)), "B-C");
  assert.equal(tags(removeSection(ORIGINAL, b)), "A-C");
  assert.equal(tags(removeSection(ORIGINAL, c)), "A-B");
  assert.equal(tags(duplicateSection(ORIGINAL, b, 1)), "A-B-B-C");
});

test("a duplicated line keeps its color and can be edited on its own", async () => {
  const html = await read("reengagement.html");
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const { items } = containers[0];
  const line = items.findIndex(({ kind }) => kind === "separator");
  const { id } = describeRef(doc, containers, String(items[line].last), NO_EDITS);
  const edits = new Map([[`${id}:background`, "#ff0000"]]);

  const section = findSection(containers, ORIGINAL, items[line + 1].first);
  const first = duplicateSection(ORIGINAL, section, 1);
  copyEdits(edits, ORIGINAL, section, 1);
  edits.set(`${id}~1:background`, "#00ff00");
  // A duplicate of the duplicate takes the color of the line next to it.
  const copy = findSection(containers, first, `${section.ref}~1`);
  const second = duplicateSection(first, copy, 2);
  copyEdits(edits, first, copy, 2);

  const $ = load(buildEmail(html, edits, second, { withIds: true }));
  const colorOf = (ref) => $(`[data-edit-id="${ref}"]`).attr("style").match(/background-color:\s*(#\w+)/)[1];
  assert.deepEqual([id, `${id}~1`, `${id}~2`].map(colorOf), ["#ff0000", "#00ff00", "#00ff00"]);
  assert.equal(isPresent(containers, second, `${id}~2`), true);
  assert.equal(isPresent(containers, first, `${id}~2`), false);
  assert.equal(countChanges(containers, second, edits), 5);
});

test("removing a duplicate gives back the exact file", () => {
  for (const { file, html, containers } of emails) {
    for (const section of sectionsOf(containers)) {
      const layout = duplicateSection(ORIGINAL, section, 1);
      const copy = findSection(containers, layout, `${section.ref}~1`);
      const back = removeSection(layout, copy);
      assert.equal(buildEmail(html, NO_EDITS, back), html, `${section.ref} in ${file}`);
    }
  }
});

test("removing a duplicate undoes it, wherever it was moved", () => {
  const small = `<body><h1>A</h1><hr class="1"><p>B</p><p>C</p><hr class="2"><p>D</p></body>`;
  for (const { file, containers } of [
    { file: "small", containers: findSections(parseEmail(small)) },
    ...emails,
  ]) {
    for (const section of sectionsOf(containers)) {
      const copy = `${section.ref}~1`;
      for (const step of [-1, 1]) {
        let layout = duplicateSection(ORIGINAL, section, 1);
        while (layout) {
          const place = findSection(containers, layout, copy);
          assert.equal(removeSection(layout, place).size, 0, `${copy} in ${file}`);
          layout = moveSection(layout, place, step);
        }
      }
    }
  }
});

test("Outlook's wrappers stay around whatever is moved between them", () => {
  const wrap = (html) => `<!--[if mso]><table><tr><td><![endif]-->${html}<!--[if mso]></td></tr></table><![endif]-->`;
  const html = (a, b) => `<body>${wrap(a)}${wrap(b)}</body>`;
  const [a, b] = ["<p>A</p>", "<p>B</p>"];
  const source = html(a, b);
  const [first] = sectionsOf(findSections(parseEmail(source)));
  assert.equal(buildEmail(source, NO_EDITS, moveSection(ORIGINAL, first, 1)), html(b, a));
  assert.equal(buildEmail(source, NO_EDITS, removeSection(ORIGINAL, first)), html("", b));
});

test("an Outlook button keeps its own copy in a duplicate", async () => {
  const html = await read("password-reset.html");
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const button = doc.nodes.find((node) => node.outlook);
  const layout = duplicateSection(ORIGINAL, findSection(containers, ORIGINAL, button.id), 1);
  const edited = buildEmail(html, new Map([[`${button.id}~1:text0`, "Second"]]), layout);
  const copies = edited.match(/<v:roundrect[\s\S]*?<\/v:roundrect>/g);
  assert.equal(copies.length, 2);
  assert.doesNotMatch(copies[0], /Second/);
  assert.match(copies[1], /Second/);
});

test("without section changes the plain text is the file with its edits", () => {
  for (const { file, html, plain } of emails) {
    assert.equal(buildPlainText(plain, html, NO_EDITS, ORIGINAL).text, plain, file);
  }
});

const squash = (text) => text.replace(/\s+/g, " ").trim();

test("each paragraph of the plain text belongs to one section", () => {
  for (const { file, doc, plain, containers } of emails) {
    const { from, parts } = mapPlainText(plain, doc, containers);
    const texts = [...parts.values()]
      .filter(({ start }) => start !== null)
      .map(({ start, end }) => plain.slice(start, end));
    assert.equal(squash(texts.join(" ")), squash(plain.slice(from)), file);
  }
});

test("section changes reach the plain text of every template", () => {
  for (const { file, html, doc, plain, containers } of emails) {
    const { from, parts } = mapPlainText(plain, doc, containers);
    for (const section of sectionsOf(containers)) {
      const { first } = section.container.items[section.index];
      const part = parts.get(first);
      const { remove, duplicate, up } = actionsOf(section);
      const key = `section:${first}`;
      for (const [layout, missedKey] of [[remove, key], [duplicate, `${key}~1`]]) {
        if (!layout) continue;
        const { missed } = buildPlainText(plain, html, NO_EDITS, layout);
        assert.equal(missed.has(missedKey), part.isShared, `${missedKey} in ${file}`);
      }
      if (part.isShared || part.start === null) continue;
      // Without this section, another one shows its link instead.
      if ([...parts.values()].some(({ linkFrom }) => linkFrom === first)) continue;

      const own = plain.slice(part.start, part.end);
      const without = squash(plain.slice(from, part.start) + plain.slice(part.end));
      const preview = squash(plain.slice(0, from));
      const textOf = (layout) =>
        squash(buildPlainText(plain, html, NO_EDITS, layout).text);
      if (remove) assert.equal(textOf(remove), squash(`${preview} ${without}`), file);
      assert.equal(
        textOf(duplicate),
        squash(`${plain.slice(0, part.end)} ${own} ${plain.slice(part.end)}`),
        file,
      );
      if (up) {
        const sort = (text) => squash(text).split(" ").sort();
        assert.deepEqual(sort(textOf(up)), sort(plain), file);
      }
    }
  }
});

test("the plain text follows moves, duplicates and their edits", () => {
  const plain = "One\n\nTwo\n\nThree:\n[add URL]\n";
  const two = idOf("Two");
  const section = at(ORIGINAL, two);
  const edits = new Map([[`${two}~1:text0`, "Again"]]);
  let layout = duplicateSection(ORIGINAL, section, 1);
  layout = moveSection(layout, at(layout, idOf("Three")), -1);
  assert.deepEqual(buildPlainText(plain, SMALL, edits, layout), {
    text: "One\n\nTwo\n\nThree:\n[add URL]\n\nAgain\n",
    missed: new Set(),
    missedCount: 0,
  });
});

test("a removed section stays in the plain text when its lines are shared", () => {
  const html = `<body><h1>Your visit</h1><p>Main street office</p><p>Bye now</p></body>`;
  const plain = "Your visit\nMain street office\n\nBye now\n";
  const containers = findSections(parseEmail(html));
  const [, place] = sectionsOf(containers);
  const { text, missed } = buildPlainText(plain, html, NO_EDITS, removeSection(ORIGINAL, place));
  assert.equal(text, plain);
  assert.deepEqual([...missed], [`section:${place.ref}`]);
});

const findEmail = (id) => emails.find(({ file }) => file === `${id}.html`);
const findByHtml = ({ doc, containers }, text, layout) =>
  sectionsOf(containers, layout).find(({ container, index }) => {
    const { start, end } = container.items[index];
    return doc.html.slice(start, end).includes(text);
  });

test("the plain text keeps a link that another section still shows", () => {
  const LINK_RE = /\{\{[^}\n]+\}\}|\$\{[^}\n]+\}/g;
  for (const { file, html, doc, plain, containers } of emails) {
    const sections = sectionsOf(containers);
    const valuesOf = ({ ref }) => {
      const { first, last } = findSection(containers, ORIGINAL, ref).container.items.find(
        (item) => item.first === Number(ref),
      );
      return doc.nodes
        .slice(first, last + 1)
        .flatMap((node) => node.texts.map((range) => readText(doc, range)))
        .join(" ")
        .match(LINK_RE) ?? [];
    };
    for (const section of sections) {
      const layout = removeSection(ORIGINAL, section);
      if (!layout) continue;
      const { text, missed } = buildPlainText(plain, html, NO_EDITS, layout);
      const lost = sections
        .filter((other) => other !== section)
        .flatMap(valuesOf)
        .filter((value) => plain.includes(value) && !text.includes(value));
      if (lost.length) assert.ok(missed.size, `${lost} in ${file}`);
    }
  }
});

test("the plain text has a link only while the email shows it", () => {
  const BUTTON_URL = "https://new.example/button";
  const LINK_URL = "https://new.example/link";
  const countOf = (text, link) => text.split(link).length - 1;
  let count = 0;
  for (const { file, html, doc, plain, containers } of emails) {
    const { parts } = mapPlainText(plain, doc, containers);
    for (const { first, last, linkFrom } of parts.values()) {
      if (linkFrom === undefined) continue;
      count += 1;
      const button = parts.get(linkFrom);
      const plainLink = plain.slice(button.start, button.end).split("\n").at(-1);
      const anchor = doc.nodes
        .slice(button.first, button.last + 1)
        .find(({ tag }) => tag === "a");
      const node = doc.nodes
        .slice(first, last + 1)
        .findLast(({ texts }) => texts.length);
      const link = readText(doc, node.texts[0]);
      const at = (layout, id) => findSection(containers, layout, id);
      const remove = (id) => (layout) => removeSection(layout, at(layout, id));
      const removed = {
        button: remove(linkFrom),
        link: remove(first),
        both: (layout) => remove(first)(remove(linkFrom)(layout)),
      };
      const before = [
        ORIGINAL,
        moveSection(ORIGINAL, at(ORIGINAL, first), -1),
        moveSection(ORIGINAL, at(ORIGINAL, linkFrom), 1),
      ];
      for (const layout of before) {
        for (const [name, apply] of Object.entries(removed)) {
          for (const isEdited of [false, true]) {
            const edits = new Map(
              isEdited
                ? [
                    ...(anchor ? [[`${anchor.id}:href`, BUTTON_URL]] : []),
                    [`${node.id}:text0`, LINK_URL],
                  ]
                : [],
            );
            const { text, missed } = buildPlainText(plain, html, edits, apply(layout));
            const label = `${name} removed, ${isEdited ? "" : "not "}edited, in ${file}`;
            const buttonLink = isEdited && anchor ? BUTTON_URL : plainLink;
            const shownLink = isEdited ? LINK_URL : link;
            // Another button can have the same link.
            const own = (value) =>
              countOf(text, value) -
              countOf(plain.slice(0, button.start) + plain.slice(button.end), value);
            if (name === "link") {
              assert.equal(own(buttonLink), 1, label);
              if (isEdited) assert.equal(own(LINK_URL), 0, label);
            } else {
              assert.equal(own(shownLink), name === "button" ? 1 : 0, label);
              if (buttonLink !== shownLink) assert.equal(own(buttonLink), 0, label);
              assert.equal(missed.size, 0, label);
            }
          }
        }
      }
    }
  }
  assert.equal(count, 14);
});

test("a link that is copied out of a button is not edited with it in the plain text", () => {
  const { html, plain, doc, containers } = findEmail("better-auth-magic-link");
  const section = findByHtml({ doc, containers }, "Or copy and paste");
  const node = doc.nodes.findLast(
    ({ texts }) => texts.length === 1 && readText(doc, texts[0]) === "${url}",
  );
  const key = `${node.id}:text0`;
  const edits = new Map([[key, "https://new.example/"]]);
  const { text, missed } = buildPlainText(plain, html, edits, ORIGINAL);
  assert.equal(text, plain);
  assert.deepEqual([...missed], [key]);
  const layout = duplicateSection(ORIGINAL, section, 1);
  const button = findByHtml({ doc, containers }, "Sign in\n");
  const copied = buildPlainText(
    plain,
    html,
    new Map([[`${node.id}~1:text0`, "https://new.example/"]]),
    removeSection(layout, findSection(containers, layout, button.ref)),
  );
  assert.ok(copied.text.includes("browser:\n${url}"));
  assert.ok(copied.text.includes("browser:\nhttps://new.example/"));
  assert.equal(copied.missed.size, 0);
});

test("a move that the plain text misses is reported for both sections", () => {
  const email = findEmail("better-auth-magic-link");
  const button = findByHtml(email, "Sign in\n");
  const fallback = findByHtml(email, "Or copy and paste");
  for (const layout of [
    moveSection(ORIGINAL, fallback, -1),
    moveSection(ORIGINAL, button, 1),
  ]) {
    const { missed, missedCount } = buildPlainText(email.plain, email.html, NO_EDITS, layout);
    assert.deepEqual(
      [...missed].sort(),
      [`section:${button.ref}`, `section:${fallback.ref}`].sort(),
    );
    assert.equal(missedCount, 1);
  }
});

test("an edit in a duplicate that the plain text misses is counted", () => {
  const two = idOf("Two");
  const edits = new Map([[`${two}~1:text0`, "New"]]);
  const layout = duplicateSection(ORIGINAL, at(ORIGINAL, two), 1);
  const plain = "One\n\nTwo words and more\n\nThree\n";
  const { missed, missedCount } = buildPlainText(plain, SMALL, edits, layout);
  assert.equal(missed.size, 1);
  assert.equal(missedCount, 1);
});

test("a button and the text with its link are compared once one is edited", () => {
  const email = findEmail("supabase-confirm-signup");
  const { doc, containers } = email;
  const written = findWrittenLink(doc);
  const [link, text] = [written.link, written.text].map(({ id, property }) => `${id}:${property}`);
  const find = (edits, layout = ORIGINAL) =>
    Object.fromEntries(findLinkMismatches(written, containers, layout, new Map(edits)));
  const old = "{{ .ConfirmationURL }}";
  const url = "https://new.example/a";

  assert.deepEqual(find([]), {});
  assert.deepEqual(find([[link, url]]), { [link]: old, [text]: url });
  assert.deepEqual(find([[text, url]]), { [link]: url, [text]: old });
  assert.deepEqual(find([[link, url], [text, `Go to ${url}`]]), {});
  assert.deepEqual(find([[link, url], [text, `${url}/b`]]), { [link]: `${url}/b`, [text]: url });
  assert.deepEqual(find([[link, url], [text, "Ask us for help"]]), {});
  assert.deepEqual(find([[link, ""]]), { [link]: old, [text]: "" });

  // The text still matches the original button.
  const button = findSection(containers, ORIGINAL, written.link.id);
  const duplicated = duplicateSection(ORIGINAL, button, 1);
  assert.deepEqual(find([[link.replace(":", "~1:"), url]], duplicated), {});
  for (const { id } of [written.link, written.text]) {
    const layout = removeSection(ORIGINAL, findSection(containers, ORIGINAL, id));
    assert.deepEqual(find([[link, url], [text, "https://other.example"]], layout), {});
  }
});

test("a title or image line leaves the plain text with its own section", () => {
  for (const [id, section, gone, left] of [
    ["gift-decor", 'alt="Mighty Happy Mug"', "Featured: Mighty Happy Mug", "Mighty gifts for"],
    ["gift-decor", "Mighty gifts for your loved one", "Mighty gifts for", "Featured: Mighty"],
    ["product-review", "Running Shoes", "Your purchase", "how was your purchase?"],
  ]) {
    const email = findEmail(id);
    const layout = removeSection(ORIGINAL, findByHtml(email, section));
    const { text, missed } = buildPlainText(email.plain, email.html, NO_EDITS, layout);
    assert.ok(!text.includes(gone), gone);
    assert.ok(text.includes(left), left);
    assert.equal(missed.size, 0);
  }
});

test("the edits of a removed section are not reported as missing", () => {
  const two = idOf("Two");
  const edits = new Map([[`${two}:text0`, "New"]]);
  const plain = "One\n\nOther words\n\nThree\n";
  assert.equal(buildPlainText(plain, SMALL, edits, ORIGINAL).missed.size, 1);
  const layout = removeSection(ORIGINAL, at(ORIGINAL, two));
  assert.equal(buildPlainText(plain, SMALL, edits, layout).missed.has(`${two}:text0`), false);
});

test("an email in its original order is built as before", () => {
  const { html } = emails[0];
  const edits = new Map([["14:text0", "New"]]);
  assert.equal(buildEmail(html, edits, ORIGINAL), applyEdits(html, edits));
});
