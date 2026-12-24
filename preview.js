import { initCustomizer } from "./customizer.js";
import { applyDarkSimulation, hideUntilSimulated } from "./dark-mode.js";
import { initElementPanel } from "./element-panel.js";
import { createEditedEmail } from "./edited-email.js";
import { emailToText } from "./email-to-text.js";
import { previewTemplates } from "./preview-templates.js";

const params = new URLSearchParams(window.location.search);
const requestedId = params.get("template") || "purchase-confirmation";
const id = previewTemplates[requestedId] ? requestedId : "purchase-confirmation";
const template = {
  ...previewTemplates[id],
  file: `./templates/${id}.html`,
};
const titleNode = document.getElementById("template-title");
const backLink = document.getElementById("back-link");
const frame = document.getElementById("template-frame");
const frameShell = document.getElementById("frame-shell");
const frameScaler = document.getElementById("frame-scaler");
const stage = document.getElementById("preview-stage");
const toolbar = document.querySelector(".preview-toolbar");
const downloadLink = document.getElementById("download-link");
const copyMenu = document.getElementById("copy-menu");
const copyMenuButton = document.getElementById("copy-menu-button");
const copyMenuList = document.getElementById("copy-menu-list");
const copyHtmlMenuItem = document.getElementById("copy-html-menu-item");
const copyTextMenuItem = document.getElementById("copy-text-menu-item");
const changeSummary = document.getElementById("change-summary");
const changeStatus = document.getElementById("change-status");
const lastChange = document.getElementById("last-change");
const undoButton = document.getElementById("undo");
const resetButton = document.getElementById("reset-all");
const overflowWarning = document.getElementById("overflow-warning");
const darkMenu = document.getElementById("dark-menu");
const darkMenuButton = document.getElementById("dark-menu-button");
const darkMenuList = document.getElementById("dark-menu-list");
const darkMenuLabel = document.getElementById("dark-menu-label");
const darkMenuItems = document.querySelectorAll("[data-dark-mode]");
const viewportMenu = document.getElementById("viewport-menu");
const viewportMenuButton = document.getElementById("viewport-menu-button");
const viewportMenuList = document.getElementById("viewport-menu-list");
const viewportMenuLabel = document.getElementById("viewport-menu-label");
const viewportButtons = document.querySelectorAll("[data-viewport]");
// Must exceed the largest template mobile breakpoint (623px, product-promotion).
const FRAME_MIN_WIDTH = 624;
const MOBILE_FRAME_WIDTH = 375;
let frameResizeObserver = null;
let viewportMode = "desktop";
const email = createEditedEmail(template);

const getFallbackFrameHeight = () => window.innerHeight - toolbar.offsetHeight;

const stripsEmbeddedCss = (mode) => mode === "mobile-nocss";

// Gmail on IMAP accounts drops style blocks, including media queries.
const removeStyleBlocks = (html) =>
  html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

// The email can be clicked long before its images finish and the frame loads.
// Until the panel is attached, a click would follow the email's own link.
let attachedDocument = null;
let attachRequest;
const attachPanel = () => {
  const doc = frame.contentDocument;
  if (doc?.URL !== "about:srcdoc" || doc.readyState === "loading") return false;
  if (doc === attachedDocument) return false;
  // The first draw needs its height now, or the email jumps back to the top once its
  // images have loaded. A redraw is shorter until then, so it keeps its height.
  if (!attachedDocument) syncPreviewSize();
  attachedDocument = doc;
  elementPanel.attach(doc);
  doc.addEventListener("keydown", undoByKey);
  // The new document starts out light, and stays so if this waits for the load.
  syncFrameDarkSimulation();
  return true;
};
const attachWhenParsed = () => {
  cancelAnimationFrame(attachRequest);
  attachRequest = requestAnimationFrame(() => {
    if (!attachPanel()) attachWhenParsed();
  });
};

const renderFrame = () => {
  if (!email.isLoaded()) return;
  const html = email.getHtml({ withIds: true });
  const shown = stripsEmbeddedCss(viewportMode) ? removeStyleBlocks(html) : html;
  frame.srcdoc = darkMode === "none" ? shown : hideUntilSimulated(shown);
  attachWhenParsed();
};

document.title = `${template.title} | Email Template Preview`;
titleNode.textContent = template.title.replace(/ Emailer$/, "");
backLink.href = template.back || "./index.html";
backLink.setAttribute(
  "aria-label",
  template.integration
    ? `Back to ${template.integration} templates`
    : "Back to templates",
);
stage.style.setProperty("--template-bg", email.getBackground());
downloadLink.href = template.file;
downloadLink.download = template.file.split("/").pop();
if (template.integration) {
  copyHtmlMenuItem.querySelector("span").textContent =
    `Copy ${template.integration} HTML`;
}

const getFrameContentHeight = () => {
  try {
    const doc = frame.contentDocument;
    if (!doc) return getFallbackFrameHeight();
    const body = doc.body;
    if (!body) return getFallbackFrameHeight();

    const bodyTop = body.getBoundingClientRect().top;
    const visibleChildren = Array.from(body.children).filter(
      (element) => !["SCRIPT", "STYLE"].includes(element.tagName),
    );
    const childBottom = visibleChildren.reduce((max, element) => {
      const rect = element.getBoundingClientRect();
      return Math.max(max, rect.bottom - bodyTop);
    }, 0);

    return Math.ceil(Math.max(body.offsetHeight || 0, childBottom));
  } catch (error) {
    return getFallbackFrameHeight();
  }
};

// Desktop uses a minimum width; a zero floor exposes raw mobile overflow.
const getFrameScrollWidth = (floor = 0) => {
  try {
    const doc = frame.contentDocument;
    if (!doc) return floor;
    return Math.ceil(
      Math.max(
        floor,
        doc.documentElement?.scrollWidth || 0,
        doc.body?.scrollWidth || 0,
      ),
    );
  } catch (error) {
    return floor;
  }
};

const bindFrameContentResize = () => {
  try {
    const doc = frame.contentDocument;
    if (!doc) return;
    frameResizeObserver?.disconnect();

    const syncSoon = () => requestAnimationFrame(syncPreviewSize);
    doc.querySelectorAll("img").forEach((image) => {
      if (!image.complete) {
        image.addEventListener("load", syncSoon, { once: true });
        image.addEventListener("error", syncSoon, { once: true });
      }
    });

    frameResizeObserver = new ResizeObserver(syncSoon);
    frameResizeObserver.observe(doc.documentElement);
    if (doc.body) frameResizeObserver.observe(doc.body);
  } catch (error) {}
};

const STAGE_GUTTER = 32;

// Report mobile overflow instead of scaling it away; tolerate sub-pixel rounding.
const OVERFLOW_TOLERANCE = 8;

const updateOverflowWarning = (overflowPx) => {
  if (!overflowWarning) return;
  const isOverflowing = overflowPx > OVERFLOW_TOLERANCE;
  overflowWarning.hidden = !isOverflowing;
  if (isOverflowing) {
    overflowWarning.textContent = `This layout is ${Math.round(overflowPx)}px wider than a ${MOBILE_FRAME_WIDTH}px phone screen, so parts of it sit off the edge.`;
  }
};

// Render at the template's true width, then scale the complete frame to fit.
const syncPreviewSize = () => {
  const isMobile = viewportMode.startsWith("mobile");

  let frameWidth;
  if (!isMobile) {
    // Measure from the baseline, or a narrower leftover caps the reading.
    frame.style.width = `${FRAME_MIN_WIDTH}px`;
    frameWidth = getFrameScrollWidth(FRAME_MIN_WIDTH);
  } else if (stripsEmbeddedCss(viewportMode)) {
    // With breakpoints removed, shrink the natural desktop layout to phone width.
    frame.style.width = `${MOBILE_FRAME_WIDTH}px`;
    frameWidth = Math.max(MOBILE_FRAME_WIDTH, getFrameScrollWidth());
  } else {
    // Must stay exactly at the phone width or a breakpoint flips the layout.
    frameWidth = MOBILE_FRAME_WIDTH;
  }
  frame.style.width = `${frameWidth}px`;

  if (isMobile && !stripsEmbeddedCss(viewportMode)) {
    updateOverflowWarning(getFrameScrollWidth() - MOBILE_FRAME_WIDTH);
  } else {
    updateOverflowWarning(0);
  }

  // Some emails are at least as tall as the frame, so an earlier, taller email
  // would keep it from shrinking.
  frame.style.height = "";
  const frameHeight = getFrameContentHeight();
  const available = Math.max(
    0,
    (stage.clientWidth || window.innerWidth) - STAGE_GUTTER,
  );
  const targetWidth = isMobile ? MOBILE_FRAME_WIDTH : frameWidth;
  const scale =
    available > 0
      ? Math.min(1, targetWidth / frameWidth, available / frameWidth)
      : 1;

  frame.style.height = `${frameHeight}px`;

  frameScaler.style.width = `${frameWidth}px`;
  frameScaler.style.height = `${frameHeight}px`;
  // A centered origin would push the scaled frame rightward.
  frameScaler.style.transform = scale < 1 ? `scale(${scale})` : "";

  // Transformed, not resized, so the shell must reserve the post-scale box.
  frameShell.style.width = `${Math.round(frameWidth * scale)}px`;
  frameShell.style.height = `${Math.round(frameHeight * scale)}px`;
};

const syncToolbarHeight = () => {
  document.documentElement.style.setProperty(
    "--bar-height",
    `${toolbar.offsetHeight}px`,
  );
  requestAnimationFrame(syncPreviewSize);
};

frame.addEventListener("load", () => {
  bindFrameContentResize();
  syncPreviewSize();
  syncFrameDarkSimulation();
  // Animation frames stop in a background tab, so the load attaches it too.
  if (attachPanel()) cancelAnimationFrame(attachRequest);
  elementPanel.revealSection();
});
window.addEventListener("resize", syncToolbarHeight);
new ResizeObserver(syncToolbarHeight).observe(toolbar);

// Coordinate all toolbar dropdowns so only one can remain open.
const dropdowns = [];

const closeDropdowns = () => dropdowns.forEach((menu) => menu.setOpen(false));

const createDropdown = ({ root, button, list, canOpen = () => true }) => {
  const menu = {
    button,
    root,
    isOpen: () => !list.hidden,
    setOpen: (isOpen) => {
      list.hidden = !isOpen;
      button.setAttribute("aria-expanded", String(isOpen));
    },
  };

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!canOpen()) return;
    const shouldOpen = !menu.isOpen();
    closeDropdowns();
    menu.setOpen(shouldOpen);
  });

  dropdowns.push(menu);
  return menu;
};

document.addEventListener("click", (event) => {
  dropdowns.forEach((menu) => {
    if (!menu.root.contains(event.target)) menu.setOpen(false);
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  dropdowns.forEach((menu) => {
    if (!menu.isOpen()) return;
    menu.setOpen(false);
    menu.button.focus();
  });
});

const viewportDropdown = createDropdown({
  root: viewportMenu,
  button: viewportMenuButton,
  list: viewportMenuList,
});

const VIEWPORT_LABELS = {
  desktop: "Desktop",
  mobile: "Mobile · 375px",
  "mobile-nocss": "Mobile, styles stripped",
};

const setViewportMode = (mode) => {
  const previous = viewportMode;
  viewportMode = mode;

  viewportButtons.forEach((button) => {
    const isActive = button.dataset.viewport === mode;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-checked", String(isActive));
  });
  viewportMenuLabel.textContent = VIEWPORT_LABELS[mode];
  viewportMenuButton.classList.toggle("is-active", mode !== "desktop");

  // Stripping <style> changes the document, so re-render rather than resize.
  if (stripsEmbeddedCss(previous) !== stripsEmbeddedCss(mode)) {
    renderFrame();
  } else {
    syncPreviewSize();
  }
};

viewportButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setViewportMode(button.dataset.viewport);
    viewportDropdown.setOpen(false);
  });
});

let darkMode = "none";

const DARK_MODE_LABELS = {
  none: "Light",
  partial: "Partial inversion",
  full: "Full inversion",
};

const syncFrameDarkSimulation = () => {
  try {
    const doc = frame.contentDocument;
    if (!doc?.body) return;
    applyDarkSimulation(doc, darkMode === "none" ? null : darkMode);
  } catch (error) {}
};

const darkDropdown = createDropdown({
  root: darkMenu,
  button: darkMenuButton,
  list: darkMenuList,
});

const setDarkSimulation = (mode) => {
  darkMode = mode;
  const isSimulating = mode !== "none";

  stage.classList.toggle("is-dark-sim", isSimulating);
  darkMenuButton.classList.toggle("is-active", isSimulating);
  darkMenuLabel.textContent = DARK_MODE_LABELS[mode];

  darkMenuItems.forEach((item) => {
    const isActive = item.dataset.darkMode === mode;
    item.classList.toggle("is-active", isActive);
    item.setAttribute("aria-checked", String(isActive));
  });

  syncFrameDarkSimulation();
};

darkMenuItems.forEach((item) => {
  item.addEventListener("click", () => {
    setDarkSimulation(item.dataset.darkMode);
    darkDropdown.setOpen(false);
  });
});

const copyDropdown = createDropdown({
  root: copyMenu,
  button: copyMenuButton,
  list: copyMenuList,
  canOpen: () => !copyMenuButton.disabled,
});

const getFileContent = async (file) => {
  const response = await fetch(file);
  if (!response.ok) throw new Error("Unable to load template");
  return response.text();
};

// Returns the copied content, or null when the copy failed.
const copyToClipboard = async (button, getContent) => {
  const original = button.innerHTML;
  button.disabled = true;
  let restoreDelay = 1400;
  let copied = null;
  try {
    const { content, message } = await getContent();
    await navigator.clipboard.writeText(content);
    button.textContent = message;
    copied = content;
  } catch (error) {
    button.textContent = "Copy failed";
    restoreDelay = 1600;
  }
  setTimeout(() => {
    button.innerHTML = original;
    button.disabled = false;
  }, restoreDelay);
  return copied;
};

let downloadBlobUrl = null;

// Edits live only in this page, so warn before leaving when the email differs
// from both the original and the version last copied or downloaded.
let savedHtml = null;
window.addEventListener("beforeunload", (event) => {
  if (!email.isLoaded()) return;
  const html = email.getHtml();
  if (html !== email.getOriginalHtml() && html !== savedHtml) event.preventDefault();
});

const updateDownload = () => {
  if (!email.isLoaded()) return;
  if (downloadBlobUrl) URL.revokeObjectURL(downloadBlobUrl);
  downloadBlobUrl = URL.createObjectURL(
    new Blob([email.getHtml()], { type: "text/html" }),
  );
  downloadLink.href = downloadBlobUrl;
};

let customizer = null;
const pluralize = (count) => `${count} ${count === 1 ? "change" : "changes"}`;

const syncChangeSummary = () => {
  const count = email.countChanges();
  const step = email.lastStep();
  // Moving a section and moving it back leaves no change, but two steps.
  changeSummary.hidden = !count && !step;
  const last = step ? `Last: ${step.name}` : "";
  // "Last: text color" says enough, and the row has little room.
  lastChange.textContent = last.replace(/ change$/, "");
  lastChange.title = last;
  changeStatus.textContent = [count ? `${pluralize(count)} included` : "No changes", last]
    .filter(Boolean)
    .join(". ");
  resetButton.textContent = count ? `Reset all (${count})` : "Reset all";
  // Keeps its space, so that Undo stays under the pointer.
  resetButton.style.visibility = count ? "" : "hidden";
  undoButton.hidden = !step;
  const label = step ? `Undo ${step.name}` : "Undo";
  undoButton.setAttribute("aria-label", label);
  undoButton.title = label;
};

// Redraw once after a burst of picker or keyboard input.
let updateTimer;
const updateSoon = () => {
  syncChangeSummary();
  clearTimeout(updateTimer);
  updateTimer = setTimeout(() => {
    renderFrame();
    updateDownload();
  }, 150);
};

const recordChange = (change) => {
  email.record(change);
  updateSoon();
};

const elementPanel = initElementPanel({
  email,
  onChange: recordChange,
  onSelect: closeDropdowns,
});

const syncBackground = () =>
  stage.style.setProperty("--template-bg", email.getBackground());

const undo = () => {
  const step = email.undo();
  if (!step) return;
  const focused = document.activeElement;
  customizer.refresh();
  syncBackground();
  elementPanel.showUndone(step.target);
  updateSoon();

  // The fields were drawn again, and the button hides after the last step.
  const isShown = (element) => element?.isConnected && element.offsetParent;
  if (focused === document.body || isShown(focused)) return;
  [document.getElementById(focused.id), undoButton, downloadLink].find(isShown)?.focus();
};
undoButton.addEventListener("click", undo);

// Takes the place of the browser's own undo, which knows one field at most.
const undoByKey = (event) => {
  const isUndo =
    event.key?.toLowerCase() === "z" &&
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey;
  if (!isUndo) return;
  // Half a color, or none, is not a change yet, so there the browser's undo is
  // right.
  const { target } = event;
  const isEmptyColor = target.matches?.(".color-row input") && !target.value;
  if (isEmptyColor || target.matches?.(".is-invalid")) return;
  event.preventDefault();
  undo();
};
document.addEventListener("keydown", undoByKey);

resetButton.addEventListener("click", () => {
  email.reset();
  customizer.refresh();
  syncBackground();
  elementPanel.refresh();
  recordChange({ name: "reset all" });
  undoButton.focus();
});

// Clicking beside the email clears the outline, for a clean look at the email.
stage.addEventListener("click", () => {
  if (!dropdowns.some((menu) => menu.isOpen())) elementPanel.deselect();
});

// The last keystroke may still be waiting for the redraw.
downloadLink.addEventListener("click", () => {
  updateDownload();
  if (email.isLoaded()) savedHtml = email.getHtml();
});

// The template may still be loading, or may have failed to load.
const readEmail = async () =>
  email.isLoaded() ? email.getHtml() : getFileContent(template.file);

copyHtmlMenuItem.addEventListener("click", async () => {
  copyDropdown.setOpen(false);
  const copied = await copyToClipboard(copyMenuButton, async () => ({
    content: await readEmail(),
    message: "HTML copied",
  }));
  savedHtml = copied ?? savedHtml;
});

copyTextMenuItem.addEventListener("click", () => {
  copyDropdown.setOpen(false);
  copyToClipboard(copyMenuButton, async () => ({
    content: emailToText(await readEmail()),
    message: "Text copied",
  }));
});

const init = async () => {
  let html;
  try {
    html = await getFileContent(template.file);
  } catch (error) {
    frame.src = template.file;
    return;
  }
  email.load(html);
  elementPanel.refresh(email.findMainRef());
  renderFrame();

  customizer = initCustomizer({
    colors: email.colors,
    onInput: (color, value, change) => {
      email.setColor(color, value);
      elementPanel.refresh();
      syncBackground();
      recordChange(change);
    },
  });
};

init();
