import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { load } from "cheerio";

import {
  applyEdits,
  decodeEntities,
  describeElement,
  describeInboxPreview,
  findMainElement,
  findWrittenLink,
  getMissingScheme,
  parseEmail,
} from "../email-edits.js";
import { buildPlainText } from "../plain-text-sections.js";

const TEMPLATES = new URL("../templates/", import.meta.url);
const files = (await readdir(TEMPLATES)).filter((file) => file.endsWith(".html"));
const emails = await Promise.all(
  files.map(async (file) => [
    file,
    await readFile(new URL(file, TEMPLATES), "utf8"),
  ]),
);

const applyPlainTextEdits = (plainText, html, edits) =>
  buildPlainText(plainText, html, edits, new Map());
const squash = (text) => text.replace(/[\s\u200c]+/g, " ").trim();
const findByText = (html, text) => {
  const { nodes } = parseEmail(html);
  return nodes.find((node) =>
    node.texts.some(({ start, end }) => html.slice(start, end) === text),
  );
};

test("every template element maps to the same element in the browser", () => {
  for (const [file, html] of emails) {
    const { nodes } = parseEmail(html);
    const $ = load(applyEdits(html, new Map(), { withIds: true }));
    const elements = $("[data-edit-id]").toArray();
    assert.equal(elements.length, nodes.filter((node) => node.isBody).length, file);

    for (const element of elements) {
      const node = nodes[$(element).attr("data-edit-id")];
      const own = $(element)
        .contents()
        .toArray()
        .filter((child) => child.type === "text")
        .map((child) => child.data)
        .join(" ");
      const parsed = node.texts
        .map(({ start, end }) => decodeEntities(html.slice(start, end)))
        .join(" ");
      assert.equal(node.tag, element.name, file);
      assert.equal(squash(parsed), squash(own), file);
    }
  }
});

test("each email opens on a heading or its first visible text", () => {
  const labels = emails.map(([file, html]) => [
    file,
    findMainElement(parseEmail(html)),
  ]);
  const others = labels.filter(([, { label }]) => label !== "Heading");
  assert.deepEqual(
    others.map(([file, { fields }]) => [file, fields[0].value]),
    [["reengagement.html", "Come back soon"]],
  );
  assert.equal(findMainElement(parseEmail("<body></body>")), null);
});

test("an email without edits is returned unchanged", () => {
  for (const [file, html] of emails) {
    assert.equal(applyEdits(html, new Map()), html, file);
  }
});

// Outlook ignores the normal button and draws the copy, so both must change.
test("every Outlook button copy changes with its button", () => {
  let count = 0;
  for (const [file, html] of emails) {
    const doc = parseEmail(html);
    for (const node of doc.nodes.filter((item) => item.outlook)) {
      count += 1;
      const element = describeElement(doc, node.id);
      const keys = Object.fromEntries(
        element.fields.map((field) => [field.label, field.key]),
      );
      const edited = applyEdits(
        html,
        new Map([
          [keys.Text, "New $& label"],
          [keys.Link, "https://acme.com/new"],
          [keys.Background, "#123456"],
          [keys["Text color"], "#fedcba"],
        ]),
      );
      const copy = edited.match(/<v:roundrect[\s\S]*?<\/v:roundrect>/)[0];
      assert.match(copy, /New \$&amp; label/, file);
      assert.match(copy, /href="https:\/\/acme\.com\/new"/, file);
      assert.match(copy, /fillcolor="#123456"/, file);
      assert.match(copy, /color: #fedcba/, file);
      assert.equal(edited.split("New $&amp; label").length, 3, file);
    }
  }
  assert.equal(count, 18);
});

test("a gradient button becomes one solid color", async () => {
  const html = emails.find(([file]) => file === "abandoned-cart.html")[1];
  const doc = parseEmail(html);
  const button = doc.nodes.find((node) => node.outlook);
  const background = describeElement(doc, button.id).fields.find(
    ({ label }) => label === "Background",
  );
  assert.equal(background.value, "#0ea5e9");
  assert.match(background.note, /gradient/);

  const edited = applyEdits(html, new Map([[background.key, "#123456"]]));
  assert.match(edited, /bgcolor="#123456"\s+style="\s*background: #123456;/);
});

test("the page background changes on the body as well", () => {
  let count = 0;
  for (const [file, html] of emails) {
    const doc = parseEmail(html);
    const body = load(html)("body").attr("style").match(/background-color:\s*(#\w+)/)?.[1];
    const outer = doc.nodes
      .filter((node) => node.isBody && node.tag !== "body")
      .map((node) => describeElement(doc, node.id))
      .find((element) => element?.label === "Background");
    const [field] = outer?.fields ?? [];
    if (!body || field?.source !== body.toLowerCase()) continue;
    count += 1;
    const $ = load(applyEdits(html, new Map([[field.key, "#1e3a8a"]])));
    assert.equal($("body").attr("bgcolor") ?? "#1e3a8a", "#1e3a8a", file);
    assert.match($("body").attr("style"), /background-color:\s*#1e3a8a/, file);
  }
  assert.ok(count >= 30, `${count} templates`);

  const other = `<body bgcolor="#ffffff"><table bgcolor="#eeeeee"><td>Hi</td></table></body>`;
  assert.equal(
    applyEdits(other, new Map([["1:background", "#1e3a8a"]])),
    `<body bgcolor="#ffffff"><table style="background-color: #1e3a8a" bgcolor="#1e3a8a"><td>Hi</td></table></body>`,
  );
});

test("a card and the page around it keep separate colors", async () => {
  const read = (file) => readFile(new URL(file, TEMPLATES), "utf8");
  const colorOf = (html, id) =>
    describeElement(parseEmail(html), id).fields.find(
      ({ label }) => label === "Background",
    )?.source;
  const cases = [
    ...files.filter((file) => file.startsWith("better-auth-")),
    "abandoned-cart.html",
    "shopping-deals.html",
  ];
  for (const file of cases) {
    const html = await read(file);
    const { nodes } = parseEmail(html);
    const hasColor = ({ start, end }) =>
      /bgcolor=|background(?:-color)?:/.test(html.slice(start, end));
    const colored = [];
    let node = nodes[findMainElement(parseEmail(html)).id];
    for (; node.tag !== "body"; node = nodes[node.parent]) {
      if (hasColor(node)) colored.push(node.id);
    }
    const at = colored.findIndex(
      (id, index) => colorOf(html, id) === colorOf(html, colored[index + 1] ?? id),
    );
    const [card, page] = colored.slice(at);
    assert.ok(page, file);

    // The order of the two edits makes no difference.
    const pageEdit = [`${page}:background`, "#dbeafe"];
    const cardEdit = [`${card}:background`, "#fff7ed"];
    for (const order of [[pageEdit, cardEdit], [cardEdit, pageEdit]]) {
      const edited = applyEdits(html, new Map(order));
      assert.equal(colorOf(edited, page), "#dbeafe", file);
      assert.equal(colorOf(edited, card), "#fff7ed", file);
    }
    const cardOnly = applyEdits(html, new Map([cardEdit]));
    assert.equal(colorOf(cardOnly, page), colorOf(html, page), file);
  }

  // Nothing shows between this page color and the body, so they stay in step.
  const html = await read("product-promotion.html");
  const page = parseEmail(html).nodes.findLast(({ start, end }) =>
    /class="email-bg"/.test(html.slice(start, end)),
  );
  const edited = applyEdits(html, new Map([[`${page.id}:background`, "#dbeafe"]]));
  assert.match(edited, /<body[^>]*background-color:#dbeafe/);
});

test("a border follows the background only when it had the same color", () => {
  const recolor = (style) => {
    const html = `<body><p>Hi</p><a href="#" style="background: #F59E0B; ${style}">Go</a></body>`;
    const edited = applyEdits(html, new Map([["2:background", "#0000ff"]]));
    return load(edited)("a").attr("style").replace("background: #0000ff; ", "");
  };
  assert.equal(recolor("border: 1px solid #f59e0b"), "border: 1px solid #0000ff");
  assert.equal(
    recolor("border-color: #f59e0b #111111; border-top: 2px solid rgb(245, 158, 11)"),
    "border-color: #0000ff #111111; border-top: 2px solid #0000ff",
  );
  for (const style of [
    "border: 1px solid #111111",
    "border: 1px solid rgba(245, 158, 11, 0.5)",
    "border: 0; border-radius: 8px",
  ]) {
    assert.equal(recolor(style), style);
  }
});

test("the inbox preview can be edited without losing its padding", () => {
  for (const [file, html] of emails) {
    const field = describeInboxPreview(parseEmail(html));
    assert.ok(field.source, file);
    assert.doesNotMatch(field.source, /[\u200c\u00a0\n]/, file);
    const edited = applyEdits(html, new Map([[field.key, "New line"]]));
    const count = (text) => text.split("&zwnj;").length;
    assert.equal(count(edited), count(html), file);
    assert.equal(describeInboxPreview(parseEmail(edited)).source, "New line", file);
  }
  assert.equal(describeInboxPreview(parseEmail("<body><p>Hi</p></body>")), null);
});

test("the inbox preview changes only the first line of the plain text", () => {
  const html = `<body><div style="display: none">Your code</div><p>Hello</p></body>`;
  const edit = (plain) =>
    applyPlainTextEdits(plain, html, new Map([["1:text0", "Hi there"]]));
  assert.deepEqual(edit("Your code\n\nHello\n"), {
    text: "Hi there\n\nHello\n",
    missed: new Set(),
    missedCount: 0,
  });
  assert.equal(edit("Your code\n\nYour code\n").text, "Hi there\n\nYour code\n");
  for (const other of [
    "Hello\nYour code\n",
    "Your code expires soon\n",
    "Your\n\ncode\n",
    "",
  ]) {
    assert.deepEqual(edit(other), { text: other, missed: new Set(), missedCount: 0 });
  }
});

test("other edits never change the inbox preview in the plain text", () => {
  const html = `<body><div style="display: none">Visa for $5</div><b>Visa</b><i>$5</i></body>`;
  const plain = "Visa for $5\n\nTotal: $5\n";
  const edits = [["1:text0", "Update now."], ["2:text0", "Amex"], ["3:text0", "$9"]];
  for (const order of [edits, edits.toReversed()]) {
    assert.deepEqual(applyPlainTextEdits(plain, html, new Map(order)), {
      text: "Update now.\n\nTotal: $9\n",
      missed: new Set(["2:text0"]),
      missedCount: 1,
    });
  }
  assert.deepEqual(applyPlainTextEdits(plain, html, new Map([edits[1]])), {
    text: plain,
    missed: new Set(["2:text0"]),
    missedCount: 1,
  });
});

test("an edit touches nothing else in the file", () => {
  const html = `<body><p style="font-size: 14px;">Hi &amp; bye&nbsp;now</p><p>Hi</p></body>`;
  const { id } = findByText(html, "Hi &amp; bye&nbsp;now");
  assert.equal(
    applyEdits(html, new Map([[`${id}:text0`, "a < b\n`${url}`"], [`${id}:color`, "#112233"]])),
    `<body><p style="font-size: 14px; color: #112233">a &lt; b<br />&#96;\${url}&#96;</p><p>Hi</p></body>`,
  );
});

test("only an element without text left is marked as empty in the preview", () => {
  const html = `<body><div style="display: none">Line</div><h1>Hi</h1><p>One<br>Two</p><p>Dear <b>Sam</b></p></body>`;
  const empty = (...keys) => {
    const edits = new Map(keys.map((key) => [key, " "]));
    assert.doesNotMatch(applyEdits(html, edits), /data-edit/);
    const $ = load(applyEdits(html, edits, { withIds: true }));
    return $("[data-edit-empty]").toArray().map(({ name }) => name);
  };
  assert.deepEqual(empty("2:text0"), ["h1"]);
  assert.deepEqual(empty("3:text0"), []);
  assert.deepEqual(empty("3:text0", "3:text1"), ["p"]);
  assert.deepEqual(empty("5:text0"), []);
  assert.deepEqual(empty("1:text0"), []);
});

test("a quote in a link cannot end the attribute", () => {
  const html = `<body><a href='#'>Go</a></body>`;
  const { id } = findByText(html, "Go");
  assert.equal(
    applyEdits(html, new Map([[`${id}:href`, `https://a.com/"onclick="x`]])),
    `<body><a href="https://a.com/&quot;onclick=&quot;x">Go</a></body>`,
  );
});

test("a link needs a scheme or a placeholder", () => {
  for (const link of ["acme.com/pricing", "www.acme.com", "/pricing", "acme.com:8080"]) {
    assert.equal(getMissingScheme(link), "https://", link);
  }
  assert.equal(getMissingScheme("me@acme.com"), "mailto:");
  for (const link of [
    "https://acme.com",
    " HTTP://acme.com",
    "mailto:me@acme.com",
    "tel:+15550100",
    "data:image/png;base64,AA",
    "//acme.com",
    "#",
    "",
    "htt",
    "{{ .ConfirmationURL }}",
    "${url}",
    "[add URL]",
    "%recipient.url%",
    "*|URL|*",
    "<%= url %>",
  ]) {
    assert.equal(getMissingScheme(link), null, link);
  }
});

test("a link that looks like another attribute is left whole", () => {
  const html = `<body><a href="#" style="color: #000000">Go</a></body>`;
  const { id } = findByText(html, "Go");
  assert.equal(
    applyEdits(
      html,
      new Map([
        [`${id}:href`, "https://a.com/ style='a' bgcolor='#ffffff'"],
        [`${id}:color`, "#abcdef"],
      ]),
      { withIds: true },
    ),
    `<body data-edit-id="0"><a data-edit-id="1" href="https://a.com/ style='a' bgcolor='#ffffff'" style="color: #abcdef">Go</a></body>`,
  );
});

test("typed entities stay as typed", () => {
  const html = `<body><p>Pay</p></body>`;
  const { id } = findByText(html, "Pay");
  assert.equal(
    applyEdits(html, new Map([[`${id}:text0`, "Pay &copy; &amp; go"]])),
    `<body><p>Pay &amp;copy; &amp;amp; go</p></body>`,
  );
});

// Saving a text field without changing it must not alter what is shown.
test("every template entity is decoded for editing", () => {
  for (const [file, html] of emails) {
    for (const [entity] of html.matchAll(/&(?:#\w+|\w+);/g)) {
      assert.notEqual(decodeEntities(entity), entity, `${entity} in ${file}`);
    }
  }
});

test("a non-breaking space matches a normal space in the plain text", () => {
  const html = "<body><p>8,420 visitors, up&nbsp;12%</p></body>";
  const { text, missed } = applyPlainTextEdits(
    "Report\n8,420 visitors, up 12%\n",
    html,
    new Map([["1:text0", "9,100 visitors"]]),
  );
  assert.equal(text, "Report\n9,100 visitors\n");
  assert.equal(missed.size, 0);
});

test("plain text changes only where the old text appears once", () => {
  const html = `<body><b>4</b><i>Total</i><u>Twice</u><u>Twice</u><a href="#">Open</a></body>`;
  const plain = "Refunds: 4, not $4,180 or 14\nTotal and Total\nTwice\nOpen:\n[add URL]\n";
  const key = (text, property) => `${findByText(html, text).id}:${property}`;
  const { text, missed } = applyPlainTextEdits(
    plain,
    html,
    new Map([
      [key("4", "text0"), "9"],
      [key("Total", "text0"), "Sum"],
      [key("Twice", "text0"), "Once"],
      [key("Open", "text0"), "See it"],
      [key("Open", "href"), "https://acme.com"],
      [key("Open", "color"), "#000000"],
    ]),
  );
  assert.equal(
    text,
    "Refunds: 9, not $4,180 or 14\nTotal and Total\nTwice\nSee it:\nhttps://acme.com\n",
  );
  assert.deepEqual([...missed], [key("Total", "text0"), key("Twice", "text0")]);
});

test("the templates that write out the link of their button are known", () => {
  const written = emails
    .filter(([, html]) => /copy and\s+paste|Paste th/i.test(html))
    .map(([file]) => file);
  const found = emails
    .map(([file, html]) => [file, findWrittenLink(parseEmail(html))])
    .filter(([, link]) => link);
  assert.deepEqual(found.map(([file]) => file), written);
  assert.equal(found.length, 16);
  for (const [file, { link, text }] of found) {
    if (link.source !== "#") assert.equal(text.source, link.source, file);
  }
});
