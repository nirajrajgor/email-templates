import assert from "node:assert/strict";
import test from "node:test";

import { load } from "cheerio";

import { getBars } from "../src/email/email-bars.js";
import { applyEdits, findWrittenLink, parseEmail, readText } from "../src/email/email-edits.js";
import {
  buildEmail,
  copyEdits,
  countChanges,
  describeRef,
  duplicateSection,
  findLinkMismatches,
  findSection,
  findSections,
  findUnfinishedLinks,
  isListBlock,
  isPresent,
  isRow,
  moveSection,
  parseKey,
  removeSection,
} from "../src/email/email-sections.js";
import { templates } from "./templates.js";

const emails = [...templates].map(([file, html]) => {
  const doc = parseEmail(html);
  return { file, html, doc, containers: findSections(doc) };
});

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
        // Removing a row that has a part of a split bar takes that part along.
        const isPart = getBars(doc)
          .filter(({ scale }) => scale === "total")
          .flatMap(({ bars }) => bars.map(({ number }) => parseInt(number.key, 10)))
          .some((id) => size.first <= id && id <= size.last);
        if (!separators && !(isPart && action === "remove")) {
          assert.equal(
            next.length - html.length,
            difference * (size.end - size.start),
            message,
          );
        }
        assert.equal(countChanges(doc, containers, layout, NO_EDITS), 1, message);
      }
    }
  }
  assert.ok(count > 1000, `${count} actions`);
});

test("moving a section back restores the exact file", () => {
  for (const { file, containers } of emails) {
    for (const section of sectionsOf(containers)) {
      const down = moveSection(ORIGINAL, section, 1);
      if (!down) continue;
      const moved = findSection(containers, down, section.ref);
      const back = moveSection(down, moved, -1);
      assert.equal(back.size, 0, file);
    }
  }
});

test("removing either of two duplicates restores the exact file", () => {
  for (const { file, html, doc, containers } of emails) {
    for (const section of sectionsOf(containers)) {
      const copied = duplicateSection(ORIGINAL, section, 1);
      if (!copied) continue;
      for (const ref of [section.ref, `${section.ref}~1`]) {
        const layout = removeSection(copied, findSection(containers, copied, ref));
        assert.equal(buildEmail(html, NO_EDITS, layout), html, `${ref} in ${file}`);
        assert.equal(countChanges(doc, containers, layout, NO_EDITS), 0, `${ref} in ${file}`);
      }
    }
  }
});

test("a duplicate counts like its original once that is removed", () => {
  const doc = parseEmail(`<body><h1>A</h1><p>B</p><p>C</p></body>`);
  const containers = findSections(doc);
  const [a, b, c] = sectionsOf(containers).map(({ ref }) => ref);
  const countAfter = (...steps) => {
    const layout = steps.reduce((before, [action, ref, option]) => {
      const next = action(before, findSection(containers, before, ref), option);
      assert.ok(next);
      return next;
    }, ORIGINAL);
    return countChanges(doc, containers, layout, NO_EDITS);
  };
  const copied = [duplicateSection, a, 1];
  assert.equal(countAfter(copied), 1);
  assert.equal(countAfter(copied, [removeSection, a]), 0);
  assert.equal(countAfter(copied, [removeSection, a], [moveSection, `${a}~1`, 1]), 1);
  assert.equal(countAfter(copied, [removeSection, a], [removeSection, `${a}~1`]), 1);
  assert.equal(countAfter(copied, [removeSection, a], [removeSection, b]), 1);
  assert.equal(countAfter(copied, [duplicateSection, a, 2], [removeSection, a]), 1);
  // A duplicate that was moved is one more section, whichever of the two moved.
  assert.equal(countAfter(copied, [moveSection, `${a}~1`, 1]), 1);
  assert.equal(countAfter([duplicateSection, c, 1], [moveSection, c, -1]), 1);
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
  const edits = new Map([[`${two}:rich`, [["Edited"]]]]);
  const section = at(ORIGINAL, two);
  const layout = duplicateSection(ORIGINAL, section, 1);
  copyEdits(edits, ORIGINAL, section, 1);
  edits.set(`${two}~1:color`, "#ff0000");
  edits.set(`${two}:rich`, [["First"]]);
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
    [[`${two}~1:rich`, [["Edited"]]], [`${two}~1:color`, "#ff0000"]],
  );

  // The first one can go while the duplicate stays.
  const removed = removeSection(layout, at(layout, two));
  assert.deepEqual(wordsOf(buildEmail(SMALL, edits, removed)), ["One", "Edited", "Three"]);
  assert.equal(isPresent(small, removed, String(two)), false);
  assert.equal(isPresent(small, removed, `${two}~1`), true);
  // The duplicate took the place of the first one, so only its two edits count.
  assert.equal(countChanges(parseEmail(SMALL), small, removed, edits), 2);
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

// The rows of each list, without its heading, its total and the lines between.
const LISTS = {
  "abandoned-cart.html": [2, 3],
  "account-billing-update.html": [5, 3],
  "comment-mention.html": [3],
  "ecommerce-order.html": [2, 3],
  "event-ticket.html": [2],
  "gift-card.html": [3],
  "login-alert.html": [4],
  "loyalty-points-update.html": [2, 3],
  "music-event-promotion.html": [3],
  "payment-failed.html": [3],
  "price-drop.html": [2],
  "product-confirmation.html": [2],
  "replenishment-reminder.html": [3],
  "subscription-cancelled.html": [4, 4],
  "support-ticket-confirmation.html": [3],
  "trial-ending.html": [3],
  "usage-limit.html": [3],
  "waitlist-confirmation.html": [3],
  "webinar-invitation.html": [3, 2],
  "weekly-report.html": [3, 2],
};

test("the rows of these lists are sections, whatever the brand color is", () => {
  const countRows = (containers) =>
    containers
      .filter(({ isList }) => isList)
      .map(({ items }) => items.filter(({ kind }) => kind === "section").length);
  for (const { file, html, containers } of emails) {
    assert.deepEqual(countRows(containers), LISTS[file] ?? [], file);
    const recolored = html.replace(/#[0-9a-f]{6}\b/gi, "#2563eb");
    assert.deepEqual(countRows(findSections(parseEmail(recolored))), LISTS[file] ?? [], file);
  }
});

const findText = (doc, text) =>
  doc.nodes.find((node) => node.texts.some((range) => readText(doc, range) === text)).id;

test("a list is one block that other sections move past, and its rows stay in it", () => {
  const { doc, html, containers } = emails.find(({ file }) => file === "replenishment-reminder.html");
  const find = (layout, text, copy = "") => findSection(containers, layout, `${findText(doc, text)}${copy}`);
  const orderOf = (layout, texts) => {
    const next = buildEmail(html, NO_EDITS, layout);
    return texts.toSorted((a, b) => next.indexOf(a) - next.indexOf(b));
  };
  const texts = ["Dark roast beans", "Paper filters", "Reorder all"];
  const button = find(ORIGINAL, "Reorder all, $49.00");
  assert.deepEqual(orderOf(moveSection(ORIGINAL, button, -1), texts), [
    "Reorder all",
    "Dark roast beans",
    "Paper filters",
  ]);
  assert.equal(moveSection(ORIGINAL, find(ORIGINAL, "Paper filters"), 1), null);
  assert.equal(moveSection(ORIGINAL, find(ORIGINAL, "Dark roast beans"), -1), null);

  const layout = duplicateSection(ORIGINAL, find(ORIGINAL, "Paper filters"), 1);
  const edits = new Map([[`${findText(doc, "Paper filters")}~1:text0`, "Coffee cups"]]);
  const words = buildEmail(html, edits, layout).match(/Dark roast beans|Oat milk|Paper filters|Coffee cups/g);
  assert.deepEqual(words, ["Dark roast beans", "Oat milk", "Paper filters", "Coffee cups"]);
});

test("the last row takes the list along, unless the block shows more", () => {
  for (const { file, html, doc, containers } of emails) {
    for (const { items } of containers.filter(({ isList }) => isList)) {
      const rows = items.filter(({ kind }) => kind === "section");
      const block = containers.flatMap((container) => container.items).find(({ inner }) => inner?.some((list) => list.items === items));
      let layout = ORIGINAL;
      for (const { first } of rows.slice(0, -1)) {
        layout = removeSection(layout, findSection(containers, layout, first));
      }
      const { first } = rows.at(-1);
      const removed = removeSection(layout, findSection(containers, layout, first));
      assert.equal(Boolean(removed), block.hasOnlyRows, file);
      if (!removed) continue;
      assertValid(buildEmail(html, NO_EDITS, removed), file);
      assert.equal(countChanges(doc, containers, removed, NO_EDITS), 1, file);
      assert.equal(isPresent(containers, removed, String(first)), false, file);
      assert.equal(isPresent(containers, removed, String(block.first)), false, file);
      assert.equal(findSection(containers, removed, first), null, file);
    }
  }
});

test("a grand total is never a row", () => {
  for (const { file, doc, containers } of emails) {
    for (const container of containers.filter(({ isList }) => isList)) {
      container.items.forEach(({ kind }, index) => {
        if (kind !== "section") return;
        assert.doesNotMatch(textsOf(doc, { container, index })[0], /^total\b/i, file);
      });
    }
  }
  const { doc, html, containers } = emails.find(({ file }) => file === "product-confirmation.html");
  const total = findSection(containers, ORIGINAL, findText(doc, "Total"));
  assert.equal(isListBlock(total), true);
  assert.equal(duplicateSection(ORIGINAL, total, 1), null);
  const vat = findSection(containers, ORIGINAL, findText(doc, "VAT (20.0%)"));
  assert.equal(isRow(vat), true);
  assert.equal(moveSection(ORIGINAL, vat, 1), null);
  assertValid(buildEmail(html, NO_EDITS, duplicateSection(ORIGINAL, vat, 1)));
});

test("the only row left still gets the gap of its list when it is duplicated", () => {
  const withGaps = [];
  for (const { file, html, containers } of emails) {
    for (const { items } of containers.filter(({ isList }) => isList)) {
      const rows = items.filter(({ kind }) => kind === "section");
      const gap = items[items.indexOf(rows[0]) + 1];
      const hasGaps = gap.kind === "separator";
      if (hasGaps) withGaps.push(file);
      for (const row of rows) {
        let layout = ORIGINAL;
        for (const { first } of rows.filter((other) => other !== row)) {
          layout = removeSection(layout, findSection(containers, layout, first));
        }
        const before = buildEmail(html, NO_EDITS, layout);
        const copied = duplicateSection(layout, findSection(containers, layout, row.first), 1);
        const next = buildEmail(html, NO_EDITS, copied);
        assertValid(next, file);
        const rowHtml = html.slice(row.start, row.end).trim();
        const between = hasGaps ? html.slice(gap.start, gap.end).trim() : "";
        assert.equal(
          next.replace(/\s+/g, "").includes(`${rowHtml}${between}${rowHtml}`.replace(/\s+/g, "")),
          true,
          file,
        );
        const copy = findSection(containers, copied, `${row.first}~1`);
        assert.equal(buildEmail(html, NO_EDITS, removeSection(copied, copy)), before, file);
      }
    }
  }
  assert.deepEqual(withGaps, [
    "abandoned-cart.html",
    "ecommerce-order.html",
    "music-event-promotion.html",
  ]);
});

test("a heading or a total selects the whole block, which cannot be duplicated", () => {
  const { doc, html, containers } = emails.find(({ file }) => file === "abandoned-cart.html");
  const total = findSection(containers, ORIGINAL, findText(doc, "Total"));
  const tax = findSection(containers, ORIGINAL, findText(doc, "Tax"));
  assert.equal(isListBlock(total), true);
  assert.equal(isRow(total), false);
  assert.equal(isRow(tax), true);
  assert.equal(duplicateSection(ORIGINAL, total, 1), null);
  assert.doesNotMatch(buildEmail(html, NO_EDITS, removeSection(ORIGINAL, total)), /Subtotal|Tax/);
  // The gap above the total is not copied along with the row above it.
  const { start, end } = tax.container.items[tax.index];
  const copied = buildEmail(html, NO_EDITS, duplicateSection(ORIGINAL, tax, 1));
  assert.equal(copied.length - html.length, end - start);
});

test("a section with two lists has rows in both", () => {
  const row = (name) => `<tr><td>${name}</td><td>$1</td></tr>`;
  const table = (...names) => `<table>${names.map(row).join("")}</table>`;
  const html = `<body><h1>Order</h1><div>${table("Watch", "Mug")}<p>Prices</p>${table("Tax", "Shipping")}</div></body>`;
  const doc = parseEmail(html);
  const containers = findSections(doc);
  const find = (layout, text) => findSection(containers, layout, findText(doc, text));
  let layout = duplicateSection(ORIGINAL, find(ORIGINAL, "Mug"), 1);
  layout = moveSection(layout, find(layout, "Tax"), 1);
  const words = (order) =>
    buildEmail(html, NO_EDITS, order).replace(/\$1/g, "").replace(/<[^>]+>/g, " ").trim().split(/\s+/).join(" ");
  assert.equal(words(layout), "Order Watch Mug Mug Prices Shipping Tax");
  assert.equal(countChanges(doc, containers, layout, NO_EDITS), 2);
  layout = removeSection(layout, find(layout, "Watch"));
  assert.equal(words(layout), "Order Mug Mug Prices Shipping Tax");
  assert.equal(isListBlock(find(ORIGINAL, "Prices")), true);
  assert.equal(words(removeSection(layout, find(layout, "Prices"))), "Order");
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

test("a duplicated line keeps its color and can be edited on its own", () => {
  const { html, doc, containers } = emails.find(({ file }) => file === "reengagement.html");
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
  assert.equal(countChanges(doc, containers, second, edits), 5);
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

test("an Outlook button keeps its own copy in a duplicate", () => {
  const { html, doc, containers } = emails.find(({ file }) => file === "password-reset.html");
  const button = doc.nodes.find((node) => node.outlook);
  const layout = duplicateSection(ORIGINAL, findSection(containers, ORIGINAL, button.id), 1);
  const edited = buildEmail(html, new Map([[`${button.id}~1:text0`, "Second"]]), layout);
  const copies = edited.match(/<v:roundrect[\s\S]*?<\/v:roundrect>/g);
  assert.equal(copies.length, 2);
  assert.doesNotMatch(copies[0], /Second/);
  assert.match(copies[1], /Second/);
});

test("a button and the text with its link are compared once one is edited", () => {
  const { doc, containers } = emails.find(({ file }) => file === "supabase-confirm-signup.html");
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
  const site = "{{ .SiteURL }}";
  assert.deepEqual(find([[text, site]]), { [link]: site, [text]: old });
  for (const written of [`${url}.`, `${url}, or call us`, `(${url})`, `"${url}"!`, `Open ${url}?`]) {
    assert.deepEqual(find([[link, url], [text, written]]), {}, written);
    assert.deepEqual(find([[text, written]]), { [link]: url, [text]: old }, written);
  }
  assert.deepEqual(find([[text, `Open ${old}.`]]), {});
  assert.deepEqual(find([[link, `${url}_(b)`], [text, `${url}_(b)`]]), {});
  assert.deepEqual(find([[link, url], [text, `${url}.html.`]]), {
    [link]: `${url}.html`,
    [text]: url,
  });
  const target = "{{ .RedirectTo }}";
  assert.deepEqual(find([[text, target]]), { [link]: target, [text]: old });
  for (const name of ["Email", "NewEmail", "Token", "TokenHash", "Data.name"]) {
    assert.deepEqual(find([[text, `{{ .${name} }}`]]), {}, name);
  }
  const long = `${site}/auth?token={{ .TokenHash }}&type=email`;
  assert.deepEqual(find([[text, `Open ${long} now`]]), { [link]: long, [text]: old });
  assert.deepEqual(find([[link, long], [text, `Open ${long} now`]]), {});
  assert.deepEqual(find([[text, "Sent to {{ .Email }}"]]), {});
  assert.deepEqual(find([[text, "{{.ConfirmationURL}}"]]), {});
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

test("a duplicate with a button and its link as text is compared with itself", () => {
  const { doc, containers } = emails.find(({ file }) => file === "account-billing-update.html");
  const written = findWrittenLink(doc);
  const [link, text] = [written.link, written.text].map(({ id, property }) => `${id}:${property}`);
  const [link1, text1] = [link, text].map((key) => key.replace(":", "~1:"));
  const section = findSection(containers, ORIGINAL, written.link.id);
  const layout = duplicateSection(ORIGINAL, section, 1);
  const find = (edits, order = layout) =>
    Object.fromEntries(findLinkMismatches(written, containers, order, new Map(edits)));
  const [old, url] = ["https://acme.com/billing", "https://new.example/a"];

  assert.deepEqual(find([[link, old], [link1, url]]), { [link1]: old, [text1]: url });
  assert.deepEqual(find([[link, old], [link1, url], [text1, url]]), {});
  // The original has no link yet, and nobody edited it.
  assert.deepEqual(find([[link1, url]]), { [link1]: old, [text1]: url });
  const withoutCopy = removeSection(layout, findSection(containers, layout, `${written.link.id}~1`));
  assert.deepEqual(find([[link, old], [link1, url]], withoutCopy), {});
  const withoutOriginal = removeSection(layout, findSection(containers, layout, written.link.id));
  assert.deepEqual(find([[link, old], [link1, url]], withoutOriginal), {
    [link1]: old,
    [text1]: url,
  });
});

// The unfinished links of an email with these edits and this layout.
const findUnfinished = (html, edits, layout, after) =>
  findUnfinishedLinks(parseEmail(buildEmail(html, edits, layout, { withIds: true })), after);

test("unfinished links are listed in the order of the email, from the given element", () => {
  const html = `<body><table>${["#", "https://a.co", " ", "{{ .URL }}", "a.co", "https://"]
    .map((href, index) => `<tr><td><a href="${href}">Link ${index}</a></td></tr>`)
    .join("")}</table></body>`;
  const containers = findSections(parseEmail(html));
  const refs = parseEmail(html).nodes.filter(({ tag }) => tag === "a").map(({ id }) => String(id));
  const [hash, full, blank, , bare, start] = refs;
  const find = (edits, layout, after) =>
    findUnfinished(html, new Map(edits), layout ?? ORIGINAL, after).map((key) =>
      key.replace(":href", ""),
    );

  assert.deepEqual(find([]), [hash, blank, bare, start]);
  assert.deepEqual(find([], ORIGINAL, full), [blank, bare, start, hash]);
  assert.deepEqual(find([], ORIGINAL, blank), [bare, start, hash, blank]);
  assert.deepEqual(find([[`${hash}:href`, "https://b.co"], [`${full}:href`, ""]]), [full, blank, bare, start]);
  assert.deepEqual(find([[`${blank}:href`, "http"], [`${bare}:href`, "mailto:a@b.co"]]), [hash, blank, start]);

  for (const href of ["h", "https:/", "http://", "http:/b.co", "HTTPS:// b.co", "mailto:"]) {
    assert.ok(find([[`${full}:href`, href]]).includes(full), href);
  }
  for (const href of ["http://b.co", "tel:+15550100", "#top", "*|URL|*", "${url}", "//b.co", "{% unsubscribe_link %}", "{$url}"]) {
    assert.ok(!find([[`${full}:href`, href]]).includes(full), href);
  }

  const section = findSection(containers, ORIGINAL, hash);
  const duplicated = duplicateSection(ORIGINAL, section, 1);
  assert.deepEqual(find([[`${hash}~1:href`, "https://b.co"]], duplicated), [hash, blank, bare, start]);
  assert.deepEqual(find([[`${hash}:href`, "https://b.co"]], duplicated), [`${hash}~1`, blank, bare, start]);
  assert.deepEqual(find([], removeSection(ORIGINAL, section)), [blank, bare, start]);
  assert.deepEqual(find([], moveSection(ORIGINAL, section, 1)), [hash, blank, bare, start]);
  assert.deepEqual(find([], moveSection(ORIGINAL, section, 1), full), [hash, blank, bare, start]);
});

test("every unfinished link in the templates can be edited", () => {
  for (const { file, html, doc, containers } of emails) {
    const keys = findUnfinished(html, NO_EDITS, ORIGINAL);
    assert.equal(keys.length, (html.match(/<a\b[^>]*\shref="#"/g) ?? []).length, file);
    for (const key of keys) {
      const { fields } = describeRef(doc, containers, parseKey(key).ref, NO_EDITS);
      assert.ok(fields.some((field) => field.key === key), `${file} ${key}`);
    }
  }
});

test("an email in its original order is built as before", () => {
  const { html } = emails[0];
  const edits = new Map([["14:text0", "New"]]);
  assert.equal(buildEmail(html, edits, ORIGINAL), applyEdits(html, edits));
});
