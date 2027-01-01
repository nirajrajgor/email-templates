import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { describeStep } from "../src/email/history.js";

// Templates load images from picsum.photos and other hosts, and the app pages
// load Google Fonts. A slow or unreachable host stalls the load event that
// page.goto waits for, so every external request is answered locally.
test.beforeEach(async ({ context }) => {
  await context.route(
    (url) => /^https?:$/.test(url.protocol) && url.hostname !== "127.0.0.1",
    (route) => {
      const request = route.request();
      const type = request.resourceType();

      if (type === "image") {
        // Keep the size picsum encodes in its path, such as /seed/name/240/240.
        const [, width = "1", height = "1"] =
          new URL(request.url()).pathname.match(/\/(\d+)\/(\d+)\/?$/) ?? [];
        return route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#ccc"/></svg>`,
        });
      }

      if (type === "stylesheet") {
        return route.fulfill({ contentType: "text/css", body: "" });
      }

      return route.abort();
    },
  );
});

// "complete" once the images of the email have loaded.
const readFrameState = (page) =>
  page.locator("#template-frame").evaluate((frame) => frame.contentDocument.readyState);

// The email shows before it takes clicks, which it does once it has its Tab stops. A
// test that clicks sooner fails now and then.
const waitForEditor = (page) =>
  page.frameLocator("#template-frame").locator("[tabindex]").first().waitFor({ state: "attached" });
const openEditor = async (page, template) => {
  await page.goto(`preview.html?template=${template}`);
  await waitForEditor(page);
};
const reloadEditor = async (page) => {
  await page.reload();
  await waitForEditor(page);
};

// The panel is a list of steps, and one is open at a time. On a phone it has to be opened
// first, and the list hides behind what was tapped.
const openStep = async (page, id) => {
  const head = page.locator(`#step-${id} .step-head`);
  const toggle = page.locator("#rail-toggle");
  if (await toggle.isVisible()) {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    if (await page.locator("#show-email").isVisible()) await page.locator("#show-email").click();
  }
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
};
const copyHtml = async (page) => {
  await openStep(page, "get");
  await page.locator("#copy-html").click();
};
const copyText = async (page) => {
  await openStep(page, "get");
  await page.locator("#copy-text").click();
};
// view is such as '[data-viewport="mobile"]'.
const showView = async (page, view) => {
  await openStep(page, "view");
  if (/nocss|full/.test(view)) await page.locator("#view-more").evaluate((more) => (more.open = true));
  await page.locator(view).click();
};

// The panel is about one thing at a time: what was clicked, or the whole email.
const openHeading = async (page) => {
  await waitForEditor(page);
  await page.frameLocator("#template-frame").locator("h1").first().click();
};
const openBrand = (page) => openStep(page, "brand");
const openInbox = async (page) => {
  await openStep(page, "edit");
  if (await page.locator("#show-email").isVisible()) await page.locator("#show-email").click();
  await page.locator("#inbox-more").evaluate((more) => (more.open = true));
};

// "Reset all" is in the list of changes.
const resetAll = async (page) => {
  await page.locator("#show-changes").click();
  await page.locator("#reset-all").click();
};

const expectChanges = (page, count) =>
  expect(page.locator("#change-status")).toContainText(
    count ? `${count} ${count === 1 ? "change" : "changes"} included` : "No changes",
  );

// The link has an address once the email has loaded.
const readDownload = (page) =>
  page.locator("#download-link[href]").evaluate(async (link) => {
    const response = await fetch(link.href);
    return response.text();
  });

const categoryPages = [
  {
    link: /^View all \d+ ecommerce email templates/,
    heading: "Ecommerce Email Templates",
    file: "ecommerce-email-templates.html",
  },
  {
    link: /^View all \d+ marketing email templates/,
    heading: "Marketing Email Templates",
    file: "marketing-email-templates.html",
  },
  {
    link: /^View all \d+ newsletter email templates/,
    heading: "Newsletter Email Templates",
    file: "newsletter-email-templates.html",
  },
  {
    link: /^View all \d+ account email templates/,
    heading: "Account Email Templates",
    file: "account-email-templates.html",
  },
  {
    link: /^View all \d+ auth email templates/,
    heading: "Authentication Email Templates",
    file: "auth-email-templates.html",
  },
];

test("homepage sections lead to their category pages and back", async ({
  page,
}) => {
  for (const { link, heading, file } of categoryPages) {
    await page.goto("index.html");
    await page.getByRole("link", { name: link }).click();

    await expect(page).toHaveURL(new RegExp(`${file}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();

    // The breadcrumb is the way back to the homepage.
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .getByRole("link", { name: "Templates" })
      .click();
    await expect(page).toHaveURL(/index\.html$/);
  }

  await expect(
    page.locator("#collection-grid > article.integration-card h3"),
  ).toHaveText(["Supabase", "Better Auth"]);
});

test("a category page opens a working template preview", async ({ page }) => {
  await page.goto("ecommerce-email-templates.html");
  await page.getByRole("link", { name: "Order Delivered", exact: true }).click();

  await expect(page).toHaveURL(/preview\.html\?template=order-delivered$/);
  await expect(
    page.frameLocator("#template-frame").getByText("Delivered.").first(),
  ).toBeVisible();
});

test("old homepage filter links open the matching category page", async ({
  page,
}) => {
  await page.goto("index.html?category=auth&q=reset");
  await expect(page).toHaveURL(/auth-email-templates\.html$/);

  await page.goto("index.html?category=supabase");
  await expect(page).toHaveURL(/supabase\.html$/);
});

test("customization updates the preview and downloaded HTML", async ({ page }) => {
  await openEditor(page, "gift-decor");

  const controls = page.locator("#brand-colors .field");
  await expect(controls).toHaveCount(2);
  await page.getByLabel("Brand color hex value").fill("#123456");
  await page.getByLabel("Accent color hex value").fill("#7c3aed");

  const readEmail = () => page.frameLocator("#template-frame").locator("html").innerHTML();
  await expect.poll(readEmail).toContain("#123456");
  await expect.poll(readEmail).toContain("#7c3aed");

  const downloaded = await readDownload(page);
  expect(downloaded).toContain("#123456");
  expect(downloaded).toContain("#7c3aed");

  await page.getByRole("button", { name: "Reset brand color" }).click();
  await expect.poll(readEmail).not.toContain("#123456");
});

test("the email can be edited before its images finish loading", async ({ page }) => {
  // Never answered, so the frame never reaches its load event.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.request().resourceType() === "image" ? undefined : route.continue(),
  );
  await page.goto("preview.html?template=gift-decor", { waitUntil: "commit" });
  const link = page.frameLocator("#template-frame").locator("a[data-edit-id]").first();
  await link.waitFor({ state: "attached" });
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await link.dispatchEvent("click");

  await expect(page.locator("#panel-title")).toHaveText(/Link|Button|Image/);
});

test("the email stays where it was scrolled to when its images finish loading", async ({
  page,
}) => {
  let sendImages;
  const canSend = new Promise((resolve) => (sendImages = resolve));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    if (route.request().resourceType() === "image") await canSend;
    return route.fallback();
  });
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("preview.html?template=weekly-report", { waitUntil: "commit" });
  const email = page.frameLocator("#template-frame");
  const text = email.getByText("Top pages");
  await text.click();
  await expect(page.getByLabel("Text", { exact: true })).toHaveText("Top pages");
  await expect(text).toBeInViewport();
  expect(await readFrameState(page)).toBe("interactive");
  sendImages();
  await expect.poll(() => readFrameState(page)).toBe("complete");
  // The logo above it can push the text down a little, but not out of view.
  await expect(text).toBeInViewport({ ratio: 0.5 });
});

test("an edit low in an email with pictures keeps its place", async ({ page }) => {
  await openEditor(page, "gift-decor");
  await expect.poll(() => readFrameState(page)).toBe("complete");
  const stage = page.locator("#preview-stage");
  const readScroll = () => stage.evaluate((element) => element.scrollTop);
  await page.frameLocator("#template-frame").getByText("Support", { exact: true }).click();
  const before = await readScroll();
  expect(before).toBeGreaterThan(500);

  // The images of the redrawn email never arrive.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) =>
    route.request().resourceType() === "image" ? undefined : route.fallback(),
  );
  await page.getByLabel("Text", { exact: true }).fill("Help");
  const edited = page.frameLocator("#template-frame").getByText("Help", { exact: true });
  await expect(edited).toBeAttached();
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await readScroll()).toBe(before);
});

test("dark mode never shows a light email after an edit", async ({ page }) => {
  await openEditor(page, "back-in-stock");
  const frame = page.locator("#template-frame");
  const body = page.frameLocator("#template-frame").locator("body");
  await expect(frame).toHaveCSS("background-color", "rgb(240, 253, 244)");
  await showView(page, '[data-dark-mode="full"]');
  await expect(frame).toHaveCSS("background-color", "rgb(20, 22, 26)");
  // Runs before the browser can paint the new email.
  await frame.evaluate(({ contentDocument }) => {
    window.wasDark = [];
    new MutationObserver(() =>
      window.wasDark.push(contentDocument.body.hasAttribute("data-dark-sim-original")),
    ).observe(contentDocument, { childList: true });
  });
  await openHeading(page);
  await page.locator("#element-fields [role=textbox]").first().fill("Edited");
  await expect(body).toContainText("Edited");
  // The text is drawn first, and then the whole email.
  await expect(body.locator("h1")).toHaveAttribute("data-dark-sim-original");
  await expect.poll(() => page.evaluate(() => window.wasDark)).toEqual([true]);
  await expect(body.locator("h1")).toHaveAttribute("data-dark-sim-original");
  expect(await readDownload(page)).not.toContain("data-dark-sim");

  await showView(page, '[data-dark-mode="none"]');
  await expect(frame).toHaveCSS("background-color", "rgb(240, 253, 244)");
  await expect(body).not.toHaveAttribute("data-dark-sim-original");
});

test("clicking a button edits it in the email, for Outlook and in the plain text", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(page, "better-auth-change-email");
  const email = page.frameLocator("#template-frame");
  await email.getByText("Confirm change", { exact: true }).click();

  await expect(page.getByRole("heading", { name: "Button" })).toBeVisible();
  await page.getByLabel("Text", { exact: true }).fill("Save <new> email");
  await page.getByLabel("Link", { exact: true }).fill("https://acme.com/a?b=1&c=2");
  await page.getByLabel("Background hex value").fill("#0f6b4f");
  await expect(email.getByText("Save <new> email")).toBeVisible();
  // Typing must not lose focus when the email is redrawn.
  await expect(page.getByLabel("Background hex value")).toBeFocused();

  await expect.poll(() => readDownload(page)).toContain('fillcolor="#0f6b4f"');
  const html = await readDownload(page);
  // Once for Outlook's copy of the button and once for every other client.
  expect(html.split("Save &lt;new&gt; email")).toHaveLength(3);
  expect(html.split('href="https://acme.com/a?b=1&amp;c=2"')).toHaveLength(3);
  expect(html).not.toContain("data-edit");

  await copyText(page);
  await expect(page.locator("#copy-text")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Save <new> email:\nhttps://acme.com/a?b=1&c=2",
  );
});

// The browser skips the hidden inbox preview.
const readTabStops = (email) =>
  email
    .locator('[tabindex="0"]:visible')
    .evaluateAll((stops) => stops.map((stop) => stop.dataset.editId));

test("Tab reaches everything a click can edit, in the order of the email", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  await expect(email.locator("h1")).toHaveAttribute("tabindex", "0");

  // Hit-test the whole email for what a click would pick.
  const clickable = await page.locator("#template-frame").evaluate((frame) => {
    const doc = frame.contentDocument;
    const ids = new Set();
    for (let y = 1; y < frame.offsetHeight; y += 3) {
      for (let x = 1; x < frame.offsetWidth; x += 6) {
        const hit = doc.elementFromPoint(x, y)?.closest("[data-edit-id]");
        if (hit) ids.add(hit);
      }
    }
    const picked = new Set();
    ids.forEach((element) => {
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
      );
      picked.add(doc.querySelector("[data-edit-selected]").dataset.editId);
    });
    return [...picked];
  });
  expect(clickable.length).toBeGreaterThan(50);

  await page.locator("#back-link").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the editing panel" })).toBeFocused();
  const reached = [];
  for (;;) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const frame = document.getElementById("template-frame");
      if (document.activeElement !== frame) return null;
      const element = frame.contentDocument.activeElement;
      return {
        id: element.dataset.editId,
        outline: frame.contentWindow.getComputedStyle(element).outline,
      };
    });
    if (!stop) break;
    expect(stop.outline).toMatch(/3px solid rgb\(37, 99, 235\)|rgb\(37, 99, 235\) solid 3px/);
    reached.push(stop.id);
  }
  expect(reached).toEqual(await readTabStops(email));
  expect(clickable.filter((id) => !reached.includes(id))).toEqual([]);
});

test("the focus ring stays inside the frame on a full-width element", async ({
  page,
}) => {
  await openEditor(page, "better-auth-verify-email");
  const table = page.frameLocator("#template-frame").locator("table[tabindex]").first();
  await table.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(table).toBeFocused();
  await expect(table).toHaveCSS("outline-offset", "-3px");
  await expect(table).toHaveCSS("box-shadow", /inset/);
});

test("an element can be edited with the keyboard alone", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const text = page.getByLabel("Text", { exact: true });
  const topPages = email.locator("[tabindex]", { hasText: /^\s*Top pages\s*$/ }).last();

  await topPages.focus();
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toHaveText("Top pages");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Popular");
  // Leaving at once means the email is redrawn while the element has the focus.
  await page.keyboard.press("Escape");
  const edited = email.locator("[tabindex]", { hasText: /^\s*Popular\s*$/ }).last();
  await expect(edited).toBeFocused();
  await expect(email.locator("[data-edit-selected]")).toHaveCount(0);

  await page.keyboard.press("Space");
  await expect(text).toBeFocused();
  await expect(text).toHaveText("Popular");

  // A link opens its fields too, instead of its address.
  await email.getByText("Open dashboard").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Button" })).toBeVisible();
  await expect(text).toBeFocused();
  await expect(text).toHaveText("Open dashboard");
});

test("a held key does not type into the field it opens", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1[tabindex]");
  const text = page.getByLabel("Text", { exact: true });

  for (const key of ["Enter", "Space"]) {
    await heading.focus();
    // Each press after the first is a repeat.
    for (let press = 0; press < 3; press += 1) await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(text).toBeFocused();
    await expect(text).toHaveText(/^8,420 visitors, up\s12%$/);
  }
  await expectChanges(page, 0);
});

test("Escape closes the panel on a phone and returns the focus to the element", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1[tabindex]");
  const text = page.getByLabel("Text", { exact: true });

  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(text).toBeHidden();
  await expect(heading).toBeFocused();

  // The panel's own button keeps the focus.
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Hide" }).press("Enter");
  await expect(page.getByRole("button", { name: "Edit this email" })).toBeFocused();
});

test("opening a long text by keyboard shows the start of it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openEditor(page, "music-event-promotion");
  await page.frameLocator("#template-frame").getByText(/^\s*Coldplayyy is a British/).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Text", { exact: true })).toBeFocused();
  await expect(page.locator("#element-fields .field-label").first()).toBeInViewport({ ratio: 0.9 });
});

test("the field opened by keyboard is in view on a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 375 });
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1[tabindex]");
  const text = page.getByLabel("Text", { exact: true });
  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(text).toBeInViewport({ ratio: 0.95 });

  // The line with the changes takes some of the panel's height.
  await page.keyboard.type("Edited ");
  await expect(page.locator("#show-changes")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(text).toHaveText("Wednesday was your best day");
  await expect(text).toBeInViewport({ ratio: 0.95 });
});

test("Escape returns the focus just before the email is redrawn", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1[tabindex]");
  const text = page.getByLabel("Text", { exact: true });
  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();

  await text.fill("Redrawn");
  await text.press("Escape");
  await expect(heading).toHaveText("Redrawn");
  await expect(heading).toBeFocused();
});

test("a click or key press during a redraw still selects", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const heading = email.locator("h1");
  const other = email.getByText("Top pages");
  const text = page.getByLabel("Text", { exact: true });
  await heading.click();
  await other.hover();

  // Longer than the wait before a redraw, which then has to wait for the release.
  await text.fill("Edited");
  const pressed = await other.elementHandle();
  const isThere = () => pressed.evaluate((element) => element.isConnected);
  await page.mouse.down();
  await page.waitForTimeout(300);
  expect(await isThere()).toBe(true);
  await page.mouse.up();
  await expect.poll(isThere).toBe(false);
  await expect(text).toHaveText("Top pages");
  await expect(heading).toHaveText("Edited");

  await text.fill("Most read");
  await text.press("Escape");
  await page.keyboard.down("Enter");
  const edited = email.getByText("Most read");
  await expect(edited).toBeFocused();
  await page.keyboard.up("Enter");
  await expect(text).toHaveText("Most read");
  await expect(text).toBeFocused();
});

test("a redraw keeps the document, so it never misses a click", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const frame = page.locator("#template-frame");
  const text = page.getByLabel("Text", { exact: true });
  // Until the email has loaded, the frame has an empty document that it replaces.
  await openHeading(page);
  await expect(text).toBeVisible();
  const before = await frame.evaluateHandle(({ contentDocument }) => contentDocument);
  await text.fill("Edited");
  await expect(page.frameLocator("#template-frame").locator("h1")).toHaveText("Edited");
  expect(await frame.evaluate((node, doc) => node.contentDocument === doc, before)).toBe(true);
});

test("the skip link moves past the email", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const name = page.getByLabel("Company name", { exact: true });
  await expect(name).toBeVisible();
  await page.getByRole("link", { name: "Skip to the editing panel" }).press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.locator("#step-brand .step-head")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(name).toBeFocused();
});

test("a reset can be undone, also after another change", async ({ page }) => {
  await openEditor(page, "gift-decor");
  const summary = page.locator("#change-summary");
  const text = page.getByLabel("Text", { exact: true });
  const brand = page.getByLabel("Brand color hex value");
  const accent = page.getByLabel("Accent color hex value");
  const original = await brand.inputValue();
  await openHeading(page);
  await text.fill("Hello");
  await openInbox(page);
  await page.getByLabel("Inbox preview", { exact: true }).fill("New line");
  await openBrand(page);
  await brand.fill("#123456");
  await accent.fill("#7c3aed");
  await expect.poll(() => readDownload(page)).toContain("#7c3aed");
  const edited = await readDownload(page);

  await resetAll(page);
  await expect(summary).toContainText("No changes. All changes reset");
  await expect(page.locator("#show-changes")).toBeHidden();
  await expect(brand).toHaveValue(original);
  await expect.poll(() => readDownload(page)).not.toContain("#7c3aed");

  // Selecting something is not a change, nor is typing the same color again.
  await brand.fill(original.toUpperCase());
  await page.locator("#preview-stage").click({ position: { x: 4, y: 200 } });
  await page.getByRole("button", { name: "Undo reset all" }).click();
  await expect(summary).toContainText("4 changes included");
  await expect(brand).toHaveValue("#123456");
  await expect(accent).toHaveValue("#7c3aed");
  await expect.poll(() => readDownload(page)).toBe(edited);

  await resetAll(page);
  await brand.fill("#654321");
  await expect(summary).toContainText("1 change included");
  await page.getByRole("button", { name: "Undo brand color change" }).click();
  await page.getByRole("button", { name: "Undo reset all" }).click();
  await expect.poll(() => readDownload(page)).toBe(edited);
});

test("redo brings back what was undone, by button and by keyboard", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1");
  const undo = page.locator("#undo");
  const redo = page.locator("#redo");
  const brand = page.getByLabel("Brand color hex value");
  await openHeading(page);
  await expect(redo).toBeHidden();

  await page.getByLabel("Text", { exact: true }).fill("Hello");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  await expect(redo).toHaveAttribute("title", "Nothing to redo");
  await page.locator('[data-section-action="remove"]').click();
  await expect(heading).toHaveCount(0);
  await openBrand(page);
  await brand.fill("#123456");
  await expect.poll(() => readDownload(page)).toContain("#123456");
  const edited = await readDownload(page);

  // The buttons must not move, or a second click would hit the other one.
  const place = await undo.boundingBox();
  await undo.click();
  await undo.click();
  await undo.click();
  await expect(undo).toHaveAttribute("aria-disabled", "true");
  expect(await undo.boundingBox()).toEqual(place);
  await expect(heading).toHaveText(/8,420 visitors/);

  await page.getByRole("button", { name: "Redo text change" }).click();
  await expect(heading).toHaveText("Hello");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(heading).toHaveCount(0);
  await page.keyboard.press("Control+y");
  await expect(brand).toHaveValue("#123456");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  await expect.poll(() => readDownload(page)).toBe(edited);

  // A new change takes the place of what was undone.
  await undo.click();
  await brand.fill("#654321");
  await expect(redo).toHaveAttribute("aria-disabled", "true");
});

test("the panel shows the page color after the card changes", async ({ page }) => {
  await openEditor(page, "better-auth-change-email");
  const email = page.frameLocator("#template-frame");
  const background = page.getByLabel("Background hex value");
  const clickPage = () =>
    email.locator("body").click({ position: { x: 6, y: 200 } });
  const clickCard = () =>
    email.locator(".content-cell").first().click({ position: { x: 6, y: 6 } });

  await clickCard();
  await background.fill("#fff7ed");
  await expect.poll(() => readDownload(page)).toContain("#fff7ed");
  await clickPage();
  await expect(background).toHaveValue("#ffffff");
  await expect(email.locator("table").first()).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
});

test("a deleted text can be clicked and restored", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await openHeading(page);
  const email = page.frameLocator("#template-frame");
  const text = page.getByLabel("Text", { exact: true });
  await text.fill("");
  await expect.poll(() => readDownload(page)).toMatch(/<h1[^>]*>\s*<\/h1>/);
  expect(await readDownload(page)).not.toContain("data-edit");

  await email.getByText("Top pages").click();
  await expect(text).toHaveText("Top pages");
  await email.locator("h1").click();
  await expect(text).toHaveText("");
  await page.getByRole("button", { name: "Reset text", exact: true }).click();
  await expect(email.locator("h1")).toHaveText("8,420 visitors, up 12%");
});

test("an empty link or one without https:// gets a warning", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await page.frameLocator("#template-frame").getByText("Open dashboard").click();
  const link = page.getByLabel("Link", { exact: true });
  const warning = page.getByText("Add https:// so this link works.");
  await expect(link).toBeVisible();
  await expect(warning).toBeHidden();

  await link.fill("acme.com/pricing");
  await expect(warning).toBeVisible();
  await link.fill("https://acme.com/pricing");
  await expect(warning).toBeHidden();

  const emptyWarning = page.getByText("This link is empty.");
  // An empty field is a link that is still to do, as it was before.
  await link.fill("");
  await expect(emptyWarning).toBeHidden();
  await expect(page.getByText("This link goes nowhere yet.")).toBeVisible();
  await expectChanges(page, 0);

  // A picture has an address, so there it is a mistake.
  await page.frameLocator("#template-frame").locator("img").first().click();
  await page.getByLabel("Image link", { exact: true }).fill("");
  await expect(emptyWarning).toBeVisible();
  await page.getByRole("button", { name: "Reset image link" }).click();
  await expect(emptyWarning).toBeHidden();
});

test("an edited element keeps its color when the brand color changes", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const button = email.getByText("Open dashboard");
  const cell = button.locator("xpath=..");
  const review = email.getByText("Review", { exact: true });
  const brand = page.getByLabel("Brand color hex value");

  await brand.fill("#cc0000");
  await expect(cell).toHaveCSS("background-color", "rgb(204, 0, 0)");

  await button.click();
  await page.getByLabel("Background hex value").fill("#0000cc");
  await expect(cell).toHaveCSS("background-color", "rgb(0, 0, 204)");
  // The brand color and the button's own color.
  await expectChanges(page, 2);

  await openBrand(page);
  await brand.fill("#660066");
  await expect(review).toHaveCSS("color", "rgb(102, 0, 102)");
  await expect(cell).toHaveCSS("background-color", "rgb(0, 0, 204)");

  await button.click();
  // The field shows the brand color again, not the one from when it was opened.
  await page.getByRole("button", { name: "Reset background" }).click();
  await expect(cell).toHaveCSS("background-color", "rgb(102, 0, 102)");
  await expect(page.getByLabel("Background hex value")).toHaveValue("#660066");
  await openBrand(page);
  await brand.fill("#006600");
  await button.click();
  await expect(page.getByLabel("Background hex value")).toHaveValue("#006600");
});

test("the page opens on the first step, and changes can be undone", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const text = page.getByLabel("Text", { exact: true });
  const brand = page.getByLabel("Brand color hex value");
  const summary = page.locator("#change-summary");
  const original = await readDownload(page);

  await expect(brand).toBeVisible();
  await expect(email.locator("[data-edit-selected]")).toHaveCount(0);

  await openHeading(page);
  await expect(page.locator("#panel-title")).toHaveText("Heading");
  await expect(brand).toBeHidden();
  await expect(text).toHaveText(/^8,420 visitors, up\s12%$/);
  await expect(email.locator("h1")).toHaveAttribute("data-edit-selected", "");
  await expect(summary).toContainText("Changes save by themselves");
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);

  await text.fill("9,100 visitors, up 20%");
  await page.getByLabel("Text color hex value").fill("#aa0000");
  // The text and its color are one change, because they are one thing in the email.
  await expect(summary).toContainText("1 change included");
  await page.getByRole("button", { name: "Reset text", exact: true }).click();
  await expect(email.locator("h1")).toHaveText("8,420 visitors, up 12%");
  await expect(email.locator("h1")).toHaveCSS("color", "rgb(170, 0, 0)");
  await expect(summary).toContainText("1 change included");

  await openBrand(page);
  await expect(email.locator("[data-edit-selected]")).toHaveCount(0);
  await brand.fill("#123456");
  await expect(summary).toContainText("2 changes included");
  await resetAll(page);
  await expect(summary).toContainText("No changes");
  await expect(brand).toHaveValue("#0f6b4f");
  await expect.poll(() => readDownload(page)).toBe(original);

  await openHeading(page);
  // A click beside the email clears the outline for a clean look.
  await page.locator("#preview-stage").click({ position: { x: 4, y: 200 } });
  await expect(email.locator("[data-edit-selected]")).toHaveCount(0);
  await expect(page.getByText("Click anything in the email to edit it.")).toBeVisible();
});

test("sections can be moved, duplicated and removed", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(page, "order-adjustment");
  const email = page.frameLocator("#template-frame");
  const summary = page.locator("#change-summary");
  const text = page.getByLabel("Text", { exact: true });
  const action = (name) => page.getByRole("button", { name, exact: true });
  const original = await readDownload(page);
  const orderOf = async (...texts) => {
    const html = await readDownload(page);
    return texts.toSorted((a, b) => html.indexOf(a) - html.indexOf(b));
  };

  await email.locator("h1").click();
  await text.fill("Shipped items");
  await action("Move down").click();
  await expect(page.getByText("Section moved down.")).toBeVisible();
  await expect(text).toHaveText("Shipped items");
  await expect(email.locator("[data-edit-selected]")).toHaveText("Shipped items");
  await expect
    .poll(() => orderOf("Shipped items", "Still on its way"))
    .toEqual(["Still on its way", "Shipped items"]);

  await action("Duplicate").click();
  await expect(email.getByText("Shipped items")).toHaveCount(2);
  await text.fill("Later items");
  await expect(email.getByText("Shipped items")).toHaveCount(1);
  await expect(email.getByText("Later items")).toHaveCount(1);

  await email.getByText("Cancelled", { exact: true }).click();
  await action("Remove section").click();
  await expect(email.getByText("Cancelled", { exact: true })).toHaveCount(0);
  await expect(action("Remove section")).toBeHidden();
  await copyText(page);
  await expect(page.locator("#copy-text")).toHaveText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/Shipped items\n[\s\S]*Later items\n[\s\S]*View order/);
  expect(copied).not.toContain("Cancelled");

  await page.getByRole("button", { name: "Undo remove section" }).click();
  await expect(email.getByText("Cancelled", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Undo text change" }).click();
  await expect(email.getByText("Shipped items")).toHaveCount(2);
  await page.getByRole("button", { name: "Undo duplicate section" }).click();
  await expect(email.getByText("Shipped items")).toHaveCount(1);

  await expect(summary).toContainText("2 changes included");
  const changed = await readDownload(page);
  await resetAll(page);
  await expect.poll(() => readDownload(page)).toBe(original);
  await expect(page.getByRole("button", { name: /^Undo .* section$/ })).toBeHidden();
  await page.getByRole("button", { name: "Undo reset all" }).click();
  await expect.poll(() => readDownload(page)).toBe(changed);
  await expect(page.getByRole("button", { name: "Undo move section" })).toBeVisible();
});

test("removing the original of a duplicate leaves nothing to reset", async ({ page }) => {
  await openEditor(page, "order-adjustment");
  const heading = page.frameLocator("#template-frame").locator("h1");
  const action = (name) => page.getByRole("button", { name, exact: true });
  const reset = page.locator("#show-changes");
  const original = await readDownload(page);

  await heading.click();
  await action("Duplicate").click();
  await expect(heading).toHaveCount(2);
  await expectChanges(page, 1);
  await heading.first().click();
  await action("Remove section").click();
  await expect(heading).toHaveCount(1);
  await expect(reset).toBeHidden();
  await expect(page.locator("#change-summary")).toContainText("No changes");
  await expect.poll(() => readDownload(page)).toBe(original);

  await heading.click();
  await page.getByLabel("Text", { exact: true }).fill("Shipped items");
  await expectChanges(page, 1);
  await resetAll(page);
  await expect.poll(() => readDownload(page)).toBe(original);
});

test("a single row of a list can be duplicated, moved and removed", async ({ page }) => {
  await openEditor(page, "replenishment-reminder");
  const email = page.frameLocator("#template-frame");
  const text = page.getByLabel("Text", { exact: true });
  const action = (name) =>
    page.getByRole("group", { name: "Row", exact: true }).getByRole("button", { name });
  const items = email.getByText(
    /^\s*(Dark roast beans|Oat milk, barista|Paper filters|Coffee cups)\s*$/,
  );
  const original = await readDownload(page);

  await email.getByText("Paper filters").click();
  await expect(email.locator("tr[data-edit-section]")).toContainText("100 count");
  await action("Duplicate").click();
  await expect(page.getByText("Row duplicated.", { exact: true })).toBeVisible();
  await text.fill("Coffee cups");
  await expect(items).toHaveText([
    "Dark roast beans",
    "Oat milk, barista",
    "Paper filters",
    "Coffee cups",
  ]);
  await expect(action("Move down")).toHaveAttribute("aria-disabled", "true");
  await action("Move up").click();
  await expect(items).toHaveText([
    "Dark roast beans",
    "Oat milk, barista",
    "Coffee cups",
    "Paper filters",
  ]);

  await action("Remove row").click();
  await expect(items).toHaveCount(3);
  await expect.poll(() => readDownload(page)).toBe(original);
  await page.getByRole("button", { name: "Undo remove row" }).click();
  await expect(items).toHaveCount(4);

  // The last row takes the empty list along.
  for (let count = 4; count > 0; count -= 1) {
    await expect(items).toHaveCount(count);
    await items.first().click();
    await action("Remove row").click();
  }
  await expect(items).toHaveCount(0);
  await expect(email.locator("[data-edit-section]")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo remove row" }).click();
  await expect(items).toHaveCount(1);
  await resetAll(page);
  await expect.poll(() => readDownload(page)).toBe(original);
});

test("removing one product leaves the others in the email", async ({ page }) => {
  await openEditor(page, "order-delivered");
  const email = page.frameLocator("#template-frame");
  const original = await readDownload(page);
  await email.getByText("AeroRun Sneakers").click();
  await page.getByRole("button", { name: "Remove row", exact: true }).click();
  await expect(email.getByText("AeroRun Sneakers")).toHaveCount(0);
  await expect(email.getByText("Rate", { exact: true })).toHaveCount(3);
  // The first row has no line above it.
  const cell = email.locator("tr", { hasText: "Happy Mug" }).last().locator("td").first();
  await expect(cell).toHaveCSS("border-top-width", "0px");
  await page.getByRole("button", { name: "Undo remove row" }).click();
  await expect.poll(() => readDownload(page)).toBe(original);
});

test("a card beside others can be moved, duplicated and removed", async ({ page }) => {
  await openEditor(page, "shopping-deals");
  const email = page.frameLocator("#template-frame");
  const original = await readDownload(page);
  const names = email.locator(".offer-column h3");
  const action = (name) =>
    page.getByRole("group", { name: "Card", exact: true }).getByRole("button", { name });

  await names.getByText("Puma").click();
  await expect(email.locator("[data-edit-section]")).toHaveText(/^\s*25% OFF\s+Puma\s+\$35\s*$/);
  await expect(action("Move down")).toHaveCount(0);
  await action("Move left").click();
  await expect(names).toHaveText(["Puma", "Nike K-5000", "Adidas", "Nike"]);
  await expect(page.getByText("Card moved left.", { exact: true })).toBeVisible();
  await expect(action("Move left")).toHaveAttribute("aria-disabled", "true");
  await action("Move right").click();
  await action("Duplicate").click();
  await expect(names).toHaveText(["Nike K-5000", "Puma", "Puma", "Adidas", "Nike"]);
  await expect(email.locator(".offer-column")).toHaveCount(6);
  await action("Remove card").click();
  await expect.poll(() => readDownload(page)).toBe(original);

  await names.getByText("Puma").click();
  await action("Remove card").click();
  await expect(names).toHaveText(["Nike K-5000", "Adidas", "Nike"]);

  // Other sections have the usual arrows.
  await email.getByText("SPECIAL OFFERS").click();
  await expect(page.getByText("To change one card, click that card.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Move up", exact: true })).toBeVisible();
});

test("removing the banner of Shopping Deals leaves its offers", async ({ page }) => {
  await openEditor(page, "shopping-deals");
  const email = page.frameLocator("#template-frame");
  await email.getByText("40%", { exact: true }).click();
  await page.getByRole("button", { name: "Remove section", exact: true }).click();
  await expect(email.getByText("40%", { exact: true })).toHaveCount(0);
  await expect(email.getByText("SHOP NOW", { exact: true })).toBeVisible();
  await expect(email.locator(".offer-column")).toHaveCount(4);
});

test("the heading of a list selects the whole block", async ({ page }) => {
  await openEditor(page, "webinar-invitation");
  const email = page.frameLocator("#template-frame");
  await email.getByText("Speakers").click();
  const section = page.getByRole("group", { name: "Section", exact: true });
  await expect(section.getByRole("button")).toHaveText([/Move up/, /Move down/, /Remove/]);
  const hint = page.getByText("This is the whole section.");
  await expect(hint).toBeVisible();

  await email.getByText("Maya Chen").click();
  await expect(hint).toBeHidden();
  const row = page.getByRole("group", { name: "Row", exact: true });
  await expect(row.getByRole("button", { name: "Duplicate" })).toBeVisible();
  await row.getByRole("button", { name: "Remove row" }).click();
  await email.getByText("Daniel Okafor").click();
  await expect(page.getByText("The only row left can't be removed.")).toBeVisible();
  await expect(row.getByRole("button", { name: "Remove row" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );

  await email.getByText("Speakers").click();
  await section.getByRole("button", { name: "Remove section" }).click();
  await expect(email.getByText("Daniel Okafor")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo remove section" })).toBeVisible();
});

test("section buttons work from the keyboard and stop at the ends", async ({
  page,
}) => {
  await openEditor(page, "order-cancelled");
  const email = page.frameLocator("#template-frame");
  await email.getByText("#6200600").click();
  const up = page.getByRole("button", { name: "Move up" });
  await expect(up).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Move down" }).press("Enter");
  await expect(up).toHaveAttribute("aria-disabled", "false");
  await up.press("Enter");
  await expect(up).toBeFocused();
  await expect(page.locator("#change-summary")).toContainText("No changes");

  await page.getByRole("button", { name: "Remove section", exact: true }).press("Enter");
  await expect(email.getByText("#6200600")).toHaveCount(0);
  const undo = page.getByRole("button", { name: "Undo remove section" });
  await expect(undo).toBeFocused();
  await undo.press("Enter");
  await expect(email.getByText("#6200600")).toHaveCount(1);
});

test("one undo steps back through every change, whatever is selected", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const summary = page.locator("#change-summary");
  const undo = summary.getByRole("button", { name: /^Undo/ });
  const text = page.getByLabel("Text", { exact: true });
  const states = [];
  const save = async () => {
    // The download follows the last change after a short delay.
    await page.waitForTimeout(300);
    states.push(await readDownload(page));
  };

  await save();
  await email.getByText("Signups", { exact: true }).click();
  await text.fill("New people");
  await save();
  await page.getByLabel("Text color hex value").fill("#aa0000");
  await save();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await save();
  await text.fill("In the copy");
  await save();
  await page.getByRole("button", { name: "Move down" }).click();
  await save();
  await openBrand(page);
  await page.getByLabel("Brand color hex value").fill("#123456");
  await save();
  await email.getByText("In the copy").click();
  await page.getByRole("button", { name: "Remove section", exact: true }).click();
  await save();
  await page.locator("#preview-stage").click({ position: { x: 4, y: 200 } });

  const names = [
    "remove section",
    "brand color change",
    "move section",
    "text change",
    "duplicate section",
    "text color change",
    "text change",
  ];
  const place = await undo.boundingBox();
  for (const name of names) {
    states.pop();
    await expect(undo).toHaveAccessibleName(`Undo ${name}`);
    await expect(page.locator("#change-status")).toContainText(describeStep({ name }));
    expect(await undo.boundingBox()).toEqual(place);
    await undo.click();
    // The panel shows what was undone.
    if (name === "brand color change") {
      await expect(page.getByLabel("Brand color hex value")).toBeVisible();
    } else await expect(page.locator("#panel-title")).toHaveText("Paragraph");
    await expect.poll(() => readDownload(page)).toBe(states.at(-1));
  }
  // It stays in its place, so one more click hits nothing else.
  await expect(undo).toBeDisabled();
  expect(await undo.boundingBox()).toEqual(place);
  await expect(email.locator("[data-edit-selected]")).toHaveText("Signups");
});

test("Ctrl+Z undoes from a field and from the email", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await openHeading(page);
  const email = page.frameLocator("#template-frame");
  const heading = email.locator("h1");
  const text = page.getByLabel("Text", { exact: true });
  const color = page.getByLabel("Text color hex value");

  await text.fill("Hello");
  await color.fill("#aa0000");
  await color.press("ControlOrMeta+z");
  await expect(color).toHaveValue("#14181f");
  await expect(color).toBeFocused();
  await expect(text).toHaveText("Hello");

  await text.press("Escape");
  await expect(heading).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(heading).toHaveText("8,420 visitors, up 12%");
  await expect(heading).toBeFocused();
  await expect(page.locator("#undo")).toBeDisabled();
});

test("Ctrl+Z in a cleared color field puts back only the color", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await openHeading(page);
  const text = page.getByLabel("Text", { exact: true });
  const heading = page.frameLocator("#template-frame").locator("h1");
  const undo = page.getByRole("button", { name: "Undo text change" });
  await text.fill("Hello");

  for (const label of ["Text color hex value", "Brand color hex value"]) {
    if (label.startsWith("Brand")) await openBrand(page);
    const color = page.getByLabel(label);
    const value = await color.inputValue();
    await color.press("ControlOrMeta+a");
    await color.press("Backspace");
    await expect(color).toHaveValue("");
    await color.press("ControlOrMeta+z");
    await expect(color).toHaveValue(value);
    await expect(heading).toHaveText("Hello");
    await expect(undo).toBeVisible();
  }
});

test("pressing Enter again after the last Undo downloads nothing", async ({ page }) => {
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await openEditor(page, "weekly-report");
  await openHeading(page);
  await page.getByLabel("Text", { exact: true }).fill("Hello");
  await page.getByRole("button", { name: "Undo text change" }).press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator("#undo")).toBeFocused();
  await expect(page.locator("#undo")).toBeDisabled();

  // Redo and the next step come after it, and a download that is asked for still starts.
  await page.keyboard.press("Tab");
  await expect(page.locator("#redo")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#next-step")).toBeFocused();
  expect(downloads).toBe(0);
  await openStep(page, "get");
  await page.getByRole("link", { name: "Download HTML" }).focus();
  await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(downloads).toBe(1);
});

test("the blue button leads through every step, and ends at the download", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const next = page.locator("#next-step");
  const download = page.locator("#download-link");
  const open = page.locator(".step.is-open .step-name");
  await expect(open).toHaveText("Your brand");
  for (const name of ["Edit the email", "Links", "Phone and dark mode", "Get HTML"]) {
    await expect(download).toBeHidden();
    await expect(next).toHaveText(`Next: ${name}`);
    await next.press("Enter");
    await expect(open).toHaveText(name);
    await expect(page.locator(".step.is-open .step-head")).toBeFocused();
  }
  await expect(next).toBeHidden();
  await expect(download).toBeInViewport({ ratio: 1 });

  // Any step can be opened, and the button goes on from there.
  await page.getByRole("button", { name: /^Edit the email/ }).click();
  await expect(next).toHaveText("Next: Links");
  await expect(page.locator(".step.is-open")).toHaveCount(1);
});

test("a double-click on the blue button goes one step, and downloads nothing", async ({ page }) => {
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await openEditor(page, "weekly-report");
  const open = page.locator(".step.is-open .step-name");
  await page.locator("#next-step").dblclick();
  await expect(open).toHaveText("Edit the email");
  await openStep(page, "view");
  // The guard against a second click ends after a moment.
  await page.waitForTimeout(600);
  await page.locator("#next-step").dblclick();
  await expect(open).toHaveText("Get HTML");
  await page.waitForTimeout(300);
  expect(downloads).toBe(0);
});

test("each step says what is in it and what is left", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const status = (id) => page.locator(`#step-${id} .step-status`);
  await expect(status("brand")).toHaveText("");
  await expect(status("edit")).toHaveText("");
  await expect(status("links")).toHaveText(/^\d+ to add$/);

  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  await openHeading(page);
  // The email would go out with the logo of the template.
  await expect(status("brand")).toHaveText("Logo to add");
  await openStep(page, "get");
  await expect(page.locator("#logo-check")).toContainText("The logo still says Acme");
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(page.getByPlaceholder("Paste your logo's link")).toBeFocused();
  await page.keyboard.type("https://lumen.example/logo.png");
  await openHeading(page);
  await expect(status("brand")).toHaveText("Lumen");
  await page.getByLabel("Text", { exact: true }).fill("A good week");
  await expect(status("edit")).toHaveText("");
  await openStep(page, "view");
  await expect(status("edit")).toHaveText("1 edit");
  await openStep(page, "get");
  await expect(status("view")).toHaveText("");

  await page.locator("#undo").click();
  await resetAll(page);
  await openStep(page, "get");
  await expect(status("edit")).toHaveText("");
  await expect(status("brand")).toHaveText("Add yours");
});

test("an email without links to add skips that step", async ({ page }) => {
  await openEditor(page, "supabase-confirm-signup");
  await openStep(page, "edit");
  await expect(page.locator("#step-links")).toBeHidden();
  await expect(page.locator("#next-step")).toHaveText("Next: Phone and dark mode");
  await openStep(page, "get");
  await expect(page.locator("#link-check")).toBeHidden();
});

test("the copy buttons ignore a press while they say that they copied", async ({ page }) => {
  await page.addInitScript(() => {
    window.copies = 0;
    navigator.clipboard.writeText = async () => {
      window.copies += 1;
    };
  });
  await openEditor(page, "weekly-report");
  const button = page.locator("#copy-html");
  await copyHtml(page);
  await expect(button).toHaveText("Copied");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.copies)).toBe(1);
  await expect(button).toHaveText("Copy HTML");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button).toHaveText("Copied");
  expect(await page.evaluate(() => window.copies)).toBe(2);
});

test("removing sections one after another by keyboard keeps the place", async ({
  page,
}) => {
  await openEditor(page, "reengagement");
  const email = page.frameLocator("#template-frame");
  const focused = email.locator("[tabindex]:focus");
  await email.locator("p[tabindex]", { hasText: "We miss you" }).focus();
  // The line below the second section goes with it.
  for (const next of ["New Features", "What's new"]) {
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Remove section", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(focused).toContainText(next);
  }
});

test("Escape after a removal shows where the focus is, also after a click", async ({ page }) => {
  await openEditor(page, "order-cancelled");
  const email = page.frameLocator("#template-frame");
  await email.locator("h1").click();
  await page.getByRole("button", { name: "Remove section", exact: true }).press("Enter");
  // Before the redraw, which has to keep the ring, and after it.
  await page.keyboard.press("Escape");
  await expect(email.locator("h1")).toHaveCount(0);
  await expect(email.locator("[tabindex]:focus-visible")).toHaveCount(1);

  await email.getByText("#6200600").click();
  await page.getByRole("button", { name: "Remove section", exact: true }).press("Enter");
  await expect(email.getByText("#6200600")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(email.locator("[tabindex]:focus-visible")).toHaveCount(1);
});

test("a held key presses a section button once", async ({ page }) => {
  await openEditor(page, "order-cancelled");
  const headings = page.frameLocator("#template-frame").locator("h1");
  await headings.click();
  await page.getByRole("button", { name: "Remove section", exact: true }).focus();
  for (let press = 0; press < 4; press += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(headings).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo remove section" })).toBeFocused();
});

test("a key released on an element opens it only when it was pressed there", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const heading = page.frameLocator("#template-frame").locator("h1[tabindex]");
  await heading.focus();
  const text = page.getByLabel("Text", { exact: true });
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();

  // Escape goes back to the email while Space is still held down.
  await page.keyboard.down("Space");
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await expect(heading).toBeFocused();

  // Escape also cancels a press that started in the email.
  await page.keyboard.down("Space");
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await expect(heading).toBeFocused();
});

test("Tab follows the order of the page, also through a duplicate", async ({ page }) => {
  await openEditor(page, "order-cancelled");
  const email = page.frameLocator("#template-frame");
  await email.getByRole("heading", { name: "Order cancelled" }).click();
  const id = await email.locator("[data-edit-selected]").getAttribute("data-edit-id");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await page.getByRole("button", { name: "Move down" }).click();
  const headings = email.getByRole("heading", { name: "Order cancelled" });
  await expect(headings).toHaveCount(2);
  await expect(email.locator("[data-edit-selected]")).toHaveAttribute("data-edit-id", `${id}~1`);
  await expect
    .poll(async () => {
      const stops = await readTabStops(email);
      return stops.indexOf(`${id}~1`) - stops.indexOf(id);
    })
    .toBeGreaterThan(2);

  const stops = await readTabStops(email);
  await email.locator(`[data-edit-id="${stops[0]}"]`).focus();
  const reached = [];
  for (const _ of stops) {
    reached.push(await email.locator(":focus").getAttribute("data-edit-id"));
    await page.keyboard.press("Tab");
  }
  expect(reached).toEqual(stops);
  await headings.last().focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Again");
  await expect(email.getByRole("heading", { name: "Again" })).toHaveCount(1);
  await expect(headings).toHaveCount(1);
});

test("Escape returns to the email after a duplicate or a removal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "order-cancelled");
  const email = page.frameLocator("#template-frame");
  const heading = email.locator("h1[tabindex]");
  const toggle = page.getByRole("button", { name: "Edit this email" });
  const id = Number(await heading.getAttribute("data-edit-id"));

  await heading.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Duplicate" }).focus();
  // Both keys come before the email is redrawn.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(heading).toHaveCount(2);
  await expect(heading.last()).toBeFocused();

  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Remove section", exact: true }).press("Enter");
  await expect(heading).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(toggle).toBeVisible();
  // The first Tab stop below the removed section.
  await expect(email.locator(`[data-edit-id="${id + 2}"] :focus`)).toHaveCount(1);

  // A duplicate can be removed before it is drawn.
  await heading.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Duplicate" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCount(1);
});

test("a section keeps its place when the brand color changes", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  await email.getByText("Open dashboard").click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await page.getByLabel("Background hex value").fill("#aa0000");
  await openBrand(page);
  await page.getByLabel("Brand color hex value").fill("#123456");
  const buttons = email.getByText("Open dashboard");
  await expect(buttons).toHaveCount(2);
  const colorOf = (index) => expect(buttons.nth(index).locator("xpath=.."));
  await colorOf(0).toHaveCSS("background-color", "rgb(18, 52, 86)");
  await colorOf(1).toHaveCSS("background-color", "rgb(170, 0, 0)");
});

test("the line above a duplicated section can be edited on its own", async ({ page }) => {
  await openEditor(page, "reengagement");
  const email = page.frameLocator("#template-frame");
  const color = page.getByLabel("Background hex value");
  const line = email.locator("[data-edit-id='81']");
  const copy = email.locator("[data-edit-id='81~1']");

  await line.click();
  await color.fill("#ff0000");
  await email.getByText("Exclusive welcome-back offer", { exact: true }).click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(copy).toHaveCSS("background-color", "rgb(255, 0, 0)");
  await copy.click();
  await color.fill("#0000ff");
  await expect(copy).toHaveCSS("background-color", "rgb(0, 0, 255)");
  await expect(line).toHaveCSS("background-color", "rgb(255, 0, 0)");
});

test("the inbox preview keeps its text while something else is selected", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const field = page.getByLabel("Inbox preview", { exact: true });
  await openInbox(page);
  await expect(field).toHaveValue(/^312 signups, .* need a look\.$/);
  await field.fill("450 signups\nthis week");
  await expect(page.locator("#change-summary")).toContainText("1 change included");

  await page.frameLocator("#template-frame").getByText("Top pages").click();
  await expect(field).toBeHidden();
  await openInbox(page);
  await expect(field).toHaveValue(/^450 signups/);
  await expect
    .poll(() => readDownload(page))
    .toMatch(/>\s*450 signups this week\s*&zwnj;&nbsp;/);
  expect(await readDownload(page)).not.toContain("312 signups");

  await page.getByRole("button", { name: "Reset inbox preview" }).click();
  await expect(field).toHaveValue(/^312 signups/);
  await expect(page.locator("#change-summary")).toContainText("No changes");
});

test("a new company name changes the whole email, and clearing it brings back the old one", async ({
  page,
}) => {
  await openEditor(page, "referral");
  const email = page.frameLocator("#template-frame");
  const name = page.getByLabel("Company name", { exact: true });
  const reset = page.getByRole("button", { name: "Reset company name" });
  const note = page.locator("#company-name-note");
  await expect(name).toHaveValue("Acme");
  await expect(note).toHaveText("Used in 4 places in this email.");
  await expect(reset).toBeHidden();

  await name.fill("Lumen");
  await expect(note).toHaveText(
    "Changed in 4 places. The logo and web addresses still say Acme.",
  );
  await expect(email.getByText("Know someone who'd like Lumen?")).toBeVisible();
  await expect(email.getByText("© 2026 Lumen Inc.")).toBeVisible();
  await expect(page.locator("#change-status")).toContainText("Company name changed");
  await expect.poll(() => readDownload(page)).toContain("using%20Lumen%20and");

  await reloadEditor(page);
  await openBrand(page);
  await expect(name).toHaveValue("Lumen");
  await expect(email.getByText("© 2026 Lumen Inc.")).toBeVisible();

  await name.fill("");
  await expect(note).toHaveText("While this is empty, the email says Acme.");
  await expect(name).toHaveAttribute("placeholder", "Acme");
  await expect(email.getByText("© 2026 Acme Inc.")).toBeVisible();
  await name.blur();
  await expect(name).toHaveValue("Acme");
  await expect(note).toHaveText("Used in 4 places in this email.");

  await page.locator("#undo").click();
  await expect(name).toHaveValue("Lumen");
  await reset.click();
  await expect(name).toHaveValue("Acme");
  await expect(email.getByText("© 2026 Acme Inc.")).toBeVisible();
  await page.locator("#undo").click();
  await resetAll(page);
  await expect(name).toHaveValue("Acme");
  await expect(page.locator("#change-summary")).toContainText("No changes");
});

// The page used to stop on a hyphen, which left saves like this one behind.
test("a name with a hyphen works, and a save that has one opens with its edits", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = page.frameLocator("#template-frame");
  const name = page.getByLabel("Company name", { exact: true });
  const text = page.getByLabel("Text", { exact: true });
  const html = readFileSync(new URL("../templates/year-in-review.html", import.meta.url), "utf8");
  await openEditor(page, "year-in-review");
  await expect(name).toHaveValue("Milepost");
  await openHeading(page);
  await text.fill("A good year");
  await page.evaluate((file) => {
    const key = "email-templates:edits:year-in-review";
    const saved = JSON.parse(localStorage.getItem(key));
    saved.name = { from: "Milepost", to: "T-Mobile" };
    localStorage.setItem(key, JSON.stringify({ ...saved, html: file }));
  }, html);
  await reloadEditor(page);
  await expect(name).toHaveValue("T-Mobile");
  await expect(email.getByRole("heading", { name: "A good year" })).toBeVisible();
  await expect(email.getByText("T-Mobile, 240 Harbor Way")).toBeVisible();

  await openHeading(page);
  await text.fill("A great year");
  await expect(email.getByRole("heading", { name: "A great year" })).toBeVisible();
  await openBrand(page);
  await name.selectText();
  await page.keyboard.type("Coca-Cola");
  await expect(email.getByText("Coca-Cola, 240 Harbor Way")).toBeVisible();
  await resetAll(page);
  await expect(name).toHaveValue("Milepost");
  await expect(email.getByText("Milepost, 240 Harbor Way")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a header renamed by hand follows the company name after that", async ({ page }) => {
  await openEditor(page, "year-in-review");
  const email = page.frameLocator("#template-frame");
  const name = page.getByLabel("Company name", { exact: true });
  await email.getByText("Milepost", { exact: true }).click();
  await page.getByLabel("Text", { exact: true }).fill("Lumen");
  await openBrand(page);
  await name.selectText();
  await page.keyboard.type("Lumen");
  await name.blur();
  await name.selectText();
  await page.keyboard.type("Nova");
  await expect(page.locator("#company-name-note")).toHaveText("Changed in 2 places.");
  await expect(email.getByText("Nova", { exact: true })).toBeVisible();
  await expect(email.getByText("Nova, 240 Harbor Way")).toBeVisible();
});

test("a heading with the new name follows it, and a link with the name stays", async ({ page }) => {
  await openEditor(page, "account-billing-update");
  const email = page.frameLocator("#template-frame");
  const name = page.getByLabel("Company name", { exact: true });
  const text = page.getByLabel("Text", { exact: true });
  await openHeading(page);
  await text.fill("Welcome to example.com");
  await email.getByText("copy and paste this link").click();
  await text.fill("Copy this link: https://example.com/billing");
  await openBrand(page);
  await name.fill("example.com");
  await name.blur();
  await name.fill("Blue Sky");
  await expect(email.getByText("Welcome to Blue Sky")).toBeVisible();
  await expect(email.getByText("Copy this link: https://example.com/billing")).toBeVisible();
});

test("Ctrl+Z in a cleared company name puts back only the name", async ({ page }) => {
  await openEditor(page, "year-in-review");
  const text = page.getByLabel("Text", { exact: true });
  await openHeading(page);
  await text.fill("A good year");
  await openBrand(page);
  const name = page.getByLabel("Company name", { exact: true });
  await name.selectText();
  await page.keyboard.press("Delete");
  await expect(name).toHaveValue("");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(name).toHaveValue("Milepost");
  const heading = page.frameLocator("#template-frame").locator("h1").first();
  await expect(heading).toHaveText("A good year");
});

test("clicking the name in the email leads to the field that changes it everywhere", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page, "year-in-review");
  const email = page.frameLocator("#template-frame");
  const name = page.getByLabel("Company name", { exact: true });
  const note = page.locator(".name-note");
  await email.getByText("Maya, you ran").click();
  await expect(note).toHaveCount(0);
  await email.getByText("Milepost", { exact: true }).click();
  await expect(note).toHaveText("To change Milepost everywhere, use Company name");
  // It stays when the name was changed here first.
  await page.getByLabel("Text", { exact: true }).fill("Lumen");
  await expect(page.locator("#company-name-note")).toHaveText("Used in 1 place in this email.");
  await note.getByRole("button", { name: "Company name" }).click();
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
  await page.keyboard.type("Lumen");
  await expect(page.locator("#company-name-note")).toHaveText("Changed in 2 places.");
  await expect(email.getByText("Lumen, 240 Harbor Way")).toBeVisible();
  await expectChanges(page, 1);
});

test("the note says when no company name is left to change", async ({ page }) => {
  await openEditor(page, "better-auth-magic-link");
  const name = page.getByLabel("Company name", { exact: true });
  const note = page.locator("#company-name-note");
  await expect(note).toHaveText("Used in 1 place in this email.");
  await page.frameLocator("#template-frame").getByText("ACME", { exact: true }).click();
  await page.getByLabel("Text", { exact: true }).fill("Orbit");
  await expect(note).toHaveText("The email has no company name left to change.");
  await openBrand(page);
  await name.fill("");
  await expect(note).toHaveText("The email has no company name left to change.");
  await name.fill("Lumen");
  await expect(note).toHaveText("The email has no company name left to change.");
});

test("an email without a company name has no field for it", async ({ page }) => {
  await openEditor(page, "abandoned-cart");
  await expect(page.locator("#email-logo")).toBeVisible();
  await expect(page.getByLabel("Company name", { exact: true })).toBeHidden();
});

test("download and copy stay in reach on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openEditor(page, "better-auth-change-email");
  await page
    .frameLocator("#template-frame")
    .getByText("Confirm change", { exact: true })
    .click();
  await expect(page.locator("#panel-title")).toBeInViewport({ ratio: 1 });

  await openStep(page, "get");
  for (const id of ["copy-html", "copy-text", "download-link"]) {
    await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
  }
});

test("the section buttons stay in view on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "weekly-report");
  await page.frameLocator("#template-frame").locator("h1").click();
  const buttons = page.locator("#section-buttons");
  const text = page.getByLabel("Text", { exact: true });
  await expect(buttons).toBeInViewport({ ratio: 1 });
  // They sit over the fields, so being in the viewport is not enough.
  const field = await text.boundingBox();
  const controls = await page.locator("#section-controls").boundingBox();
  expect(field.y + field.height).toBeLessThanOrEqual(controls.y);

  // The summary of changes and the message take some of the panel's height.
  await page.getByRole("button", { name: "Move down" }).click();
  await expect(page.getByText("Section moved down.")).toBeVisible();
  await expect(buttons).toBeInViewport({ ratio: 1 });

  await page.locator("#rail-body").evaluate((body) => (body.scrollTop = 0));
  await expect(buttons).toBeInViewport({ ratio: 1 });
});

test("on a phone the panel stays closed until something is edited", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "weekly-report");
  const brand = page.getByLabel("Brand color hex value");
  await expect(brand).toBeHidden();

  await page.getByRole("button", { name: "Edit this email" }).click();
  await expect(page.locator("#step-brand .step-head")).toBeInViewport({ ratio: 1 });
  await expect(brand).toBeVisible();
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(brand).toBeHidden();

  // Just above the closed panel, where the open one would cover it. The logo can
  // still push it down a little until it has loaded.
  await expect.poll(() => readFrameState(page)).toBe("complete");
  const text = page.frameLocator("#template-frame").getByText("Top pages");
  await text.scrollIntoViewIfNeeded();
  await page.locator("#preview-stage").evaluate((stage) => {
    const frame = stage.querySelector("iframe");
    const scale = frame.getBoundingClientRect().height / frame.offsetHeight;
    const target = [...frame.contentDocument.querySelectorAll("*")].find(
      (element) => !element.children.length && element.textContent.trim() === "Top pages",
    );
    const top = frame.getBoundingClientRect().top + target.getBoundingClientRect().top * scale;
    stage.scrollTop += top - stage.getBoundingClientRect().bottom + 40;
  });
  await text.click();
  await expect(page.getByLabel("Text", { exact: true })).toHaveText("Top pages");
  await expect(text).toBeInViewport({ ratio: 1 });
});

test("a bar follows its number while someone types, and after an undo", async ({ page }) => {
  await openEditor(page, "year-in-review");
  const email = page.frameLocator("#template-frame");
  const bars = email.locator('td[height="30"][bgcolor]');
  const text = page.getByLabel("Text", { exact: true });
  const note = page.locator("#element-fields .field-note").first();
  const shareOf = async (bar) => {
    const [width, full] = await bar.evaluate((cell) => [
      cell.offsetWidth,
      cell.closest("table").offsetWidth,
    ]);
    return Math.round((width / full) * 100);
  };

  await email.getByText("640 miles").click();
  await expect(note).toHaveText("The bars resize to match the numbers.");
  await text.fill("1,624 miles");
  await expect.poll(() => shareOf(bars.nth(0))).toBe(50);
  await expect.poll(() => shareOf(bars.nth(1))).toBe(100);
  await expect.poll(() => readDownload(page)).toContain('<td width="50%" height="30"');

  await text.fill("A good year");
  await expect(note).toHaveText(
    "There is no number here, so the bar goes by “640 miles” from the sample.",
  );
  await expect.poll(() => shareOf(bars.nth(1))).toBe(79);

  await resetAll(page);
  await expect.poll(() => shareOf(bars.nth(0))).toBe(100);
  await bars.nth(1).click();
  await expect(page.locator("#panel-title")).toHaveText("Bar");
  await expect(note).toHaveText("Its length follows “640 miles” in the email.");
});

test("a bar without a visible number has it as its description", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const email = page.frameLocator("#template-frame");
  const bar = email.getByRole("img", { name: /^last week/ }).first();
  await bar.click();
  const description = page.getByLabel("Description", { exact: true });
  await expect(description).toHaveValue("last week 1,090");
  await description.fill("last week 755");
  await expect.poll(() => bar.evaluate((cell) => cell.offsetHeight)).toBe(50);
  await expect(page.locator("#change-status")).toContainText("Description changed");
});

// The address of a link in a sentence. A button has just a "Link".
const linkOn = (page, words) => page.getByLabel(`Link on “${words}”`, { exact: true });

test("the links step lists every link until all have an address", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "year-in-review");
  const status = page.locator("#step-links .step-status");
  const selected = page.frameLocator("#template-frame").locator("[data-edit-selected]");
  const rows = page.locator("#link-rows .link-row");
  const link = (name) => page.locator("#link-rows").getByLabel(name, { exact: true });
  await expect(status).toHaveText("3 to add");
  await openStep(page, "links");
  await expect(rows).toHaveText([/^Set my 2027 goal/, /^Email settings/, /^Unsubscribe/]);

  // The email shows which one it is.
  await expect(link("Set my 2027 goal")).toBeFocused();
  await expect(selected).toHaveText("Set my 2027 goal");
  await page.keyboard.type("milepost.example/goal");
  // Nothing is said about an address that is only half typed.
  await expect(page.locator("#link-rows .customize-error:visible")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("2 to add");
  await expect(link("Set my 2027 goal")).toHaveValue("https://milepost.example/goal");
  await expect(link("Email settings")).toBeFocused();
  await expect(selected).toHaveText("Email settings");

  await link("Unsubscribe").fill("ask me later");
  await link("Unsubscribe").press("Tab");
  await expect(link("Unsubscribe")).toHaveValue("ask me later");
  await expect(page.getByText("This isn't a web address.")).toBeVisible();
  await expect(status).toHaveText("2 to add");
  await link("Unsubscribe").fill("hello@milepost.example");
  await link("Unsubscribe").press("Enter");
  await expect(link("Unsubscribe")).toHaveValue("mailto:hello@milepost.example");
  await expect(page.locator("#next-step")).toBeFocused();
  await expect(page.locator("#step-links")).toHaveClass(/is-open/);
  await expect(status).toHaveText("1 to add");
  await expect(selected).toHaveCount(0);

  await link("Email settings").fill("{% manage_preferences_link %}");
  await link("Email settings").press("Tab");
  await expect(link("Email settings")).toHaveValue("{% manage_preferences_link %}");
  await expect(status).toHaveText("All added");
  await expect(page.locator("#step-links .step-status")).toHaveText("All added");
  await expect(rows).toHaveCount(3);
  await expect.poll(() => readDownload(page)).not.toContain('href="#"');

  await page.locator("#undo").click();
  await expect(link("Email settings")).toHaveValue("");
  await expect(status).toHaveText("1 to add");
  await link("Unsubscribe").fill("");
  await expect(status).toHaveText("2 to add");
  await resetAll(page);
  await expect(link("Set my 2027 goal")).toHaveValue("");
  await expect(status).toHaveText("3 to add");
});

test("the last step says how many links are left, and leads to them", async ({ page }) => {
  await openEditor(page, "year-in-review");
  await openStep(page, "get");
  await expect(page.locator("#link-check")).toContainText("3 links need an address");
  // Links that the email tool fills in stay empty, so this stops nobody.
  await expect(page.locator("#download-link")).toBeVisible();
  await page.getByRole("button", { name: "Add them" }).click();
  await expect(page.locator("#link-rows input").first()).toBeFocused();
});

test("a link that was added in the list can be changed in the email, and back", async ({ page }) => {
  await openEditor(page, "year-in-review");
  await openStep(page, "links");
  await page.keyboard.type("https://milepost.example/goal");
  await page.frameLocator("#template-frame").getByText("Set my 2027 goal").click();
  const link = page.getByLabel("Link", { exact: true });
  await expect(link).toHaveValue("https://milepost.example/goal");
  await link.fill("https://milepost.example/2027");
  await openStep(page, "links");
  await expect(page.locator("#link-rows input").first()).toHaveValue("https://milepost.example/2027");
  await expect(page.locator("#link-rows input").nth(1)).toBeFocused();
});

test("a section turns red in the email before it is removed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "order-delivered");
  const email = page.frameLocator("#template-frame");
  const red = email.locator("#edit-removal");
  const remove = page.getByRole("button", { name: "Remove section", exact: true });
  await email.locator("h1").click();
  await expect(red).toHaveCount(0);

  await remove.hover();
  const section = await email.locator("[data-edit-section]").boundingBox();
  const cover = await red.boundingBox();
  for (const side of ["x", "y", "width", "height"]) {
    expect(cover[side], side).toBeCloseTo(section[side], 0);
  }
  await page.getByRole("button", { name: "Duplicate" }).hover();
  await expect(red).toHaveCount(0);

  await page.getByRole("button", { name: "Duplicate" }).focus();
  await page.keyboard.press("Tab");
  await expect(remove).toBeFocused();
  await expect(red).toHaveCount(1);
  await page.keyboard.press("Shift+Tab");
  await expect(red).toHaveCount(0);

  await remove.click();
  await expect(email.locator("h1")).toHaveCount(0);
  await expect(red).toHaveCount(0);
  // The pointer is still where the button was.
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await expect(email.locator("h1")).toHaveCount(1);
  expect(await readDownload(page)).not.toContain("edit-removal");
});

test("the last row of a list does not turn red, since it can't be removed", async ({ page }) => {
  await openEditor(page, "webinar-invitation");
  const email = page.frameLocator("#template-frame");
  const remove = page.getByRole("button", { name: "Remove row", exact: true });
  await email.getByText("Maya Chen").click();
  await remove.click();
  await email.getByText("Daniel Okafor").click();
  await remove.hover();
  await expect(email.locator("#edit-removal")).toHaveCount(0);
});

test("the panel is wide, and gives way before the email gets smaller", async ({ page }) => {
  await openEditor(page, "policy-update");
  const panel = page.locator("#customize-panel");
  const scaler = page.locator("#frame-shell");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(async () => (await panel.boundingBox()).width).toBe(360);
  const { width } = await scaler.boundingBox();
  await page.frameLocator("#template-frame").locator("h1").click();
  for (const [size, wanted] of [[1024, 360], [1000, 340], [961, 301]]) {
    await page.setViewportSize({ width: size, height: 900 });
    await expect.poll(async () => (await panel.boundingBox()).width).toBe(wanted);
    expect((await scaler.boundingBox()).width, `email at ${size}`).toBe(width);
    const cut = await page.locator("#section-buttons").evaluate((row) =>
      row.scrollWidth > row.clientWidth ||
      [...row.children].some((button) => button.scrollWidth > button.clientWidth),
    );
    expect(cut, `buttons at ${size}`).toBe(false);
  }
});

test("two colors share a row, and a box about one of them has the full width", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await openEditor(page, "policy-update");
  await page.frameLocator("#template-frame").getByText("Using Acme after").click();
  const boxOf = (name) => page.getByLabel(`${name} hex value`).boundingBox();
  const [background, text, bold, link] = [
    await boxOf("Background"),
    await boxOf("Text color"),
    await boxOf("Bold color"),
    await boxOf("Link color"),
  ];
  expect(text.y).toBe(background.y);
  expect(link.y).toBe(bold.y);
  expect(link.x).toBe(text.x);
  await expect(page.getByRole("button", { name: "Remove section" })).toBeInViewport({ ratio: 1 });

  await page.getByLabel("Link color hex value").fill("#eeeeee");
  const note = page.locator("#element-fields .read-note:visible");
  await expect(note).toContainText("This text is hard to read here.");
  const noteBox = await note.boundingBox();
  const field = await page.getByRole("textbox", { name: "Text", exact: true }).boundingBox();
  expect(noteBox.width).toBeGreaterThan(field.width);
  // The color stays where it is typed.
  expect(await boxOf("Link color")).toEqual(link);

  await page.setViewportSize({ width: 390, height: 844 });
  expect((await boxOf("Text color")).y).toBeGreaterThan((await boxOf("Background")).y);
});

test("a click right after a half-typed color is not lost", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openEditor(page, "policy-update");
  const dates = page.frameLocator("#template-frame").getByText("Effective Dec 15, 2026");
  const color = page.getByLabel("Text color hex value");
  await dates.click();
  await color.fill("#ee");
  await expect(page.locator("#element-fields .customize-error:visible")).toContainText("Enter a 6-digit hex color");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(dates).toHaveCount(2);
  await color.fill("#ee");
  await page.locator("#panel-title").click();
  await expect(color).toHaveValue("#6b7280");
  await expect(page.locator("#element-fields .customize-error:visible")).toHaveCount(0);
});

test("the changes, what is said about them, Undo and Redo fit on one line", async ({ page }) => {
  const box = (selector) => page.locator(selector).boundingBox();
  const expectOneLine = async (selectors, size) => {
    let right = 0;
    for (const selector of selectors) {
      const { x, width } = await box(selector);
      expect(x, `${selector} at ${size}`).toBeGreaterThanOrEqual(right);
      right = x + width;
    }
    expect(right).toBeLessThanOrEqual(size);
  };
  await openEditor(page, "policy-update");
  await page.getByLabel("Brand color hex value").fill("#123456");
  await expect(page.locator("#show-changes")).toContainText("1 change saved");
  await page.setViewportSize({ width: 961, height: 720 });
  await expectOneLine(["#show-changes", "#undo", "#redo"], 961);
  const bar = ["#rail-toggle-label", "#show-changes", "#undo", "#redo", "#rail-toggle .icon"];
  for (const width of [320, 368, 390, 412, 440]) {
    await page.setViewportSize({ width, height: 640 });
    await expectOneLine(bar, width);
  }

  await page.setViewportSize({ width: 961, height: 720 });
  await resetAll(page);
  await expect(page.locator("#last-change")).toHaveText("All changes reset");
  await expectOneLine(["#last-change", "#undo", "#redo"], 961);
});

test("one change can be reset from the list, and the others stay", async ({ page }) => {
  await openWithBrand(page, "replenishment-reminder");
  const email = page.frameLocator("#template-frame");
  const rows = page.locator("#change-rows > li");
  const row = (text) => rows.filter({ hasText: text });
  await page.getByRole("button", { name: "Use my brand" }).click();
  await expectChanges(page, 1);
  await email.locator("h1").click();
  await page.getByLabel("Text", { exact: true }).fill("Time to reorder?");
  await email.getByText("Oat milk, barista").click();
  await page.getByRole("button", { name: "Remove row" }).click();

  // Undo has nothing to go back to after a reload, and the list still has everything.
  await reloadEditor(page);
  await expect(page.locator("#undo")).toBeDisabled();
  await page.locator("#show-changes").click();
  await expectChanges(page, 3);
  await expect(rows).toHaveText([/^Your brand.*Lumen/, /^Time to reorder\?.*Was: Running low\?/, /^Oat milk.*Removed row/]);

  await row("Your brand").getByRole("button").click();
  await expectChanges(page, 2);
  await expect(row("Your brand")).toContainText("Removed from this email");
  await expect(row("Your brand").getByRole("button")).toHaveCount(0);
  await expect(email.getByText("ordered from Acme")).toBeVisible();
  await expect(email.locator("h1")).toHaveText("Time to reorder?");

  await row("Removed row").getByRole("button", { name: "Restore" }).click();
  await expect(email.getByText("Oat milk, barista")).toBeVisible();
  await expectChanges(page, 1);
  await page.getByRole("button", { name: "Undo restore row" }).click();
  await expect(email.getByText("Oat milk, barista")).toHaveCount(0);
  await expect(row("Removed row").getByRole("button")).toBeVisible();
  await expectChanges(page, 2);

  // The question about the brand would be odd for someone who just took it out.
  await openBrand(page);
  await expect(page.locator("#brand-offer")).toHaveClass(/is-line/);
  await page.locator("#show-changes").click();
  await expect(rows).toHaveCount(2);
  await page.locator("#reset-all").click();
  await expectChanges(page, 0);
  await expect(page.locator("#change-list")).toBeHidden();
  await expect(page.locator("#undo")).toBeFocused();
  await page.locator("#undo").click();
  await page.locator("#show-changes").click();
  await expect(rows).toHaveCount(2);
});

test("a second click in the list of changes takes back nothing else", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  await page.getByLabel("Brand color hex value").fill("#123456");
  await page.locator("#show-changes").click();
  await page.locator("#change-rows button").first().dblclick();
  await expectChanges(page, 1);
  await expect(page.locator("#change-rows > li")).toHaveCount(2);
});

test("the list of changes works by keyboard, and closes for what is clicked", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  await page.getByLabel("Brand color hex value").fill("#123456");
  await page.locator("#show-changes").press("Enter");
  await expect(page.locator("#change-title")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#close-changes")).toBeFocused();
  await page.keyboard.press("Tab");
  const reset = page.locator("#change-rows button");
  await expect(reset.first()).toBeFocused();
  await expect(reset.first()).toHaveAccessibleDescription("Company name Lumen");
  await page.keyboard.press("Enter");
  await expect(page.locator("#change-rows > li").first().locator(".change-text")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(reset.first()).toHaveAccessibleDescription("Brand color #123456");
  await expect(reset.first()).toBeFocused();

  await openHeading(page);
  await expect(page.locator("#panel-title")).toHaveText("Heading");
  await expect(page.locator("#change-list")).toBeHidden();
  await page.locator("#show-changes").click();
  await page.locator("#reset-all").press("Escape");
  await expect(page.locator("#change-list")).toBeHidden();
  await expect(page.locator("#show-changes")).toBeFocused();
});

test("one more click on Undo never hits what is beside it", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const brand = page.getByLabel("Brand color hex value");
  await brand.fill("#123456");
  await reloadEditor(page);
  await openBrand(page);
  await brand.fill("#654321");
  const undo = page.locator("#undo");
  const place = await undo.boundingBox();
  await undo.dblclick();
  await expect(undo).toBeDisabled();
  expect(await undo.boundingBox()).toEqual(place);
  await expect(brand).toHaveValue("#123456");
});

test("Reset shows only for the field that is in use", async ({ page }) => {
  await openEditor(page, "weekly-report");
  const name = page.getByLabel("Company name", { exact: true });
  const reset = page.getByRole("button", { name: "Reset company name" });
  await name.fill("Lumen");
  await expect(reset).toHaveCSS("opacity", "1");
  await page.getByLabel("Brand color hex value").click();
  await expect(reset).toHaveCSS("opacity", "0");
  await page.getByText("Company name", { exact: true }).hover();
  await expect(reset).toHaveCSS("opacity", "1");
});

test("a message beside Undo shows in full or not at all", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) await openEditor(tab, "weekly-report");
  await other.getByLabel("Company name", { exact: true }).fill("Lumen");
  const message = page.locator("#last-change");
  // The words themselves, since the box around them is cut off.
  const share = () =>
    message.evaluate((box) => {
      const range = document.createRange();
      range.selectNodeContents(box);
      const [words, clip] = [range.getClientRects()[0], box.getBoundingClientRect()];
      if (!words) return "none";
      const isInside = (rect) =>
        rect.top < clip.bottom && rect.left >= clip.left - 1 && rect.right <= clip.right + 1;
      if (isInside(words)) return "full";
      return words.top >= clip.bottom ? "none" : "cut";
    });
  await expect(message).toHaveText("From another tab");
  // How much fits depends on the font, so this does not say where it shows.
  for (const width of [1366, 961, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    expect(await share(), `at ${width}`).not.toBe("cut");
  }
});

test("a click anywhere on a warning leads to what it is about", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "year-in-review");
  await page.getByLabel("Brand color hex value").fill("#fef9c3");
  await expect(page.locator("#read-check")).toContainText("hard to read");
  await page.locator("#read-check").click({ position: { x: 60, y: 16 } });
  await expect(page.locator("#element-fields .read-note:visible")).toContainText("hard to read");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("the panel says tap, and nothing turns red", async ({ page }) => {
    await openEditor(page, "webinar-invitation");
    const email = page.frameLocator("#template-frame");
    await page.getByRole("button", { name: "Edit this email" }).tap();
    await expect(page.locator("#email-hint")).toHaveText(
      "Tap anything in the email to edit it here.",
    );
    await email.getByText("Speakers").tap();
    await expect(page.locator("#section-note")).toContainText("tap that row");
    await email.getByText("Maya Chen").tap();
    await page.getByRole("button", { name: "Remove row" }).tap();
    await expect(email.locator("#edit-removal")).toHaveCount(0);
    await email.getByText("Daniel Okafor").tap();
    await expect(page.locator("#section-note")).toContainText("tap its heading or total");
    await expect(page.locator("#customize-panel")).not.toContainText(/click/i);
  });

  // The panel changes after a tap, and the second one lands on what is there then.
  test("a second tap in the same place does no harm", async ({ page }) => {
    const tapTwice = async (selector) => {
      await page.locator(selector).waitFor();
      const { x, y, width, height } = await page.locator(selector).boundingBox();
      const place = [x + width / 2, y + height / 2];
      await page.touchscreen.tap(...place);
      await page.waitForTimeout(100);
      await page.touchscreen.tap(...place);
    };
    await page.setViewportSize({ width: 390, height: 760 });
    await openEditor(page, "replenishment-reminder");
    await tapTwice("#rail-toggle .icon");
    await expect(page.locator("#step-brand")).toHaveClass(/is-open/);
    // The guard against a second tap ends after a moment.
    await page.waitForTimeout(600);
    await tapTwice("#next-step");
    await expect(page.locator("#step-edit")).toHaveClass(/is-open/);
    await expectChanges(page, 0);

    await page.frameLocator("#template-frame").getByText("Paper filters").tap();
    await tapTwice("[data-section-action=remove]");
    await expect(page.locator("#panel-title")).toBeHidden();
    await expectChanges(page, 1);
    await page.locator("#undo").tap();
    await page.locator("#undo").tap({ force: true });
    await expect(page.locator("#customize-panel")).toHaveClass(/is-open/);
  });

  test("the way back to a lost link says tap", async ({ page }) => {
    await openEditor(page, "supabase-magic-link");
    const email = page.frameLocator("#template-frame");
    await email.getByRole("link").first().tap();
    await page.getByLabel("Link", { exact: true }).fill("https://myapp.example/login");
    await email.getByText("{{ .ConfirmationURL }}").tap();
    await expect(page.getByText("Tap the button to put it back.")).toBeVisible();
  });
});

test("the section buttons fit on a small phone", async ({ page }) => {
  await openEditor(page, "order-delivered");
  await page.frameLocator("#template-frame").locator("h1").click();
  // Wider ones have words instead of arrows, which fit in Inter but not in every other font.
  for (const width of [320, 352, 360]) {
    await page.setViewportSize({ width, height: 640 });
    const row = await page.locator("#section-buttons").boundingBox();
    const last = await page.getByRole("button", { name: "Remove section" }).boundingBox();
    // The browser rounds the widths of the four buttons.
    expect(last.x + last.width, `${width}`).toBeLessThan(row.x + row.width + 1);
  }
});

test("a small phone keeps the first field in view after a change", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openEditor(page, "price-drop");
  await page.getByRole("button", { name: "Edit this email" }).click();
  await page.frameLocator("#template-frame").getByText("Shop now").click();
  const text = page.getByLabel("Text", { exact: true });
  await text.fill("Shop today");
  await expect(page.locator("#undo")).toBeVisible();
  const field = await text.boundingBox();
  const controls = await page.locator("#section-controls").boundingBox();
  expect(field.y + field.height).toBeLessThanOrEqual(controls.y);
});

test("links on the same words can be told apart", async ({ page }) => {
  await openSentence(page, "shopping-deals", "Would you like to modify");
  for (const name of ["Link 1 on “here”", "Link 2 on “here”", "Link 3 on “here”"]) {
    await expect(page.getByLabel(name, { exact: true })).toHaveValue("");
  }
});

test("unfinished links in removed and duplicated sections are counted as the email shows them", async ({
  page,
}) => {
  await openEditor(page, "waitlist-confirmation");
  const email = page.frameLocator("#template-frame");
  const count = page.locator("#link-count");
  await expect(count).toHaveText("6 links need an address");
  await email.getByText("Watch the demo").click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(count).toHaveText("7 links need an address");
  await expect(email.getByText("Watch the demo")).toHaveCount(2);
  await email.getByText("Watch the demo").first().click();
  await page.getByRole("button", { name: "Remove row" }).click();
  await expect(count).toHaveText("6 links need an address");

  await openEditor(page, "supabase-confirm-signup");
  await expect(page.locator("#email-logo")).toBeAttached();
  await expect(count).toBeHidden();
});

test("changing a button's link points to the text with the old link", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "account-billing-update");
  const email = page.frameLocator("#template-frame");
  const button = email.getByRole("link", { name: "Review billing details" });
  await button.click();
  const hint = page.getByText("and there it is https://acme.com/billing. Both should match.");
  await expect(hint).toHaveCount(0);
  await page.getByLabel("Link", { exact: true }).fill("https://new.example/");
  await expect(hint).toBeInViewport({ ratio: 1 });

  await email.getByText("https://acme.com/billing").click();
  const other = page.getByText("The button's link is https://new.example/. Both should match.");
  await expect(other).toBeVisible();
  await page.getByLabel("Text", { exact: true }).fill("https://new.example/");
  await expect(other).toHaveCount(0);
  await button.click();
  await expect(page.getByLabel("Link", { exact: true })).toHaveValue("https://new.example/");
  await expect(hint).toHaveCount(0);
});

test("a duplicated button is compared with the link written below it", async ({ page }) => {
  await openEditor(page, "account-billing-update");
  const buttons = page
    .frameLocator("#template-frame")
    .getByRole("link", { name: "Review billing details" });
  const link = page.getByLabel("Link", { exact: true });
  const warning = page.getByText("and there it is https://acme.com/billing. Both should match.");
  await buttons.click();
  await link.fill("https://acme.com/billing");
  await expect(warning).toHaveCount(0);
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(buttons).toHaveCount(2);
  await link.fill("https://new.example/");
  await expect(warning).toBeVisible();

  await buttons.first().click();
  await expect(link).toHaveValue("https://acme.com/billing");
  await expect(warning).toHaveCount(0);
  await buttons.last().click();
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(warning).toHaveCount(0);
});

test("typing in the inbox preview keeps it in place", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openEditor(page, "supabase-confirm-signup");
  const email = page.frameLocator("#template-frame");
  await email.getByRole("link", { name: "Confirm email" }).click();
  await page.getByLabel("Link", { exact: true }).fill("https://new.example/");
  await expect(page.getByText("Everyone would get this same link.")).toBeVisible();

  const inboxPreview = page.getByLabel("Inbox preview", { exact: true });
  await openInbox(page);
  await inboxPreview.scrollIntoViewIfNeeded();
  await inboxPreview.click();
  const before = await inboxPreview.boundingBox();
  await page.keyboard.type("Hello");
  await expect(inboxPreview).toBeInViewport({ ratio: 1 });
  expect(await inboxPreview.boundingBox()).toEqual(before);
  await page.locator(".field", { has: inboxPreview }).getByRole("button").click();
  await expect(inboxPreview).toHaveValue(/^Confirm your email/);
  await expect(inboxPreview).toBeInViewport({ ratio: 1 });
});

test("edits are still there on the next visit, for each template on its own", async ({
  page,
}) => {
  const email = page.frameLocator("#template-frame");
  const brand = page.getByLabel("Brand color hex value");
  const rows = email.getByText("/pricing", { exact: true });
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    return dialog.accept();
  });

  await openEditor(page, "weekly-report");
  await brand.fill("#123456");
  await rows.click();
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(rows).toHaveCount(2);
  await email.getByText("Top pages").click();
  await page.getByLabel("Text", { exact: true }).fill("Popular pages");
  const download = page.waitForEvent("download");
  await openStep(page, "get");
  await page.locator("#download-link").click();
  const edited = readFileSync(await (await download).path(), "utf8");

  await openEditor(page, "gift-decor");
  await expect(email.getByText("Popular pages")).toHaveCount(0);
  await expectChanges(page, 0);

  await openEditor(page, "weekly-report");
  await expect(email.getByText("Popular pages")).toBeVisible();
  await expect(rows).toHaveCount(2);
  // They go on in the email, where they were.
  await expect(page.locator("#step-edit")).toHaveClass(/is-open/);
  await openBrand(page);
  await expect(brand).toHaveValue("#123456");
  await expect(page.getByRole("button", { name: "Reset brand color" })).toBeVisible();
  await expect(page.locator("#change-status")).toContainText("Your edits are back");
  // There is no step to go back to, but the list of changes is still there beside it.
  await expect(page.locator("#undo")).toBeDisabled();
  expect(await readDownload(page)).toBe(edited);
  expect(dialogs).toBe(0);
});

// Sets the name and the brand color in one email, and opens another.
const openWithBrand = async (page, template) => {
  await openEditor(page, "better-auth-verify-email");
  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  await page.getByLabel("Brand color hex value").fill("#6d28d9");
  await openEditor(page, template);
};

test("the next email offers the brand, and one undo takes it back", async ({ page }) => {
  await openEditor(page, "referral");
  const offer = page.locator("#brand-offer");
  const name = page.getByLabel("Company name", { exact: true });
  const color = page.getByLabel("Brand color hex value");
  await expect(name).toHaveValue("Acme");
  await expect(offer).toBeHidden();

  await openWithBrand(page, "referral");
  const email = page.frameLocator("#template-frame");
  await expect(offer).toContainText("Use your brand here too?");
  await expect(offer).toContainText("Lumen");
  await email.getByRole("heading").first().click();
  await page.getByLabel("Text", { exact: true }).fill("Give and get");

  await openBrand(page);
  await page.getByRole("button", { name: "Use my brand" }).click();
  await expect(name).toHaveValue("Lumen");
  await expect(color).toHaveValue("#6d28d9");
  await expect(email.getByText("Know someone who'd like Lumen?")).toBeVisible();
  await expect(email.getByText("Give and get")).toBeVisible();
  await expect(offer).toHaveText("Your name and color are in this email now.");
  await expect(page.locator("#change-status")).toContainText("Your brand added");
  expect(await readDownload(page)).toContain("#6d28d9");

  await page.getByRole("button", { name: "Undo your brand" }).click();
  await expect(name).toHaveValue("Acme");
  await expect(color).toHaveValue("#d9431c");
  await expect(email.getByText("Give and get")).toBeVisible();
  await expect(offer).toContainText("Use your brand here too?");

  await page.getByRole("button", { name: "Use my brand" }).click();
  await email.getByText("Know someone who'd like Lumen?").click();
  await expect(offer).toBeHidden();
  await reloadEditor(page);
  await expect(name).toHaveValue("Lumen");
  await expect(offer).toBeHidden();
});

test("the closed brand step has a button that uses the brand", async ({ page }) => {
  await openEditor(page, "better-auth-verify-email");
  const saved = page.locator("#brand-saved");
  const use = page.locator("#use-brand");
  const head = page.locator("#step-brand .step-head");
  const name = page.getByLabel("Company name", { exact: true });
  await expect(saved).toBeHidden();
  await name.fill("Lumen");
  await expect(saved).toBeVisible();
  await page.getByRole("button", { name: "Undo company name" }).click();
  await expect(saved).toBeHidden();

  await openWithBrand(page, "referral");
  // It has the same offer in the step, so one of them is enough.
  await expect(use).toBeHidden();
  await openStep(page, "edit");
  await expect(use).toHaveText("Use Lumen");
  await expect(head).toHaveAccessibleName("Your brand");

  // The second click lands on the row, which must not open the step.
  await use.dblclick();
  await expect(use).toBeHidden();
  await expect(page.locator("#step-brand .step-status")).toHaveText("Logo to add");
  await expect(page.locator("#step-edit")).toHaveClass(/is-open/);
  await expect(head).toBeFocused();
  await expect(
    page.frameLocator("#template-frame").getByText("Know someone who'd like Lumen?"),
  ).toBeVisible();
  await expectChanges(page, 1);
  await openBrand(page);
  await expect(name).toHaveValue("Lumen");
  await expect(saved).toBeHidden();

  await page.getByRole("button", { name: "Undo your brand" }).click();
  await page.getByRole("button", { name: "Not now" }).click();
  await openStep(page, "edit");
  await expect(use).toBeHidden();
  await expect(page.locator("#step-brand .step-status")).toHaveText("Add yours");

  await openEditor(page, "supabase-magic-link");
  await openStep(page, "edit");
  await expect(use).toHaveText("Use my color");
});

test("one button removes the brand from an email, and Undo puts it back", async ({ page }) => {
  await openEditor(page, "price-drop");
  const remove = page.getByRole("button", { name: "Remove brand", exact: true });
  await expect(remove).toBeHidden();
  const original = await readDownload(page);

  // Set by hand, all three parts go at once, and the rest stays.
  const name = page.getByLabel("Company name", { exact: true });
  const color = page.getByLabel("Brand color hex value");
  const logo = page.getByPlaceholder("Paste your logo's link");
  await name.fill("Lumen");
  await expect(remove).toBeVisible();
  await color.fill("#6d28d9");
  await logo.fill("https://lumen.example/logo.png");
  await expect.poll(() => readDownload(page)).toContain("https://lumen.example/logo.png");
  const branded = await readDownload(page);
  // The second click lands on the step that moved up.
  await remove.dblclick();
  await expect(page.locator("#step-brand")).toHaveClass(/is-open/);
  await expect(name).toHaveValue("Acme");
  await expect(logo).toHaveValue("");
  await expect(remove).toBeHidden();
  await expectChanges(page, 0);
  await expect(page.locator("#change-status")).toContainText("Brand removed");
  await expect.poll(() => readDownload(page)).toBe(original);
  await page.locator("#undo").click();
  await expect.poll(() => readDownload(page)).toBe(branded);

  // The same goes for a brand from another email, which stays at hand.
  await openEditor(page, "referral");
  await openHeading(page);
  await page.getByLabel("Text", { exact: true }).fill("Give and get");
  await openBrand(page);
  await page.getByRole("button", { name: "Use my brand" }).click();
  await remove.click();
  await expect(name).toHaveValue("Acme");
  await expect(page.locator("#brand-offer")).toHaveClass(/is-line/);
  await expectChanges(page, 1);
  await page.getByRole("button", { name: "Use my brand" }).click();
  await expect(name).toHaveValue("Lumen");
});

test("a long brand name is cut short in the closed step", async ({ page }) => {
  await openEditor(page, "better-auth-verify-email");
  await page
    .getByLabel("Company name", { exact: true })
    .fill("Northwind Outdoor Supply Company");
  await openEditor(page, "referral");
  await openStep(page, "edit");
  const button = await page.locator("#use-brand").boundingBox();
  const name = await page.locator("#step-brand .step-name").boundingBox();
  const arrow = await page.locator("#step-brand .step-arrow").boundingBox();
  expect(button.x).toBeGreaterThan(name.x + name.width);
  expect(button.x + button.width).toBeLessThanOrEqual(arrow.x);
});

test("someone who comes back sees their changes from last time", async ({ page }) => {
  const note = page.locator("#back-note");
  const list = page.locator("#change-list");
  const email = page.frameLocator("#template-frame");
  await openEditor(page, "referral");
  await expect(note).toBeHidden();
  await email.getByRole("heading").first().click();
  await page.getByLabel("Text", { exact: true }).fill("Give and get");
  await expect(note).toBeHidden();

  await reloadEditor(page);
  await expect(note).toContainText("1 change from last time");
  // The second click lands on the step that moved up.
  await page.getByRole("button", { name: "See changes" }).dblclick();
  await expect(list).toBeVisible();
  await expect(list).toContainText("Give and get");
  await expect(list).toContainText("Was: Give $20, get $20");
  await expect(note).toBeHidden();
  await expect(page.locator("#step-edit")).toHaveClass(/is-open/);

  await reloadEditor(page);
  await note.getByRole("button", { name: "Hide" }).dblclick();
  await expect(note).toBeHidden();
  await expect(page.locator("#step-edit")).toHaveClass(/is-open/);

  // Going on is an answer too.
  await reloadEditor(page);
  await email.getByText("Give and get").click();
  await expect(note).toBeHidden();
  await reloadEditor(page);
  await openStep(page, "links");
  await expect(note).toBeHidden();

  await page.locator("#show-changes").click();
  await page.getByRole("button", { name: "Reset all" }).click();
  await reloadEditor(page);
  await expect(note).toBeHidden();
});

test("an email that turned the brand down can still use it later", async ({ page }) => {
  await openWithBrand(page, "referral");
  const offer = page.locator("#brand-offer");
  const name = page.getByLabel("Company name", { exact: true });
  const color = page.getByLabel("Brand color hex value");
  const notNow = page.getByRole("button", { name: "Not now" });
  const expectLine = async () => {
    await expect(offer).toHaveText("LumenUse my brand");
    await expect(notNow).toBeHidden();
    await expect(name).toHaveValue("Acme");
    await expect(color).toHaveValue("#d9431c");
  };
  // Enter pressed twice must not use the brand after all.
  await notNow.press("Enter");
  await expect(offer).toBeFocused();
  await page.keyboard.press("Enter");
  await expectLine();
  await expectChanges(page, 0);

  await page.frameLocator("#template-frame").getByRole("heading").first().click();
  await openBrand(page);
  await expectLine();
  await reloadEditor(page);
  await expectLine();

  await page.getByRole("button", { name: "Use my brand" }).click();
  await expect(offer).toHaveText("Your name and color are in this email now.");
  await expect(name).toHaveValue("Lumen");
  await expect(color).toHaveValue("#6d28d9");
  await page.getByRole("button", { name: "Undo your brand" }).click();
  await expectLine();

  // Someone who types another name has made their choice, until they reset it.
  await name.fill("Nova");
  await name.press("Tab");
  await expect(offer).toBeHidden();
  await page.getByRole("button", { name: "Reset company name" }).click();
  await expectLine();
});

test("an email with its own color can still take over the name", async ({ page }) => {
  await openWithBrand(page, "referral");
  const offer = page.locator("#brand-offer");
  const name = page.getByLabel("Company name", { exact: true });
  const color = page.getByLabel("Brand color hex value");
  await page.getByRole("button", { name: "Not now" }).click();
  await color.fill("#0f766e");
  await color.press("Tab");
  // The color here is the brand's now, so only the name is left.
  await expect(offer).toHaveText("LumenUse this name");
  await reloadEditor(page);
  await openBrand(page);
  await expect(offer).toHaveText("LumenUse this name");

  await page.getByRole("button", { name: "Use this name" }).click();
  await expect(name).toHaveValue("Lumen");
  await expect(color).toHaveValue("#0f766e");
  await page.getByRole("button", { name: "Undo your brand" }).click();
  await expect(offer).toHaveText("LumenUse this name");
  await page.getByRole("button", { name: "Reset brand color" }).click();
  await expect(offer).toHaveText("LumenUse my brand");

  // Without an answer, a color of their own is one too.
  await openEditor(page, "price-drop");
  await expect(offer).toContainText("Use your brand here too?");
  await color.fill("#1d4ed8");
  await color.press("Tab");
  await expect(offer).toHaveText("LumenUse this name");
});

test("the line shows what of the brand an email can use", async ({ page }) => {
  await openWithBrand(page, "supabase-magic-link");
  const offer = page.locator("#brand-offer");
  await expect(offer).toContainText("Use your brand color here too?");
  await expect(offer).not.toContainText("Lumen");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveText("#6d28d9Use my color");

  // Another email asks again, and so does this one after the brand has changed.
  await openEditor(page, "referral");
  await expect(offer).toContainText("Use your brand here too?");
  await page.getByLabel("Company name", { exact: true }).fill("Northwind Outdoor Supply Company");
  await page.getByLabel("Brand color hex value").fill("#0f766e");
  await openEditor(page, "supabase-magic-link");
  await expect(offer).toContainText("Use your brand color here too?");

  // A long name is cut short, and the button stays on the line.
  await openEditor(page, "price-drop");
  await page.getByRole("button", { name: "Not now" }).click();
  const button = await page.getByRole("button", { name: "Use my brand" }).boundingBox();
  const box = await offer.boundingBox();
  expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width);
  expect(box.height).toBeLessThan(45);
});

test("the brand offer stays while someone types a name, and then goes", async ({ page }) => {
  await openWithBrand(page, "referral");
  const offer = page.locator("#brand-offer");
  const name = page.getByLabel("Company name", { exact: true });
  await name.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Not now" })).toBeFocused();
  await name.fill("Nova");
  await expect(page.locator("#company-name-note")).toContainText("Changed in");
  await expect(offer).toBeVisible();

  // The box goes when the field is left, but the button must still get the click.
  await page.getByRole("button", { name: "Reset company name" }).click();
  await expect(name).toHaveValue("Acme");
  await expect(offer).toContainText("Lumen");

  await name.fill("Nova");
  await name.press("Tab");
  await expect(offer).toBeHidden();
  await openEditor(page, "price-drop");
  await expect(offer).toContainText("Use your company name here too?");
  await expect(offer).toContainText("Nova");

  // After another name is typed, "Not now" only closes the box.
  await name.fill("Zed");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toBeHidden();
  await expect(name).toHaveValue("Zed");
});

test("a reset deletes the saved edits, and undoing it saves them again", async ({ page }) => {
  const text = page.getByLabel("Text", { exact: true });
  await openEditor(page, "weekly-report");
  await openHeading(page);
  const original = await text.textContent();
  await text.fill("A good week");
  await reloadEditor(page);
  await openHeading(page);
  await expect(text).toHaveText("A good week");

  await resetAll(page);
  await page.locator("#undo").click();
  await reloadEditor(page);
  await openHeading(page);
  await expect(text).toHaveText("A good week");

  await resetAll(page);
  await reloadEditor(page);
  await openHeading(page);
  await expect(text).toHaveText(original);
  await expectChanges(page, 0);
});

test("edits stay on the template they were made on, until a reset", async ({ page }) => {
  const email = page.frameLocator("#template-frame");
  await openEditor(page, "weekly-report");
  await openHeading(page);
  await page.getByLabel("Text", { exact: true }).fill("A good week");

  await page.route("**/templates/weekly-report.html", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<body[^>]*>/, "$&<p>New template</p>");
    await route.fulfill({ response, body });
  });
  await reloadEditor(page);
  await expect(email.getByRole("heading", { name: "A good week" })).toBeVisible();
  await expect(email.getByText("New template")).toHaveCount(0);

  await resetAll(page);
  await expect(email.getByText("New template")).toBeVisible();
  await expect(email.getByText("A good week")).toHaveCount(0);
  await expect(email.locator("h1")).toBeVisible();
  await page.locator("#undo").click();
  await expect(email.getByRole("heading", { name: "A good week" })).toBeVisible();
  await expect(email.getByText("New template")).toHaveCount(0);
});

// One of each kind: a store, a receipt, a newsletter, sign-in emails for two services, an
// account notice, a ticket and a welcome.
const EXPORTED = [
  "price-drop",
  "purchase-confirmation",
  "weekly-report",
  "better-auth-verify-email",
  "supabase-magic-link",
  "payment-failed",
  "event-ticket",
  "welcome-onboarding",
];

// Uses the three buttons, and returns what someone gets from each.
const readExports = async (page) => {
  const readCopied = async (id) => {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    await page.locator(id).click();
    await expect(page.locator(id)).toHaveText("Copied");
    return page.evaluate(() => navigator.clipboard.readText());
  };
  await openStep(page, "get");
  const html = await readCopied("#copy-html");
  const text = await readCopied("#copy-text");
  const download = page.waitForEvent("download");
  await page.locator("#download-link").click();
  const file = readFileSync(await (await download).path(), "utf8");
  return { html, text, file, name: (await download).suggestedFilename() };
};

for (const template of EXPORTED) {
  test(`the HTML, plain text and file of ${template} have the edits`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await openEditor(page, template);
    const original = await readExports(page);
    expect(original.file).toBe(original.html);
    await openBrand(page);
    const name = page.getByLabel("Company name", { exact: true });
    const hasName = await name.isVisible();
    if (hasName) await name.fill("Fjordline");
    await page.getByLabel("Brand color hex value").fill("#13579b");
    const hasLinks = await page.locator("#step-links").isVisible();
    if (hasLinks) {
      await openStep(page, "links");
      await page
        .locator("#step-links-body input")
        .first()
        .fill("https://northwind.example/edited?a=1&b=2");
    }
    await page.frameLocator("#template-frame").locator("h1, h2").first().click();
    const text = page.getByLabel("Text", { exact: true });
    await text.fill("Edited & checked");

    const expectEdits = ({ html, text: plain, file, name: fileName }) => {
      expect(fileName).toBe(`${template}.html`);
      expect(file).toBe(html);
      expect(html).toContain("Edited &amp; checked");
      expect(html).toContain("#13579b");
      expect(html).not.toMatch(/data-edit|data-dark-sim/);
      expect(plain).toContain("Edited & checked");
      expect(html).not.toBe(original.html);
      // Some emails have the name in capitals.
      if (hasName) expect(html).toMatch(/fjordline/i);
      if (hasName) expect(plain).toMatch(/fjordline/i);
      if (hasLinks) expect(html).toContain("https://northwind.example/edited?a=1&amp;b=2");
      if (hasLinks) expect(plain).toContain("https://northwind.example/edited?a=1&b=2");
    };
    const exports = await readExports(page);
    expectEdits(exports);

    // The same goes for someone who comes back later.
    await reloadEditor(page);
    expect(await readExports(page)).toEqual(exports);

    // Nothing of an edit that was taken back may stay behind.
    await resetAll(page);
    expect(await readExports(page)).toEqual(original);
  });
}

test("an export before the email has loaded has the saved edits", async ({ page, context }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await openEditor(page, "weekly-report");
  await openHeading(page);
  await page.getByLabel("Text", { exact: true }).fill("A good week");

  let load;
  const isLoading = new Promise((resolve) => {
    load = resolve;
  });
  await context.route("**/templates/weekly-report.html", async (route) => {
    await isLoading;
    await route.continue();
  });
  await page.reload();
  await expect(page.locator("#download-link")).not.toHaveAttribute("href");
  await copyHtml(page);
  await expect(page.locator("#copy-html")).toBeDisabled();
  load();
  await expect(page.locator("#copy-html")).toHaveText("Copied");
  expect(await page.evaluate(() => window.copied)).toContain("A good week");
  expect(await readDownload(page)).toContain("A good week");
});

test("leaving asks first when the browser can't save the edits", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
  });
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    return dialog.dismiss();
  });
  await openEditor(page, "weekly-report");
  await openHeading(page);
  await page.getByLabel("Text", { exact: true }).fill("A good week");
  await expectChanges(page, 1);
  await expect(page.locator("#change-status")).toHaveText("1 change included. Text changed");
  await page.locator("#back-link").click();
  await expect.poll(() => dialogs).toBe(1);
  await expect(page).toHaveURL(/preview\.html/);
});

test("a tab takes over the edits that another one saved", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await openEditor(tab, "weekly-report");
    await openHeading(tab);
  }
  const heading = (tab) => tab.getByLabel("Text", { exact: true });
  await heading(page).fill("From the first tab");
  await expect(heading(other)).toHaveText("From the first tab");
  await expect(other.locator("#last-change")).toHaveText("From another tab");
  await expect(other.locator("#undo")).toBeDisabled();
  await expectChanges(other, 1);
  await expect.poll(() => readDownload(other)).toContain("From the first tab");

  await openBrand(other);
  await other.getByLabel("Brand color hex value").fill("#123456");
  await expectChanges(page, 2);
  await reloadEditor(page);
  await openHeading(page);
  await expect(heading(page)).toHaveText("From the first tab");
  await openBrand(page);
  await expect(page.getByLabel("Brand color hex value")).toHaveValue("#123456");

  await resetAll(page);
  await expect(other.getByLabel("Brand color hex value")).not.toHaveValue("#123456");
  await expect(other.locator("#last-change")).toHaveText("From another tab");
  await expect(other.locator("#show-changes")).toBeHidden();

  await page.locator("#undo").click();
  await expect(other.getByLabel("Brand color hex value")).toHaveValue("#123456");
  await other.getByLabel("Brand color hex value").fill("#654321");
  await other.locator("#undo").click();
  await expect(other.locator("#change-status")).toContainText("Your edits are back");
});

test("typing goes on in the same place after another tab made a change", async ({
  page,
  context,
}) => {
  await openEditor(page, "policy-update");
  const other = await context.newPage();
  await openEditor(other, "policy-update");
  const brand = other.getByLabel("Brand color hex value");

  await openHeading(page);
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.fill("New terms");
  await page.keyboard.press("Home");
  await page.keyboard.type("Our ");
  await brand.fill("#123456");
  await expect(page.locator("#last-change")).toHaveText("From another tab");
  await page.keyboard.type("own ");
  await expect(text).toHaveText("Our own New terms");

  await openInbox(page);
  const preview = page.getByRole("textbox", { name: "Inbox preview" });
  await preview.fill("Terms change");
  await page.keyboard.press("Home");
  await brand.fill("#654321");
  await expect(page.locator("#last-change")).toHaveText("From another tab");
  await page.keyboard.type("Our ");
  await expect(preview).toHaveValue("Our Terms change");
  await expectChanges(other, 3);
});

test("a page that the Back button brings back shows later edits", async ({ page }) => {
  await openEditor(page, "weekly-report");
  await openHeading(page);
  const text = page.getByLabel("Text", { exact: true });
  await text.fill("Before");
  // The browser keeps no pages for Back during a test, so this does what it would do.
  await page.evaluate(() => {
    const key = "email-templates:edits:weekly-report";
    localStorage.setItem(key, localStorage.getItem(key).replaceAll("Before", "After"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect(text).toHaveText("After");
  await expect(page.locator("#change-status")).toContainText("Your edits are back");
});

test("a picture that loads late leaves what another tab saved", async ({ page, context }) => {
  let load;
  const isLoading = new Promise((resolve) => {
    load = resolve;
  });
  const { link } = await openLogo(page);
  await page.route("https://logo.example/**", async (route) => {
    await isLoading;
    await fulfillLogo(route);
  });
  await link.fill("https://logo.example/long.png");

  const other = await context.newPage();
  await other.goto("preview.html?template=price-drop", { waitUntil: "commit" });
  await openHeading(other);
  await other.getByLabel("Text", { exact: true }).fill("From the other tab");
  await expect(page.locator("#last-change")).toHaveText("From another tab");
  const loaded = page.waitForResponse("https://logo.example/**");
  load();
  await loaded;
  await expect.poll(() => readDownload(page)).toContain('width="97"');
  for (const tab of [page, other]) {
    await reloadEditor(tab);
    await expect(
      tab.frameLocator("#template-frame").getByRole("heading", { name: "From the other tab" }),
    ).toBeVisible();
  }
});

test("saved edits that can't be read leave the original email", async ({ page }) => {
  await page.addInitScript(() => {
    const saved = { edits: [["99999:text0", "Lost"]], layout: [], colors: [], html: "", copyCount: 0 };
    localStorage.setItem("email-templates:edits:weekly-report", JSON.stringify(saved));
    localStorage.setItem("email-templates:edits:gift-decor", "{");
  });
  for (const template of ["weekly-report", "gift-decor"]) {
    await openEditor(page, template);
    await expect(page.locator("#step-brand")).toHaveClass(/is-open/);
    await expectChanges(page, 0);
  }
});

test("copying reports a template that failed to load", async ({ page }) => {
  await page.route("**/templates/weekly-report.html", (route) => route.abort());
  await page.goto("preview.html?template=weekly-report");
  // The other steps have nothing to show.
  await expect(page.locator(".step:visible")).toHaveCount(1);
  await copyHtml(page);
  await expect(page.locator("#copy-html")).toHaveText("Copy failed");

  // The plain text is built from the same file.
  await copyText(page);
  await expect(page.locator("#copy-text")).toHaveText("Copy failed");
});

test("a template that failed to load once is exported only without saved edits", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  const failNextLoad = () =>
    page.route("**/templates/weekly-report.html", (route) => route.abort(), { times: 1 });
  const warning = page.getByText("Your edits are safe but couldn't load. Reload the page to try again.");
  const heading = page.getByLabel("Text", { exact: true });

  await failNextLoad();
  await page.goto("preview.html?template=weekly-report");
  expect(await readDownload(page)).toContain("</html>");
  await expect(warning).toBeHidden();
  await copyHtml(page);
  await expect(page.locator("#copy-html")).toHaveText("Copied");

  await reloadEditor(page);
  await openHeading(page);
  await heading.fill("A good week");
  await page.evaluate(() => {
    window.copied = undefined;
  });

  await failNextLoad();
  await page.reload();
  await expect(warning).toBeVisible();
  await page.frameLocator("#template-frame").getByText("Top pages").hover();
  // The email is shorter until its images are there.
  await expect.poll(() => readFrameState(page)).toBe("complete");
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(() => page.locator("#preview-stage").evaluate((stage) => stage.scrollTop))
    .toBeGreaterThan(200);
  await expect(warning).toBeInViewport();
  await expect(page.locator("#download-link")).not.toHaveAttribute("href");
  for (const button of [page.locator("#copy-html"), page.locator("#copy-text")]) {
    await button.click();
    await expect(button).toHaveText("Copy failed");
  }
  expect(await page.evaluate(() => window.copied)).toBeUndefined();

  await reloadEditor(page);
  await openHeading(page);
  await expect(heading).toHaveText("A good week");
  await expect(warning).toBeHidden();
  expect(await readDownload(page)).toContain("A good week");
});

test("mobile, stripped-CSS, and dark preview modes remain usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openEditor(page, "product-promotion");
  await expect(page.locator("#template-frame")).toBeVisible();

  // This step starts with the phone.
  await openStep(page, "view");
  await expect(page.getByRole("button", { name: "Phone", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#template-frame")).toHaveCSS("width", "375px");
  await expect(page.locator("#overflow-warning")).toBeHidden();

  await showView(page, '[data-viewport="mobile-nocss"]');
  // Templates are desktop-default, so stripping styles shows the natural
  // desktop layout scaled down to phone width.
  await expect
    .poll(() =>
      page.locator("#template-frame").evaluate(
        (frame) =>
          parseInt(frame.style.width, 10) >= 375 &&
          frame.contentDocument?.querySelectorAll("style").length === 0,
      ),
    )
    .toBe(true);

  const geometry = await page.locator("#template-frame").evaluate((frame) => {
    const bounds = frame.getBoundingClientRect();
    return {
      left: bounds.left,
      right: bounds.right,
      viewport: window.innerWidth,
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport);

  const recolored = page
    .frameLocator("#template-frame")
    .locator("[data-dark-sim-original]");
  await showView(page, '[data-dark-mode="full"]');
  await expect(recolored).not.toHaveCount(0);

  await showView(page, '[data-dark-mode="none"]');
  await expect(recolored).toHaveCount(0);

  // The email is back to how it is edited once someone goes on.
  await openStep(page, "get");
  await expect(page.locator("#template-frame")).not.toHaveCSS("width", "375px");
  const originalDownload = await readDownload(page);
  expect(originalDownload).toContain("<style");
  expect(originalDownload).not.toContain("data-dark-sim-original");
});

test("product promotion changes layout without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openEditor(page, "product-promotion");
  await expect(page.locator("#template-frame")).toHaveCSS("width", "624px");

  for (const [width, display] of [
    [623, "block"],
    [624, "table-cell"],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("templates/product-promotion.html");

    const layout = await page.evaluate(() => ({
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      headerDisplay: getComputedStyle(
        document.querySelector(".header-cell"),
      ).display,
    }));

    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.headerDisplay).toBe(display);
  }
});

test("the Supabase collection opens a working template preview", async ({
  page,
}) => {
  await page.goto("index.html");
  await page
    .getByRole("link", {
      name: "View the Supabase Email Templates collection",
    })
    .click();

  await expect(page).toHaveURL(/supabase\.html$/);

  await expect(page.getByRole("link", { name: "Customize Reauthentication" })).toBeVisible();
  await page.getByRole("link", { name: "Reauthentication", exact: true }).click();

  await expect(
    page
      .frameLocator("#template-frame")
      .getByRole("heading", { name: "Your verification code" }),
  ).toBeVisible();
  await openStep(page, "get");
  await expect(page.getByText("Copy Supabase HTML")).toBeVisible();
});

test("a card says Continue editing while its template has saved edits", async ({
  page,
}) => {
  await page.goto("supabase.html");
  const cards = page.locator("article.wrapper");
  const card = cards.filter({ hasText: "Reauthentication" });
  await card.getByRole("link", { name: "Customize Reauthentication" }).click();

  const heading = page.locator("#element-fields [role=textbox], #element-fields textarea");
  await openHeading(page);
  await heading.first().fill("Your code");
  await expectChanges(page, 1);
  await page.goBack();
  await expect(card.getByText("Continue editing")).toBeVisible();
  // Only that card changes.
  await expect(cards.getByText("Continue editing")).toHaveCount(1);

  // Another tab resets the email while this page stays open.
  const other = await page.context().newPage();
  await openEditor(other, "supabase-reauthentication");
  await resetAll(other);
  await expect(card.getByText("Customize")).toBeVisible();

  await card.getByRole("link", { name: "Customize Reauthentication" }).click();
  await expect(page).toHaveURL(/preview\.html\?template=supabase-reauthentication$/);
});

test("the Templates link goes back to the page that the template was opened from", async ({
  page,
}) => {
  const back = page.locator("#back-link");
  await page.goto("ecommerce-email-templates.html");
  await page.getByRole("link", { name: "Browse Abandonment", exact: true }).click();
  await expect(back).toHaveAccessibleName("Back to Ecommerce templates");
  await reloadEditor(page);
  await back.click();
  await expect(page).toHaveURL(/ecommerce-email-templates\.html$/);

  // The search on another page also counts as that page.
  await page.goto("index.html");
  await page.getByRole("combobox", { name: "Search templates" }).fill("magic link");
  await page.getByRole("option", { name: /Supabase/ }).first().click();
  await expect(back).toHaveAccessibleName("Back to templates");
  await back.click();
  await expect(page).toHaveURL(/index\.html$/);
});

test("a template opened from a shared link goes back to its own collection or home", async ({
  page,
}) => {
  const back = page.locator("#back-link");
  await openEditor(page, "browse-abandonment");
  await expect(back).toHaveAttribute("href", "./index.html");
  await openEditor(page, "supabase-magic-link");
  await expect(back).toHaveAttribute("href", "./supabase.html");
  await page.goto("preview.html?template=browse-abandonment", {
    referer: "https://www.google.com/",
  });
  await expect(back).toHaveAttribute("href", "./index.html");
});

test("the Better Auth collection opens a working template preview", async ({
  page,
}) => {
  await page.goto("index.html");
  await page
    .getByRole("link", {
      name: "View the Better Auth Email Templates collection",
    })
    .click();

  await page.getByRole("link", { name: "Delete Account", exact: true }).click();

  await expect(
    page
      .frameLocator("#template-frame")
      .getByRole("heading", { name: "Confirm account deletion" }),
  ).toBeVisible();
  await openStep(page, "get");
  await expect(page.getByText("Copy Better Auth HTML")).toBeVisible();
});

test("header search opens a template the homepage does not show", async ({
  page,
}) => {
  await page.goto("index.html");
  await expect(page.locator('article.wrapper a[href$="template=gift-decor"]')).toHaveCount(0);

  const search = page.getByRole("combobox", { name: "Search templates" });
  await search.fill("gift");
  // The newest name match is first. The last two only mention a gift.
  await expect(page.getByRole("option")).toHaveText([
    /Gift Card/,
    /Gift Decor/,
    /Donation Receipt/,
    /Birthday/,
  ]);
  await search.fill("gift decor");
  await search.press("Enter");

  await expect(page).toHaveURL(/preview\.html\?template=gift-decor$/);
});

test("header search lists the collections until a query is typed", async ({
  page,
}) => {
  await page.goto("ecommerce-email-templates.html");

  const search = page.getByRole("combobox", { name: "Search templates" });
  await search.focus();
  await expect(page.getByRole("option")).toHaveCount(7);

  // Nothing is selected yet, so Enter must not open a collection.
  await search.press("Enter");
  await expect(page).toHaveURL(/ecommerce-email-templates\.html$/);

  await search.press("ArrowDown");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page).toHaveURL(/marketing-email-templates\.html$/);
});

test("header search opens from a button on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("index.html");

  const search = page.getByRole("combobox", { name: "Search templates" });
  const toggle = page.getByRole("button", { name: "Search templates" });
  await expect(search).toBeHidden();

  await toggle.click();
  await expect(search).toBeFocused();
  await search.fill("zzzz");
  await expect(page.getByText("No templates match “zzzz”")).toBeVisible();
  await expect(page.getByRole("option")).toHaveCount(7);

  // The panel must not push the page wider than the screen.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBe(0);

  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(toggle).toBeFocused();
});

const openSentence = async (page, template = "policy-update", words = "Using Acme after") => {
  await openEditor(page, template);
  await page.frameLocator("#template-frame").getByText(words).last().click();
  return page.getByLabel("Text", { exact: true });
};

const removeLinkOn = (page, words) =>
  page
    .locator(".field", { has: linkOn(page, words) })
    .getByRole("button", { name: "Remove link" })
    .click();

const selectWords = (box, words) =>
  box.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.data.indexOf(text);
      if (at < 0) continue;
      element.focus();
      document.getSelection().setBaseAndExtent(node, at, node, at + text.length);
      return;
    }
    throw new Error(`"${text}" is not in one piece`);
  }, words);

// The HTML of the sentence, without the styles.
const readSentence = async (page, tag = "td", words = /[Ss]ettings|terms/) => {
  const html = await readDownload(page);
  return page.evaluate(
    ([source, name, pattern]) => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      const element = [...doc.querySelectorAll(name)].findLast(
        (item) => new RegExp(pattern).test(item.textContent) && !item.querySelector("table"),
      );
      element.querySelectorAll("*").forEach((item) => item.removeAttribute("style"));
      return element.innerHTML.replace(/\s+/g, " ").trim();
    },
    [html, tag, words.source],
  );
};

test("a sentence is edited in one box, whichever word is clicked", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const email = page.frameLocator("#template-frame");
  const sentence = /^No action needed\. Using Acme .* new terms\. Privacy settings$/;
  for (const words of ["No action needed.", "Privacy settings", "Using Acme after"]) {
    await email.getByText(words).last().click();
    await expect(box).toHaveText(sentence);
    await expect(page.locator("#panel-title")).toHaveText("Paragraph");
  }
  await selectWords(box, "No action needed");
  await page.keyboard.type("Nothing to do");
  await selectWords(box, "Privacy settings");
  await page.keyboard.type("your settings");
  await expect(linkOn(page, "your settings")).toHaveValue("");
  // Typing goes on in the link, but not from a click behind it.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" any time.");
  await expect(box.locator(".is-link")).toHaveText("your settings");
  await linkOn(page, "your settings").fill("https://acme.com/a");
  await expect.poll(() => readSentence(page)).toMatch(
    /^<strong>Nothing to do\.<\/strong> Using Acme .* new terms\. <a href="https:\/\/acme\.com\/a">your settings<\/a> any time\.$/,
  );
});

test("a retyped sentence gets its link and bold words back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const [bold, link] = ["Bold", "Link"].map((name) => page.getByRole("button", { name, exact: true }));
  await linkOn(page, "Privacy settings").fill("https://acme.com/a");
  await box.press("ControlOrMeta+a");
  await page.keyboard.type("Nothing to do. See the terms or your settings.");
  await expect(box.locator("span")).toHaveCount(0);
  await expect(page.getByLabel(/^Link on/)).toHaveCount(0);
  await expect(page.getByLabel("Link color hex value")).toHaveCount(0);

  await bold.click();
  await expect(page.getByText("Select some words first")).toBeVisible();
  await selectWords(box, "Nothing to do.");
  await expect(page.getByText("Select some words first")).toBeHidden();
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await selectWords(box, " settings");
  await link.click();
  // The old link comes back with its address, and the next one is new.
  await expect(linkOn(page, "settings")).toBeFocused();
  await expect(linkOn(page, "settings")).toHaveValue("https://acme.com/a");
  await selectWords(box, "terms");
  await box.press("ControlOrMeta+k");
  await expect(linkOn(page, "terms")).toBeFocused();
  await page.keyboard.type("https://acme.com/b");
  await expect.poll(() => readSentence(page)).toBe(
    '<strong>Nothing to do.</strong> See the <a href="https://acme.com/b">terms</a> or your <a href="https://acme.com/a">settings</a>.',
  );

  await removeLinkOn(page, "terms");
  await expect(linkOn(page, "terms")).toHaveCount(0);
  await expect(page.locator("#change-status")).toContainText("Link removed");
  await page.getByRole("button", { name: "Undo remove link" }).click();
  await expect(linkOn(page, "terms")).toHaveValue("https://acme.com/b");
  await page.getByRole("button", { name: "Reset text" }).click();
  await expect(box).toHaveText(/^No action needed/);
});

test("a link that was taken off or reset leaves no address for other words", async ({ page }) => {
  const box = await openSentence(page);
  const link = page.getByRole("button", { name: "Link", exact: true });
  const summary = page.locator("#change-summary");
  const addLink = async (words) => {
    await selectWords(box, words);
    await link.click();
    await expect(linkOn(page, words)).toBeFocused();
  };
  await addLink("new terms");
  await page.keyboard.type("https://acme.com/a");
  await page.getByRole("button", { name: "Reset text" }).click();
  await expect(summary).toContainText("No changes");
  await addLink("Dec 15");
  await expect(linkOn(page, "Dec 15")).toHaveValue("");

  await page.keyboard.type("https://acme.com/b");
  await removeLinkOn(page, "Dec 15");
  await expect(linkOn(page, "Dec 15")).toHaveCount(0);
  await expect(summary).toContainText("No changes");
  await addLink("new terms");
  await expect(linkOn(page, "new terms")).toHaveValue("");
  await page.getByRole("button", { name: "Undo link change" }).click();
  await page.getByRole("button", { name: "Undo remove link" }).click();
  await expect(linkOn(page, "Dec 15")).toHaveValue("https://acme.com/b");

  // The links of the template follow the same rule.
  await page.getByRole("button", { name: "Reset text" }).click();
  await linkOn(page, "Privacy settings").fill("https://acme.com/c");
  await removeLinkOn(page, "Privacy settings");
  await addLink("Dec 15");
  await expect(linkOn(page, "Dec 15")).toHaveValue("");
});

test("the button in a linked word leads to the address, and keeps the link", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const field = linkOn(page, "Privacy settings");
  const editLink = page.getByRole("button", { name: "Edit link", exact: true });
  await field.fill("https://acme.com/a");

  // A click in the link is enough, and so is a part of its words.
  for (const press of [() => editLink.click(), () => box.press("ControlOrMeta+k")]) {
    await selectWords(box, "Priv");
    await page.keyboard.press("ArrowRight");
    await expect(editLink).toBeVisible();
    await press();
    await expect(field).toBeFocused();
    expect(await field.evaluate((input) => input.selectionEnd - input.selectionStart)).toBe(18);
  }
  await selectWords(box, "settings");
  await editLink.click();
  await expect(field).toBeFocused();
  await expect(page.locator("#change-status")).toContainText("Link changed");
  await expect.poll(() => readSentence(page)).toMatch(/ <a href="https:\/\/acme\.com\/a">Privacy settings<\/a>$/);

  // Beside the link, the button makes a new one.
  await selectWords(box, "Using");
  await expect(editLink).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Link", exact: true })).toBeVisible();
});

test("the link button does not turn several links into one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page, "year-in-review", "Unsubscribe");
  await linkOn(page, "Email settings").fill("https://acme.com/a");
  await linkOn(page, "Unsubscribe").fill("https://acme.com/b");
  await box.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText("Select only one link")).toBeVisible();
  await expect(linkOn(page, "Email settings")).toHaveValue("https://acme.com/a");
  await expect(linkOn(page, "Unsubscribe")).toHaveValue("https://acme.com/b");
  await selectWords(box, "settings");
  await expect(page.getByText("Select only one link")).toBeHidden();
});

test("a link that is removed by keyboard leaves its words and the focus in the text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page, "year-in-review", "Unsubscribe");
  const words = await box.textContent();
  await linkOn(page, "Unsubscribe").press("Shift+Tab");
  await expect(page.locator(":focus")).toHaveText("Remove link");
  await page.keyboard.press("Enter");
  await expect(box).toBeFocused();
  await expect(box).toHaveText(words);
  // Only this one of the two links is gone.
  await expect(box.locator(".is-link")).toHaveText(["Email settings"]);
  await expect(linkOn(page, "Email settings")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box.locator(".is-link")).toHaveText(["Email settings", "Unsubscribe"]);
});

test("a shortcut right after a selection covers all of it", async ({ page }) => {
  const box = await openSentence(page);
  await selectWords(box, "new");
  // In one go, so the browser has not reported the selection yet.
  await box.evaluate((element) => {
    document.getSelection().modify("extend", "forward", "word");
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  await expect(linkOn(page, "new terms")).toBeFocused();
});

test("words that are still selected can be made bold after Tab leaves the box", async ({ page }) => {
  const box = await openSentence(page);
  const bold = page.getByRole("button", { name: "Bold", exact: true });
  await selectWords(box, "new terms");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(box).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expect(box.locator(".is-bold").last()).toHaveText("new terms");
});

test("line breaks, pasting and Ctrl+Z work in the box", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  await selectWords(box, " Using");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await page.keyboard.type("So: ");
  await expect.poll(() => readSentence(page)).toMatch(/^<strong>No action needed\.<br>So: <\/strong> Using/);
  await page.waitForTimeout(1100);

  await box.press("ControlOrMeta+a");
  await page.evaluate(() =>
    navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob(["<h1>New <i>terms</i></h1>"], { type: "text/html" }),
        "text/plain": new Blob(["New terms"], { type: "text/plain" }),
      }),
    ]),
  );
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => readSentence(page)).toBe("New terms");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toBeFocused();
  await expect(box).toHaveText(/^No action needed\.\s*So:/);

  await box.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(box).toHaveText("");
  await expect(page.frameLocator("#template-frame").locator("[data-edit-selected]")).toHaveAttribute("data-edit-empty", "");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second terms");
  await expect.poll(() => readSentence(page)).toBe("<br>Second terms");
});

test("each place that someone types in is a step for the undo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const undo = page.getByRole("button", { name: "Undo text change" });
  await selectWords(box, "Using");
  await page.keyboard.type("While using");
  await selectWords(box, "Privacy settings");
  await page.keyboard.press("Backspace");
  // The link is gone, so what comes after it is plain.
  await page.keyboard.type("Thanks");
  await expect(box.locator(".is-link")).toHaveCount(0);
  await expect(box).toHaveText(/While using .* Thanks$/);
  await undo.click();
  await expect(box).toHaveText(/While using .* Privacy settings$/);
  await undo.click();
  await expect(box).toHaveText(/needed\. Using .* Privacy settings$/);
});

test("the words stay selected when a button is pressed by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const bold = page.getByRole("button", { name: "Bold", exact: true });
  await selectWords(box, "accept the");
  await page.keyboard.press("Tab");
  await expect(bold).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bold).toBeFocused();
  expect(await page.evaluate(() => String(getSelection()))).toBe("accept the");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(linkOn(page, "accept the")).toBeFocused();
});

test("a phone keyboard that composes words keeps the text and its links", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  const client = await page.context().newCDPSession(page);
  const compose = async (...texts) => {
    for (const text of texts) {
      await client.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    }
    await client.send("Input.insertText", { text: texts.at(-1) });
  };
  await selectWords(box, "Privacy settings");
  await compose("y", "yo", "your");
  await compose(" ", " p", " page");
  await expect(box.locator(".is-link")).toHaveText("your page");
  await box.press("ControlOrMeta+a");
  await compose("N", "Ne", "New");
  await compose(" t", " terms");
  await expect(box.locator("span")).toHaveCount(0);
  await expect.poll(() => readSentence(page)).toBe("New terms");
});

test("a plain text can get a bold word, and a button only keeps its text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page, "policy-update", "Effective Dec 15");
  await selectWords(box, "Dec 15");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(page.getByLabel("Bold color hex value")).toBeVisible();
  await expect.poll(() => readDownload(page)).toContain("Effective <strong>Dec 15</strong>, 2026");

  const buttons = page.locator(".text-box-bar button");
  await page.frameLocator("#template-frame").getByText("Review the changes").click();
  await expect(buttons).toHaveCount(0);
  await page.frameLocator("#template-frame").locator("h1").click();
  await expect(buttons).toHaveText(["Link"]);
});

const LONG_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="100"><rect width="700" height="100" fill="#0f766e"/></svg>`;
const fulfillLogo = (route) =>
  route.fulfill({ contentType: "image/svg+xml", body: LONG_LOGO });
const openLogo = async (page) => {
  await openEditor(page, "price-drop");
  const logo = page.frameLocator("#template-frame").locator("img").first();
  await logo.click();
  return { logo, link: page.getByLabel("Image link", { exact: true }) };
};

// Where to click in the email for a place in some words: between two letters, or before
// the first one.
const findLetter = (page, words, at = 0) =>
  page.locator("#template-frame").evaluate(
    (frame, [text, offset]) => {
      const doc = frame.contentDocument;
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const index = node.data.indexOf(text);
        if (index < 0) continue;
        node.parentElement.scrollIntoView({ block: "center" });
        const range = doc.createRange();
        range.setStart(node, index + offset);
        range.setEnd(node, index + offset + 1);
        const letter = range.getBoundingClientRect();
        const box = frame.getBoundingClientRect();
        const scale = box.width / frame.offsetWidth;
        return {
          x: box.left + (letter.left + 1) * scale,
          y: box.top + (letter.top + letter.height / 2) * scale,
        };
      }
      throw new Error(`"${text}" is not in one piece`);
    },
    [words, at],
  );

// A picture that loads after a place in the email is found moves it away from the click.
// So does the preview, which only fits its height to the pictures once the email has loaded.
const waitForPictures = async (page) => {
  await expect.poll(() => readFrameState(page)).toBe("complete");
  await expect
    .poll(() =>
      page
        .locator("#template-frame")
        .evaluate((frame) => [...frame.contentDocument.images].every(({ complete }) => complete)),
    )
    .toBe(true);
};

// The email is drawn again 150ms after an edit, which moves the place too. This timer is in
// the same page, so it ends after that one, also on a slow machine.
const waitForRedraw = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));

// Call this before looking up a place in the email to click.
const waitUntilStill = async (page) => {
  await waitForEditor(page);
  await waitForRedraw(page);
  await waitForPictures(page);
};

const clickLetter = async (page, words, { at = 0, clickCount = 1 } = {}) => {
  await waitUntilStill(page);
  const { x, y } = await findLetter(page, words, at);
  await page.mouse.click(x, y, { clickCount });
};

// The text before the caret in the box, and the words that are selected.
const readCaret = (box) =>
  box.evaluate((element) => {
    const selection = document.getSelection();
    if (document.activeElement !== element || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    const before = document.createRange();
    before.selectNodeContents(element);
    before.setEnd(range.startContainer, range.startOffset);
    return [before.toString(), selection.toString()];
  });

test("a click on a word puts the caret there, so typing works right away", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "policy-update");
  const box = page.getByLabel("Text", { exact: true });
  const email = page.frameLocator("#template-frame");

  await clickLetter(page, "Using Acme after", { at: 11 });
  await expect(box).toBeFocused();
  expect(await readCaret(box)).toEqual(["No action needed. Using Acme ", ""]);
  await page.keyboard.type("long ");
  await expect(email.getByText("Using Acme long after")).toBeVisible();

  // In a link, also in the email that was drawn again, and typing goes on in the link.
  await clickLetter(page, "Privacy settings", { at: 11 });
  expect((await readCaret(box))[0]).toMatch(/Privacy set$/);
  await page.keyboard.type("X");
  await expect(box.locator(".is-link")).toHaveText("Privacy setXtings");

  // A double-click selects the word, which the next key replaces.
  await clickLetter(page, "needed", { at: 3, clickCount: 2 });
  expect(await readCaret(box)).toEqual(["No action ", "needed"]);
  await page.keyboard.type("required");
  await expect.poll(() => readSentence(page)).toMatch(
    /^<strong>No action required\.<\/strong> Using Acme long after .* <a href="#">Privacy setXtings<\/a>$/,
  );

  // The word is still selected in the email, where a click on a link selects nothing new.
  await clickLetter(page, "required", { at: 3, clickCount: 2 });
  await clickLetter(page, "Privacy setXtings", { at: 3 });
  expect(await readCaret(box)).toEqual([expect.stringMatching(/ Pri$/), ""]);
  await clickLetter(page, "required", { at: 3, clickCount: 3 });
  expect(await readCaret(box)).toEqual(["", await box.textContent()]);
  // A drag from selected words would move them, so first a click that selects nothing.
  await clickLetter(page, "terms");
  const [from, to] = [await findLetter(page, "Using Acme"), await findLetter(page, "Acme long", 4)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  expect(await readCaret(box)).toEqual(["No action required. ", "Using Acme"]);

  // One undo for each place, from the box that the click left the caret in. The caret
  // is behind the word that came back, or where the typed words were.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveText(/^No action needed\./);
  await expect(box).toBeFocused();
  expect(await readCaret(box)).toEqual(["No action needed", ""]);
  await clickLetter(page, "Using Acme");
  await page.keyboard.type("While ");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).not.toHaveText(/While/);
  expect(await readCaret(box)).toEqual(["No action needed. ", ""]);
});

test("a double-click and a drag select words in a link and a button too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "policy-update");
  const box = page.getByLabel("Text", { exact: true });

  // A browser selects nothing there by itself.
  await clickLetter(page, "Privacy settings", { at: 6, clickCount: 2 });
  expect(await readCaret(box)).toEqual([expect.stringMatching(/terms\. $/), "Privacy"]);
  await clickLetter(page, "Review the changes", { at: 8, clickCount: 2 });
  await expect(page.getByRole("heading", { name: "Button" })).toBeVisible();
  expect(await readCaret(box)).toEqual(["Review ", "the"]);
  await clickLetter(page, "Review the changes", { at: 8, clickCount: 3 });
  expect(await readCaret(box)).toEqual(["", "Review the changes"]);

  await clickLetter(page, "Review the changes");
  const [from, to] = [
    await findLetter(page, "Review the changes", 11),
    await findLetter(page, "Review the changes", 7),
  ];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  expect(await readCaret(box)).toEqual(["Review ", "the "]);
  await page.keyboard.type("our ");
  await expect(page.frameLocator("#template-frame").getByText("Review our changes")).toBeVisible();
});

test("a click finds its place after a line break and spaces that someone typed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const box = await openSentence(page);
  await selectWords(box, "Using");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await page.keyboard.type("So:   ");
  await expect.poll(() => readDownload(page)).toMatch(/<br \/>So: {3}Using/);

  await clickLetter(page, "Acme after", { at: 5 });
  expect((await readCaret(box))[0]).toMatch(/needed\. \nSo: {3}Using Acme $/);
  await clickLetter(page, "No action");
  expect(await readCaret(box)).toEqual(["", ""]);
});

test("a button and a heading take the caret too, and a picture leaves the focus alone", async ({
  page,
}) => {
  await openEditor(page, "weekly-report");
  const box = page.getByLabel("Text", { exact: true });
  const email = page.frameLocator("#template-frame");

  await clickLetter(page, "Open dashboard", { at: 5 });
  await expect(page.getByRole("heading", { name: "Button" })).toBeVisible();
  expect(await readCaret(box)).toEqual(["Open ", ""]);
  await page.keyboard.type("your ");
  await expect(email.getByText("Open your dashboard")).toBeVisible();

  // Beside the words, but still on the button.
  await waitUntilStill(page);
  const button = await email.getByText("Open your dashboard").boundingBox();
  await page.mouse.click(button.x + button.width - 3, button.y + button.height / 2);
  expect(await readCaret(box)).toEqual(["Open your dashboard", ""]);

  await email.locator("img").first().click();
  await expect(page.getByRole("heading", { name: "Image" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Image link" })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement.closest("#customize-panel"))).toBeNull();
});

// What the email shows of the typing: where the caret is, against the letters around it, or
// the words that are selected.
const readTyping = (page) =>
  page.locator("#template-frame").evaluate((frame) => {
    const doc = frame.contentDocument;
    const caret = doc.getElementById("edit-caret")?.getBoundingClientRect();
    const words = [...(doc.defaultView.CSS.highlights.get("typing") ?? [])].map(String);
    return { caret: caret && { x: caret.left + 1, y: caret.top + caret.height / 2 }, words };
  });
// The left edge of a letter in the email, in the same pixels.
const readLetter = (page, words, at = 0) =>
  page.locator("#template-frame").evaluate(
    (frame, [text, offset]) => {
      const doc = frame.contentDocument;
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const index = walker.currentNode.data.indexOf(text);
        if (index < 0) continue;
        const range = doc.createRange();
        range.setStart(walker.currentNode, index + offset);
        range.setEnd(walker.currentNode, index + offset + 1);
        const { left, right, top, height } = range.getBoundingClientRect();
        return { left, right, y: top + height / 2 };
      }
      return null;
    },
    [words, at],
  );
const expectCaret = async (page, words, at, side = "left") => {
  await expect
    .poll(async () => {
      const [{ caret }, letter] = [await readTyping(page), await readLetter(page, words, at)];
      if (!caret || !letter) return null;
      return Math.abs(caret.x - letter[side]) < 2 && Math.abs(caret.y - letter.y) < 4;
    })
    .toBe(true);
};

test("the email shows the caret and the selected words, and they follow the typing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "policy-update");
  const box = page.getByLabel("Text", { exact: true });
  expect(await readTyping(page)).toEqual({ words: [] });

  await clickLetter(page, "Using Acme after", { at: 11 });
  await expectCaret(page, "Using Acme after", 11);
  await page.keyboard.type("long ");
  await expectCaret(page, "Using Acme long after", 16);
  await page.keyboard.press("ArrowLeft");
  await expectCaret(page, "Using Acme long after", 15);
  // The caret stays when the whole email is drawn again.
  await waitForRedraw(page);
  await expectCaret(page, "Using Acme long after", 15);

  await clickLetter(page, "needed", { at: 3, clickCount: 2 });
  expect(await readTyping(page)).toEqual({ words: ["needed"] });
  await page.keyboard.type("required");
  await expectCaret(page, "required", 7, "right");
  expect((await readTyping(page)).words).toEqual([]);

  // Where a line wraps, the caret is before the letter that was clicked.
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("word ".repeat(30) + "last");
  await waitForRedraw(page);
  const wrapped = await page.locator("#template-frame").evaluate((frame) => {
    const doc = frame.contentDocument;
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (!walker.nextNode().data.includes("word word"));
    const node = walker.currentNode;
    const topOf = (index) => {
      const range = doc.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      return range.getBoundingClientRect().top;
    };
    const first = node.data.indexOf("word");
    let index = first;
    while (topOf(index) === topOf(first)) index += 5;
    return index - first;
  });
  await clickLetter(page, "word word", { at: wrapped });
  await expectCaret(page, "word word", wrapped);

  // Nothing is left once the focus is elsewhere, or nothing is selected.
  await page.locator('#element-fields .color-row input[type="text"]').first().focus();
  expect(await readTyping(page)).toEqual({ words: [] });
  await box.focus();
  await expect.poll(async () => Boolean((await readTyping(page)).caret)).toBe(true);
  await openBrand(page);
  expect(await readTyping(page)).toEqual({ words: [] });
  expect(await readDownload(page)).not.toMatch(/edit-caret|data-edit/);
});

test("the caret has a place after spaces, on a new line and in an empty text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "replenishment-reminder");
  await clickLetter(page, "Running low?", { at: 3 });
  await page.keyboard.press("End");
  await expectCaret(page, "Running low?", 11, "right");
  const end = await readLetter(page, "Running low?", 11);
  await page.keyboard.type("  ");
  await expect.poll(async () => (await readTyping(page)).caret.x).toBeGreaterThan(end.right + 8);

  await page.keyboard.press("Enter");
  await expect.poll(async () => (await readTyping(page)).caret.y).toBeGreaterThan(end.y + 20);
  await page.keyboard.type("Monday");
  await expectCaret(page, "Monday", 6, "right");

  const first = await readLetter(page, "Running low?");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect
    .poll(async () => {
      const { x, y } = (await readTyping(page)).caret;
      return Math.abs(x - first.left) < 2 && Math.abs(y - first.y) < 4;
    })
    .toBe(true);
  await page.keyboard.type("New");
  await expectCaret(page, "New", 2, "right");

  // On a button, the caret has the color of its words.
  await clickLetter(page, "Reorder all", { at: 4 });
  await expectCaret(page, "Reorder all", 4);
  await expect(page.frameLocator("#template-frame").locator("#edit-caret")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
});

test("a drag past the end of a text and a click with Shift select in that text", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "policy-update");
  const box = page.getByLabel("Text", { exact: true });
  const drag = async (from, x, y) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
  };

  await clickLetter(page, "Billing disputes", { at: 8 });
  const word = await findLetter(page, "Billing disputes", 8);
  await drag(word, word.x - 120, word.y);
  expect(await readCaret(box)).toEqual(["", "Billing "]);
  await drag(word, word.x, word.y + 90);
  expect(await readCaret(box)).toEqual(["Billing ", "disputes"]);
  // Out of the email, over the panel.
  await drag(word, 1100, word.y);
  expect(await readCaret(box)).toEqual(["Billing ", "disputes"]);
  expect(await readTyping(page)).toEqual({ words: ["disputes"] });

  await clickLetter(page, "Review the changes", { at: 7 });
  const label = await findLetter(page, "Review the changes", 7);
  await drag(label, label.x, label.y + 70);
  await expect(page.getByRole("heading", { name: "Button" })).toBeVisible();
  expect(await readCaret(box)).toEqual(["Review ", "the changes"]);

  // From the caret, and not from where the last click was.
  await clickLetter(page, "Using Acme");
  await page.keyboard.type("Still ");
  await page.keyboard.down("Shift");
  await clickLetter(page, "Privacy settings", { at: 7 });
  await page.keyboard.up("Shift");
  const [before, selected] = await readCaret(box);
  expect(before).toBe("No action needed. Still ");
  expect(selected).toMatch(/^Using Acme .* Privacy$/);
});

test("Home, End, Up and Down go by the lines of the email after a click there", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openEditor(page, "policy-update");
  const box = page.getByLabel("Text", { exact: true });
  await clickLetter(page, "No action", { at: 3 });
  const readLine = async () => {
    const { caret } = await readTyping(page);
    return caret.y;
  };
  const first = await readLine();
  await page.keyboard.press("End");
  expect(await readLine()).toBeCloseTo(first, 0);
  const [end] = await readCaret(box);
  expect(end.length).toBeGreaterThan(20);
  await page.keyboard.press("ArrowDown");
  expect(await readLine()).toBeGreaterThan(first + 10);
  await page.keyboard.press("Home");
  // The line starts behind the space that the last one ends with.
  expect((await readCaret(box))[0].trimEnd()).toBe(end.trimEnd());
  await page.keyboard.press("Shift+ArrowUp");
  expect((await readCaret(box))[1].trimEnd()).toBe(end.trimEnd());
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  expect(await readCaret(box)).toEqual(["", ""]);
});

test("a selected space can't be bold or a link, and stays one space", async ({ page }) => {
  const box = await openSentence(page);
  const text = await box.textContent();
  await clickLetter(page, "Using Acme after", { at: 5 });
  await page.keyboard.press("Shift+ArrowRight");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText("Select some words first")).toBeVisible();
  expect(await box.textContent()).toBe(text);
});

test("the pointer shows which parts of the email are text", async ({ page }) => {
  await openEditor(page, "policy-update");
  const email = page.frameLocator("#template-frame");
  await expect(email.locator("h1")).toHaveCSS("cursor", "text");
  await expect(email.getByRole("link", { name: "Privacy settings" })).toHaveCSS("cursor", "text");
  await expect(email.getByRole("link", { name: "Review the changes" })).toHaveCSS("cursor", "text");
  await expect(email.locator("img[data-edit-id]").first()).toHaveCSS("cursor", "pointer");

  await email.locator("h1").hover();
  await expect(email.locator("h1")).toHaveCSS("box-shadow", /9999px/);
  // The tint would change how a color looks that someone is choosing.
  await email.locator("h1").click();
  await expect(email.locator("h1")).not.toHaveCSS("box-shadow", /9999px/);
});

test("a click far down a long text shows the caret in the box", async ({ page }) => {
  await openEditor(page, "music-event-promotion");
  const box = page.getByLabel("Text", { exact: true });
  const words = await page
    .frameLocator("#template-frame")
    .getByText(/^\s*Coldplayyy is a British/)
    .evaluate((element) => element.textContent.trim().split(/\s+/).slice(-3).join(" "));
  await clickLetter(page, words);
  await expect(box).toBeFocused();
  const [caret, frame] = await box.evaluate((element) => {
    const [rect] = document.getSelection().getRangeAt(0).getClientRects();
    const { top, bottom } = element.getBoundingClientRect();
    return [[rect.top, rect.bottom], [top, bottom]];
  });
  expect(caret[0]).toBeGreaterThanOrEqual(frame[0]);
  expect(caret[1]).toBeLessThanOrEqual(frame[1]);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 664 } });

  test("a tap opens the text without the keyboard", async ({ page }) => {
    await openEditor(page, "weekly-report");
    await expect.poll(() => readFrameState(page)).toBe("complete");
    const text = page.frameLocator("#template-frame").getByText("Top pages");
    await text.scrollIntoViewIfNeeded();
    await text.tap();
    const box = page.getByLabel("Text", { exact: true });
    await expect(box).toHaveText("Top pages");
    await expect(box).not.toBeFocused();

    // Safari on iPhone ignores a tap on a text without this pointer.
    await expect(text).toHaveCSS("cursor", "pointer");
    await box.tap();
    await page.keyboard.type("!");
    expect(await readTyping(page)).toEqual({ words: [] });
  });

  test("one tap goes back to the steps after typing, and leaves no outline", async ({ page }) => {
    // Tall enough for the panel to grow when the section buttons come back.
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditor(page, "weekly-report");
    const heading = page.frameLocator("#template-frame").locator("h1");
    const back = page.locator("#show-email");
    const outlined = page
      .frameLocator("#template-frame")
      .locator("[data-edit-hover], [data-edit-selected], [data-edit-section]");
    await heading.tap();
    await expect(heading).toHaveAttribute("data-edit-selected");
    // A finger that is gone hovers over nothing.
    await expect(heading).not.toHaveAttribute("data-edit-hover");
    await back.tap();
    await expect(back).toBeHidden();
    await expect(outlined).toHaveCount(0);

    await heading.tap();
    const box = page.getByLabel("Text", { exact: true });
    await box.tap();
    await box.fill("A good week");
    await expect(page.locator("#section-controls")).toBeHidden();
    await back.tap();
    await expect(back).toBeHidden();
    await expect(outlined).toHaveCount(0);

    // Anything else in the panel takes the first tap too.
    await heading.tap();
    await box.tap();
    await page.keyboard.type("!");
    await page.getByRole("button", { name: "Reset text", exact: true }).tap();
    await expect(box).not.toHaveText(/A good week/);
    await expect(page.locator("#section-controls")).toBeVisible();
  });

  test("the section buttons come back when a press ends over the email", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openEditor(page, "weekly-report");
    // A mouse on a touch screen puts the caret in the text right away.
    await page.frameLocator("#template-frame").locator("h1").click();
    await expect(page.getByLabel("Text", { exact: true })).toBeFocused();
    await expect(page.locator("#section-controls")).toBeHidden();
    await page.locator("#panel-title").hover();
    await page.mouse.down();
    await page.mouse.move(195, 200, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator("#section-controls")).toBeVisible();

    await page.frameLocator("#template-frame").locator("h1").click();
    await page.locator("#show-email").click();
    await expect(page.locator("#panel-title")).toBeHidden();
  });
});

test("a new logo fits, in the email, the download and on the next visit", async ({
  page,
  context,
}) => {
  await context.route("https://logo.example/**", fulfillLogo);
  const { logo, link } = await openLogo(page);
  await link.fill("https://logo.example/long.png");
  await expect(logo).toHaveCSS("width", "97px");
  await expect(logo).toHaveCSS("height", /^13\.8/);
  await expect(link).toHaveValue("https://logo.example/long.png");
  await expect(page.locator("#element-fields .customize-error:visible")).toHaveCount(0);
  await expectChanges(page, 1);
  await expect.poll(() => readDownload(page)).toContain('width="97"');

  await reloadEditor(page);
  await expect(logo).toHaveCSS("width", "97px");
  await logo.click();
  await page.getByRole("button", { name: "Reset image link" }).click();
  await expect(logo).toHaveCSS("width", "56px");
  await page.getByRole("button", { name: "Undo image link reset" }).click();
  await expect(logo).toHaveCSS("width", "97px");
});

test("a new logo never shows in the size of the old one", async ({ page, context }) => {
  await context.route("https://logo.example/**", fulfillLogo);
  await openEditor(page, "abandoned-cart");
  const logo = page.frameLocator("#template-frame").locator("img").first();
  await logo.click();
  // The file turns the outline of this picture off.
  await expect(logo).toHaveCSS("outline-style", "solid");
  await page.evaluate(() => {
    window.widths = [];
    const watch = () => {
      const image = document.getElementById("template-frame").contentDocument.images[0];
      if (image?.src.includes("logo.example") && image.complete) window.widths.push(image.width);
      requestAnimationFrame(watch);
    };
    watch();
  });
  await page.getByLabel("Image link", { exact: true }).fill("https://logo.example/long.png");
  await expect(logo).toHaveCSS("width", "208px");
  await page.waitForTimeout(700);
  expect([...new Set(await page.evaluate(() => window.widths))]).toEqual([208]);
});

test("a download and a copy wait for the size of a new logo", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://logo.example/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await fulfillLogo(route);
  });
  const { link } = await openLogo(page);
  await link.fill("https://logo.example/one.png");
  await openStep(page, "get");
  const downloading = page.waitForEvent("download");
  await page.locator("#download-link").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("price-drop.html");
  expect(readFileSync(await download.path(), "utf8")).toContain('width="97"');

  await page.frameLocator("#template-frame").locator("img").first().click();
  await link.fill("https://logo.example/two.png");
  await copyHtml(page);
  await expect(page.locator("#copy-html")).toHaveText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("two.png");
  expect(copied).toContain('width="97"');
});

test("a picture that does not load, or that Outlook leaves out, gets a warning", async ({
  page,
  context,
}) => {
  await context.route("https://logo.example/**", (route) =>
    route.request().url().includes("missing") ? route.fulfill({ status: 404 }) : fulfillLogo(route),
  );
  const { logo, link } = await openLogo(page);
  const warning = page.locator("#element-fields .customize-error:visible");
  await link.fill("https://logo.example/missing.png");
  await expect(warning).toHaveText("This picture didn't load. Check the address.");
  await expect(link).toBeFocused();

  await link.fill("https://logo.example/logo.png");
  await expect(warning).toHaveCount(0);
  await link.fill("https://logo.example/logo.svg");
  await expect(warning).toHaveText("Some versions of Outlook don't show SVG pictures. Use a PNG.");
  await expect(logo).toHaveCSS("width", "97px");

  await link.fill("C:\\logos\\logo.png");
  await expect(warning).toContainText("This file is on your computer");

  // An email tool fills these in, so there is nothing to load.
  await link.fill("https://logo.example/{{ missing }}.png");
  await expect(warning).toHaveCount(0);
  await page.waitForTimeout(1500);
  await expect(warning).toHaveCount(0);
});

test("a new logo changes its description, unless people wrote their own", async ({
  page,
  context,
}) => {
  await context.route("https://logo.example/**", fulfillLogo);
  const { logo, link } = await openLogo(page);
  const description = page.getByLabel("Description", { exact: true });
  await expect(description).toHaveValue("acme");
  await link.pressSequentially("x");
  await expect(description).toHaveValue("Logo");
  await expect(link).toBeFocused();
  await link.fill("https://logo.example/long.png");
  await expect(logo).toHaveAttribute("alt", "Logo");

  await openBrand(page);
  await page.getByLabel("Company name", { exact: true }).fill("Nova");
  await logo.click();
  await expect(description).toHaveValue("Nova");
  await expect.poll(() => readDownload(page)).toContain('alt="Nova"');
  await description.fill("Nova shoes");
  await link.fill("https://logo.example/other.png");
  await expect(description).toHaveValue("Nova shoes");
  await page.getByRole("button", { name: "Reset description" }).click();
  await expect(description).toHaveValue("Nova");
});

const openLogos = async (page, context, template) => {
  await context.route("https://logo.example/**", (route) =>
    route.request().url().includes("missing") ? route.fulfill({ status: 404 }) : fulfillLogo(route),
  );
  await openEditor(page, template);
  const logos = page
    .frameLocator("#template-frame")
    .locator('img[src*="/acme"], img[src*="logo.example"]');
  await logos.first().click();
  return {
    logos,
    link: page.getByLabel("Image link", { exact: true }),
    offer: page.locator("#element-fields .logo-offer"),
  };
};

test("a new logo can replace the company's other one too, but not those of other brands", async ({
  page,
  context,
}) => {
  const { logos, link, offer } = await openLogos(page, context, "shopping-deals");
  await expect(offer).toBeHidden();
  await link.fill("https://logo.example/missing.png");
  await expect(page.locator("#element-fields .customize-error:visible")).toHaveCount(1);
  await expect(offer).toBeHidden();

  await link.fill("https://logo.example/one.png");
  await expect(offer).toContainText("There's another Acme logo further down.");
  await expect(link).toBeFocused();
  await offer.getByRole("button", { name: "Show it" }).click();
  await expect(logos.last()).toBeInViewport();
  await expect(logos.last()).toHaveAttribute("src", /acme_white/);

  await offer.getByRole("button", { name: "Replace it too" }).press("Enter");
  await expect(offer).toHaveText(
    "Both logos are yours now. The 5 Acme logos left are placeholders for other brands.",
  );
  await expect(offer.locator("p")).toBeFocused();
  await expect(logos.last()).toHaveAttribute("src", "https://logo.example/one.png");
  await expect(page.frameLocator("#template-frame").locator('img[src*="/acme"]')).toHaveCount(5);

  await page.getByRole("button", { name: "Undo other logo change" }).click();
  await expect(logos.last()).toHaveAttribute("src", /acme_white/);
  await expect(logos.first()).toHaveAttribute("src", "https://logo.example/one.png");
  await offer.getByRole("button", { name: "Replace it too" }).click();

  // A later picture is offered again, for the logo that has the last one.
  await link.fill("https://logo.example/two.png");
  await expect(offer).toContainText("The logo further down still has your last picture.");
  await offer.getByRole("button", { name: "Replace it too" }).click();
  await expect.poll(() => readDownload(page)).not.toContain("one.png");
});

test("a logo on another background asks for another version", async ({ page, context }) => {
  const { logos, link, offer } = await openLogos(page, context, "gift-card");
  await link.fill("https://logo.example/dark.png");
  await expect(offer).toContainText("It's on a dark background, so a light version of yours");
  await offer.getByRole("button", { name: "Add a light one" }).click();
  await expect(logos.nth(1)).toHaveAttribute("data-edit-selected", "");
  await expect(link).toBeFocused();
  await expect(link).toHaveValue(/acme_white/);
  await expect(offer).toHaveText("Paste the address of a light version of your logo here.");
  await link.fill("https://logo.example/light.png");
  await expect(offer).toBeHidden();
  await expect(logos.nth(1)).toHaveAttribute("src", "https://logo.example/light.png");

  await page.getByRole("button", { name: "Reset image link" }).click();
  await logos.first().click();
  await offer.getByRole("button", { name: "Use this one" }).click();
  await expect(offer).toHaveText("Both logos are yours now.");
  await expect(logos.nth(1)).toHaveAttribute("src", "https://logo.example/dark.png");

  // The top one has the right version already.
  await logos.nth(1).click();
  await link.fill("https://logo.example/light.png");
  await expect(logos.nth(1)).toHaveAttribute("src", "https://logo.example/light.png");
  await expect(offer).toBeHidden();
});

test("the menu goes under the logo in a shipping email on a phone", async ({ page, context }) => {
  await context.route("https://logo.example/**", fulfillLogo);
  await openEditor(page, "shipping-confirmation");
  const email = page.frameLocator("#template-frame");
  const logo = email.locator("img").first();
  const menu = email.getByText("Store", { exact: true });
  await logo.click();
  await page.getByLabel("Image link", { exact: true }).fill("https://logo.example/long.png");
  await expect(logo).toHaveCSS("width", "97px");
  const isBeside = async () => (await menu.boundingBox()).x > (await logo.boundingBox()).x + 97;
  expect(await isBeside()).toBe(true);
  await showView(page, '[data-viewport="mobile"]');
  await expect.poll(isBeside).toBe(false);
  await expect(logo).toHaveCSS("width", "97px");
});

// Gmail's app leaves out all styles in the head for some accounts.
test("Shopping Deals fits a small phone in an app that ignores phone styles", async ({ page }) => {
  const html = readFileSync(new URL("../templates/shopping-deals.html", import.meta.url), "utf8");
  await page.setContent(html.replace(/<style[\s\S]*?<\/style>/g, ""));
  for (const width of [320, 360, 412]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

// Logos by the first word of their file name, on a website that lets the browser read
// them. The ones on "closed.example" can be shown, but not read.
const serveLogos = async (context) => {
  const draw = (color) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="60"><path fill="${color}" d="M10 10h80v40h-80zM110 10h80v40h-80zM210 10h80v40h-80z"/></svg>`;
  await context.route(/^https:\/\/(?:open|closed)\.example\//, (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname === "closed.example" && route.request().resourceType() === "fetch") {
      return route.abort();
    }
    return route.fulfill({
      contentType: "image/svg+xml",
      headers: { "access-control-allow-origin": "*" },
      body: draw(pathname.startsWith("/dark") ? "#111827" : "#ffffff"),
    });
  });
};

test("a brand color says which texts it makes hard to read, and fixes them", async ({ page }) => {
  await openEditor(page, "shopping-deals");
  const check = page.locator("#read-check");
  const note = page.locator("#element-fields .read-note:visible");
  const color = page.getByLabel("Brand color hex value");
  await expect(color).toBeVisible();
  await expect(check).toBeHidden();

  await color.fill("#6d28d9");
  await expect(check).toContainText("5 pieces of text are hard to read");
  await expect(note).toHaveCount(0);
  await check.getByRole("button", { name: "Show text" }).click();
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveText("40%");
  await expect(note).toContainText("A lighter shade works better.");

  await note.getByRole("button", { name: "Fix this one" }).click();
  await expect(check).toContainText("4 pieces of text are hard to read");
  await expect(note).toContainText("This text is easy to read now.");
  await check.getByRole("button", { name: "Next text" }).click();
  await expect(page.getByRole("textbox", { name: "Text", exact: true })).toHaveText("15% OFF");
  await expect(note.getByRole("button", { name: "Fix all 4 texts" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note).toHaveText("All 4 texts are easy to read now.");
  await expect(note.locator("p")).toBeFocused();
  await expect(check).toHaveText(/Your changes are easy to read/);
  await expect(check.getByRole("button")).toBeHidden();
  await expect(color).toHaveValue("#6d28d9");

  await page.getByRole("button", { name: "Undo text colors change" }).click();
  await expect(check).toContainText("4 pieces of text are hard to read");
  await resetAll(page);
  await expect(check).toBeHidden();
});

test("the color of a text that is all bold can be fixed, and later edits are kept", async ({
  page,
}) => {
  await openEditor(page, "policy-update");
  const email = page.frameLocator("#template-frame");
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  const color = page.getByLabel("Text color hex value");
  await email.getByText("Effective Dec 15, 2026").click();
  await text.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "Bold" }).click();
  await color.fill("#ffffff");
  await openHeading(page);
  await color.fill("#ffffff");
  await page.getByRole("button", { name: "Fix both texts" }).click();
  await expect(page.getByText("Both texts are easy to read now.")).toBeVisible();
  await text.fill("Our new terms");
  await expect.poll(() => readDownload(page)).toContain("Our new terms");

  await reloadEditor(page);
  await expect(email.getByRole("heading", { name: "Our new terms" })).toBeVisible();
  await email.getByText("Effective Dec 15, 2026").click();
  await expect(color).toHaveValue("#1f1f1f");
});

test("a second click after a fix does not reach the section buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await openEditor(page, "price-drop");
  await page.getByLabel("Brand color hex value").fill("#ffe14d");
  await page.frameLocator("#template-frame").getByText("Shop now").click();
  const buttons = page.locator("#section-buttons");
  const before = await buttons.boundingBox();
  await page.getByRole("button", { name: "Fix this one" }).click();
  await expect(page.getByText("This text is easy to read now.")).toBeVisible();
  expect(await buttons.boundingBox()).toEqual(before);
});

test("what is hard to read is still there on the next visit", async ({ page }) => {
  await openEditor(page, "supabase-confirm-signup");
  const check = page.locator("#read-check");
  await page.getByLabel("Brand color hex value").fill("#facc15");
  await expect(check).toContainText("1 piece of text is hard to read");
  await reloadEditor(page);
  await expect(check).toContainText("1 piece of text is hard to read");
  await check.getByRole("button", { name: "Show text" }).click();
  const note = page.locator("#element-fields .read-note:visible");
  await expect(note).toContainText("Dark text works better.");
  await note.getByRole("button", { name: "Fix it" }).click();
  await expect(page.getByLabel("Text color hex value")).toHaveValue("#1f1f1f");
});

test("a dark logo on a dark background asks for a light one", async ({ page, context }) => {
  await serveLogos(context);
  const { link, offer } = await openLogos(page, context, "shopping-deals");
  const check = page.locator("#read-check");
  const note = page.locator("#element-fields .read-note:visible");
  await link.fill("https://open.example/dark.svg");
  await expect(check).toContainText("1 logo is hard to read");
  await expect(note).toContainText("Paste the address of a light version.");
  await expect(offer).toBeHidden();

  await link.fill("https://open.example/light.svg");
  await expect(check).toContainText("Your changes are easy to read");
  await expect(note).toHaveCount(0);
  await expect(offer).toContainText("There's another Acme logo further down.");

  await link.fill("https://closed.example/dark.svg");
  await expect(note).toContainText("We can't check this logo from here.");
  await expect(check).toContainText("1 logo isn't checked");
});

test("a dark logo that is put on a dark background too is counted there", async ({
  page,
  context,
}) => {
  await serveLogos(context);
  const { link, offer } = await openLogos(page, context, "gift-card");
  const check = page.locator("#read-check");
  await link.fill("https://open.example/dark.svg");
  await offer.getByRole("button", { name: "Use this one" }).click();
  await expect(offer).toHaveText(
    "Both logos are yours now. The other one is hard to read on its dark background.",
  );
  await check.getByRole("button", { name: "Show logo" }).click();
  await expect(link).toBeFocused();
  await expect(page.locator("#element-fields .read-note:visible")).toContainText(
    "This logo is hard to read here.",
  );
  await link.fill("https://open.example/light.svg");
  await expect(check).toContainText("Your changes are easy to read");
});

const openLogoSetting = async (page, context, template) => {
  await serveLogos(context);
  await openEditor(page, template);
  const setting = page.locator("#email-logo");
  return {
    setting,
    link: page.getByLabel("Logo", { exact: true }),
    thumb: setting.locator("img"),
    note: setting.locator(".field-note:not(.logo-tip)"),
    logos: page.frameLocator("#template-frame").locator('img[src*="/acme"], img[src*=".example"]'),
  };
};

test("the logo can be changed, cleared, undone and reset in the editor", async ({
  page,
  context,
}) => {
  const { setting, link, thumb, note, logos } = await openLogoSetting(page, context, "price-drop");
  const reset = page.getByRole("button", { name: "Reset logo" });
  await expect(thumb).toHaveAttribute("src", /acme\.png/);
  await expect(link).toHaveValue("");
  await expect(note).toBeHidden();
  await expect(reset).toBeHidden();

  await link.fill("https://open.example/dark.png");
  await expect(logos.first()).toHaveAttribute("src", "https://open.example/dark.png");
  await expect(thumb).toHaveAttribute("src", "https://open.example/dark.png");
  await expect(link).toBeFocused();
  await expect(setting.locator(".offer:visible, .customize-error:visible")).toHaveCount(0);
  await expect.poll(() => readDownload(page)).toContain("https://open.example/dark.png");

  // The field of the logo itself has the same link.
  await logos.first().click();
  await expect(page.getByLabel("Image link", { exact: true })).toHaveValue(/dark/);
  await expect(setting).toBeHidden();
  await openBrand(page);
  await expect(link).toHaveValue("https://open.example/dark.png");

  // Changes within a second are one step for the undo.
  await page.waitForTimeout(1000);
  await link.fill("");
  await expect(logos.first()).toHaveAttribute("src", /acme\.png/);
  await expect(page.locator("#change-status")).toContainText("No changes");
  await link.press("ControlOrMeta+z");
  await expect(link).toHaveValue("https://open.example/dark.png");
  await expect(link).toBeFocused();
  await reset.press("Enter");
  await expect(link).toHaveValue("");
  await expect(link).toBeFocused();
  await expect(reset).toBeHidden();
  await page.getByRole("button", { name: "Undo logo reset" }).click();
  await expect(link).toHaveValue("https://open.example/dark.png");

  await reloadEditor(page);
  await expect(link).toHaveValue("https://open.example/dark.png");
  await expect(thumb).toHaveAttribute("src", "https://open.example/dark.png");
});

test("the logo setting says how to get a link, until there is one", async ({ page, context }) => {
  const { setting, link } = await openLogoSetting(page, context, "price-drop");
  await context.route("https://drive.google.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "A page" }),
  );
  const tip = setting.locator(".logo-tip");
  const warning = setting.locator(".customize-error:visible");
  await expect(tip).toHaveText(
    "Only have a file? Upload it to your website or email tool, then copy its link.",
  );
  await expect(link).toHaveAccessibleDescription(/^Only have a file/);
  await link.fill("https://open.example/dark.png");
  await expect(tip).toBeHidden();
  await expect(warning).toHaveCount(0);

  await link.fill("https://drive.google.com/file/d/1aB2/view?usp=sharing");
  await expect(warning).toContainText("Google Drive links don't work in emails.");
  await expect(tip).toBeHidden();
  await page.getByRole("button", { name: "Reset logo" }).click();
  await expect(tip).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test("the logo setting says what is wrong with a link", async ({ page, context }) => {
  const { setting, link, thumb } = await openLogoSetting(page, context, "login-alert");
  await context.route("https://logo.example/**", (route) => route.fulfill({ status: 404 }));
  const warning = setting.locator(".customize-error:visible");
  await link.fill("open.example/dark.png");
  await expect(warning).toHaveText("Add https:// so this link works.");
  await expect(thumb).toBeHidden();
  await link.fill("https://logo.example/missing.png");
  await expect(warning).toHaveText("This picture didn't load. Check the address.");
  await link.fill("https://open.example/dark.png");
  await expect(setting.locator(".read-note")).toContainText("Paste the address of a light version.");
  await link.fill("https://open.example/light.png");
  await expect(setting.locator(".read-note")).toBeHidden();
});

test("the logo setting changes all logos of the company, and asks for another version", async ({
  page,
  context,
}) => {
  const { setting, link, note, logos } = await openLogoSetting(page, context, "shopping-deals");
  await expect(note).toHaveText("Used in 2 places in this email.");
  await link.fill("https://open.example/light.png");
  await expect(note).toHaveText(
    "Changed in 2 places. The 5 Acme logos left are placeholders for other brands.",
  );
  await expect(logos.last()).toHaveAttribute("src", "https://open.example/light.png");
  await expect(logos.nth(1)).toHaveAttribute("src", /acme/);

  await openEditor(page, "gift-card");
  await page.getByRole("button", { name: "Not now" }).click();
  await link.fill("https://open.example/dark.png");
  const offer = setting.locator(".logo-offer");
  await expect(offer).toContainText("so a light version of yours shows best");
  await expect(note).toBeHidden();
  await offer.getByRole("button", { name: "Add a light one" }).click();
  const imageLink = page.getByLabel("Image link", { exact: true });
  await expect(imageLink).toBeFocused();
  await imageLink.fill("https://open.example/light.png");
  await expect(logos.last()).toHaveAttribute("src", "https://open.example/light.png");
  await openBrand(page);
  await expect(offer).toBeHidden();
  await expect(note).toHaveText("Changed in 2 places.");
  await expect(link).toHaveValue("https://open.example/dark.png");
  await page.getByRole("button", { name: "Reset logo" }).click();
  await expect(logos.last()).toHaveAttribute("src", /acme_white/);
  await expect(note).toHaveText("Used in 2 places in this email.");
});

test("a brand color moves no field while someone types it", async ({ page, context }) => {
  const { setting, link } = await openLogoSetting(page, context, "purchase-confirmation");
  const color = page.getByLabel("Brand color hex value");
  await link.fill("https://open.example/light.png");
  await expect(link).toHaveValue(/light/);
  const before = await color.boundingBox();
  await color.fill("#f5f5f5");
  await expect(page.locator("#read-check")).toContainText("hard to read");
  expect(await color.boundingBox()).toEqual(before);
  await color.press("Tab");
  await expect(setting.locator(".read-note")).toContainText("This logo is hard to read here.");
});

test("a warning about the logo leaves its link in view on a phone", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  const { setting, link } = await openLogoSetting(page, context, "login-alert");
  await page.getByRole("button", { name: "Edit this email" }).click();
  await link.fill("https://open.example/dark.png");
  await expect(setting.locator(".read-note")).toBeInViewport({ ratio: 0.5 });
  await expect(link).toBeInViewport({ ratio: 1 });
});

test("an email without a logo has no field for it", async ({ page, context }) => {
  const { link } = await openLogoSetting(page, context, "better-auth-magic-link");
  await expect(page.getByLabel("Company name", { exact: true })).toHaveValue("Acme");
  await expect(link).toHaveCount(0);
});

test("the next email offers the logo with the brand", async ({ page, context }) => {
  const { link, thumb, logos } = await openLogoSetting(page, context, "price-drop");
  const offer = page.locator("#brand-offer");
  await link.fill("https://open.example/dark.png");
  await expect(thumb).toHaveAttribute("src", /dark/);
  await expect(logos.first()).toHaveAttribute("src", /dark/);
  await openEditor(page, "referral");
  await expect(offer).toContainText("Use your logo here too?");
  await page.getByRole("button", { name: "Use my logo" }).click();
  await expect(offer).toHaveText("Your logo is in this email now.");
  await expect(logos.first()).toHaveAttribute("src", "https://open.example/dark.png");
  await page.waitForTimeout(500);
  await expect(offer).toHaveText("Your logo is in this email now.");

  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  await openEditor(page, "birthday");
  await expect(offer).toContainText("Use your brand here too?");
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveText("LumenUse my brand");
  // The logo is not in the line, but it comes along and fits right away.
  await page.getByRole("button", { name: "Use my brand" }).click();
  await expect(offer).toHaveText("Your name and logo are in this email now.");
  await expect(logos.first()).toHaveAttribute("src", /dark/);
  await openEditor(page, "back-in-stock");
  await page.getByRole("button", { name: "Use my brand" }).click();
  await expect(offer).toHaveText("Your name and logo are in this email now.");
  await page.getByRole("button", { name: "Undo your brand" }).click();
  await expect(logos.first()).toHaveAttribute("src", /acme/);
  await expect(offer).toContainText("Use your brand here too?");

  // A logo that was taken off its website is not offered.
  await context.route("https://open.example/**", (route) => route.fulfill({ status: 404 }));
  await openEditor(page, "webinar-invitation");
  await expect(offer).toContainText("Use your company name here too?");
  await expect(offer.locator("img")).toHaveCount(0);
});

test("what is said about the logo stays right while a brand color is typed, and after an undo", async ({
  page,
  context,
}) => {
  const { setting, link } = await openLogoSetting(page, context, "login-alert");
  const color = page.getByLabel("Brand color hex value");
  const warning = setting.locator(".read-note");
  await link.fill("https://open.example/dark.png");
  await expect(warning).toBeVisible();
  const before = await color.boundingBox();
  await color.fill("#fde68a");
  await expect(warning).toBeHidden();
  expect(await color.boundingBox()).toEqual(before);
  await page.getByLabel("Company name", { exact: true }).click();
  await expect.poll(async () => (await color.boundingBox()).y).toBeLessThan(before.y);

  await openEditor(page, "gift-card");
  await link.fill("https://open.example/dark.png");
  await setting.getByRole("button", { name: "Use this one" }).click();
  await expect(setting.locator(".logo-offer")).toContainText("Both logos are yours now.");
  await color.press("ControlOrMeta+z");
  await expect(color).toBeFocused();
  await expect(setting.getByRole("button", { name: "Use this one" })).toBeVisible();
});

test("the brand offer goes once a logo is put in, and comes back when that is undone", async ({
  page,
  context,
}) => {
  const { link, logos } = await openLogoSetting(page, context, "price-drop");
  const offer = page.locator("#brand-offer");
  await link.fill("https://open.example/dark.png");
  await expect(logos.first()).toHaveAttribute("src", /dark/);
  await openEditor(page, "birthday");
  await expect(offer).toContainText("Use your logo here too?");
  await link.fill("https://open.example/dark-2.png");
  await expect(offer).toBeHidden();
  await expect(link).toBeFocused();
  await link.press("ControlOrMeta+z");
  await expect(offer).toContainText("Use your logo here too?");
  await page.getByRole("button", { name: "Use my logo" }).click();
  await page.getByLabel("Company name", { exact: true }).press("ControlOrMeta+z");
  await expect(offer).toContainText("Use your logo here too?");
});

test("a second logo that can't be checked, or is still the old one, is mentioned", async ({
  page,
  context,
}) => {
  const { setting, link } = await openLogoSetting(page, context, "gift-card");
  await page.getByLabel("Company name", { exact: true }).fill("Lumen");
  const nameNote = page.locator("#company-name-note");
  await expect(nameNote).toContainText("The logo still says Acme.");
  await link.fill("https://closed.example/dark.png");
  await expect(nameNote).toContainText("One of the logos still says Acme.");
  await setting.getByRole("button", { name: "Use this one" }).click();
  await expect(setting.locator(".logo-offer")).toHaveText(
    "Both logos are yours now. We can't check the other one from here. Its background is dark, so a light version works best.",
  );
  await expect(nameNote).not.toContainText("Acme");
});

test("typing over a login code warns about it, and one click puts it back", async ({ page }) => {
  await openEditor(page, "supabase-email-otp");
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  const box = page.locator(".lost-note");
  await page.frameLocator("#template-frame").getByText("{{ .Token }}").click();
  await expect(box).toBeHidden();
  await text.fill("123456");
  await expect(box).toContainText("Everyone would get this same code.");
  await expect(box).toContainText(/Supabase puts the real code where {{\s\.Token\s}} was\./);

  // It is still there on the next visit.
  await expect.poll(() => readDownload(page)).toContain("123456");
  await reloadEditor(page);
  await page.frameLocator("#template-frame").getByText("123456").click();
  await expect(box).toContainText("Everyone would get this same code.");
  await text.fill("");
  await expect(box).toContainText("The real code is missing here.");

  await box.getByRole("button", { name: /^Put {{\s\.Token\s}} back$/ }).press("Enter");
  await expect(box).toHaveText("The real code is back here.");
  await expect(box.locator("p")).toBeFocused();
  await expect(text).toHaveText("{{ .Token }}");
  await expect.poll(() => readDownload(page)).toContain("{{ .Token }}");

  await page.locator("#undo").click();
  await expect(box).toContainText("The real code is missing here.");
  await page.locator("#undo").click();
  await expect(box).toContainText("Everyone would get this same code.");
  await page.getByRole("button", { name: "Reset Text" }).click();
  await expect(box).toBeHidden();
});

test("a new address on a personal link gets one warning, with a way back", async ({ page }) => {
  await openEditor(page, "better-auth-magic-link");
  const email = page.frameLocator("#template-frame");
  const link = page.getByLabel("Link", { exact: true });
  const field = page.locator(".field", { has: link });
  const box = field.locator(".lost-note");
  await email.getByRole("link").first().click();
  for (const value of ["#", "myapp.example", "https://myapp.example/login"]) {
    await link.fill(value);
    await expect(box).toContainText("Everyone would get this same link.");
    await expect(box).toContainText("Your app puts the real link where ${url} was.");
    await expect(field.locator(".customize-error")).toBeHidden();
    await expect(field.locator(".link-note")).toBeHidden();
  }
  // The text that still has the link is not told to match the new one.
  await email.getByText("${url}").click();
  await expect(page.getByText("The button lost this link.")).toBeVisible();
  await expect(page.locator(".lost-note:visible")).toHaveCount(0);
  await email.getByRole("link").first().click();
  await link.fill("");
  await expect(box).toContainText("The real link is missing here.");
  await box.getByRole("button", { name: "Put ${url} back" }).click();
  await expect(link).toHaveValue("${url}");
  await expect(box).toHaveText("The real link is back here.");
});

test("the address of the site, and words in place of the written link, get no warning", async ({
  page,
}) => {
  const email = page.frameLocator("#template-frame");
  const link = page.getByLabel("Link", { exact: true });
  await openEditor(page, "supabase-password-changed");
  await email.getByRole("link").first().click();
  await link.fill("https://myapp.example");
  await expect(page.getByRole("button", { name: "Reset Link" })).toBeVisible();
  await expect(page.locator(".lost-note:visible")).toHaveCount(0);

  await openEditor(page, "supabase-magic-link");
  await email.getByText("{{ .ConfirmationURL }}").click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.fill("Or ask us for help.");
  await expect(page.getByRole("button", { name: "Reset Text" })).toBeVisible();
  await expect(page.locator(".lost-note:visible")).toHaveCount(0);
  await text.fill("https://myapp.example/login");
  await expect(page.locator(".lost-note:visible")).toContainText("Everyone would get this same link.");
  await email.getByRole("link").first().click();
  await expect(page.getByText("The text that shows this link lost it.")).toBeVisible();
  // Two links that match are both wrong.
  await link.fill("https://myapp.example/login");
  await email.getByText("https://myapp.example/login").click();
  await expect(page.locator(".lost-note:visible")).toContainText("Everyone would get this same link.");
});

test("on a phone the box about a lost code stays in view after typing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await openEditor(page, "supabase-email-otp");
  await page.frameLocator("#template-frame").getByText("{{ .Token }}").click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.click();
  await text.fill("");
  const button = page.locator(".lost-note").getByRole("button");
  await expect(button).toBeInViewport({ ratio: 1 });
  await page.locator("#panel-title").click();
  await expect(page.locator("#section-buttons")).toBeVisible();
  await expect(button).toBeInViewport({ ratio: 1 });
});
