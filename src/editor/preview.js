import { initBackNote } from "./back-note.js";
import { findBackPage } from "./back-page.js";
import { initBrandOffer } from "./brand-offer.js";
import { describeCount, initChangeList } from "./change-list.js";
import { initCompanyName } from "./company-name.js";
import { initCustomizer } from "./customizer.js";
import { applyDarkSimulation } from "./dark-mode.js";
import { initElementPanel } from "./element-panel.js";
import { createEditedEmail } from "../email/edited-email.js";
import { createEmailView } from "./email-view.js";
import { describeStep } from "../email/history.js";
import { isLinkProperty } from "../email/email-edits.js";
import { parseKey } from "../email/email-sections.js";
import { emailToText } from "../email/email-to-text.js";
import { initLinkList } from "./link-list.js";
import { createLogoPixels } from "./logo-pixels.js";
import { isSampleLogoLink } from "../email/new-logo.js";
import { createPictureCheck } from "./picture-check.js";
import { previewTemplates } from "./preview-templates.js";
import { createSavedEdits, hasSavedEdits } from "./saved-edits.js";
import { initSteps } from "./steps.js";
import { watchPresses } from "./stray-press.js";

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
const copyHtmlButton = document.getElementById("copy-html");
const copyTextButton = document.getElementById("copy-text");
const linkCheck = document.getElementById("link-check");
const linkCount = document.getElementById("link-count");
const logoCheck = document.getElementById("logo-check");
const logoCount = document.getElementById("logo-count");
const getNote = document.getElementById("get-note");
const GET_NOTE = getNote.textContent;
const removeBrandButton = document.getElementById("remove-brand");
const addLinksButton = document.getElementById("add-links");
const changeStatus = document.getElementById("change-status");
const lastChange = document.getElementById("last-change");
const undoButton = document.getElementById("undo");
const redoButton = document.getElementById("redo");
const resetButton = document.getElementById("reset-all");
const changesButton = document.getElementById("show-changes");
const changeCount = document.getElementById("change-count");
const savedNote = document.getElementById("saved-note");
const overflowWarning = document.getElementById("overflow-warning");
const editsWarning = document.getElementById("edits-warning");
const darkButtons = document.querySelectorAll("[data-dark-mode]");
const viewportButtons = document.querySelectorAll("[data-viewport]");
const moreChecks = document.getElementById("view-more");
// Must exceed the largest template mobile breakpoint (623px, product-promotion).
const FRAME_MIN_WIDTH = 624;
const MOBILE_FRAME_WIDTH = 375;
let viewportMode = "desktop";
const email = createEditedEmail(template);

const stripsEmbeddedCss = (mode) => mode === "mobile-nocss";

// Gmail on IMAP accounts drops style blocks, including media queries.
const removeStyleBlocks = (html) =>
  html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

// The email can be clicked long before its images finish and the frame loads.
// Until it is attached, a click would follow the email's own link.
let attachedDocument = null;
let attachRequest;
const attachEmail = () => {
  const doc = frame.contentDocument;
  if (doc?.URL !== "about:srcdoc" || doc.readyState === "loading") return false;
  if (doc === attachedDocument) return false;
  // The email needs its height now, or it jumps back to the top once its images have
  // loaded.
  syncPreviewSize();
  attachedDocument = doc;
  emailView.attach(doc);
  doc.addEventListener("keydown", stepByKey);
  doc.addEventListener("pointerdown", holdUpdate);
  doc.addEventListener("pointerup", resumeUpdate);
  doc.addEventListener("pointercancel", resumeUpdate);
  // The document starts out light, and stays so if this waits for the load.
  syncFrameDarkSimulation();
  return true;
};
const attachWhenParsed = () => {
  cancelAnimationFrame(attachRequest);
  attachRequest = requestAnimationFrame(() => {
    if (!attachEmail()) attachWhenParsed();
  });
};

// Puts the new email in the document that is already there. Loading a document takes
// a moment, and a click in that moment would do nothing.
const replaceEmail = (doc, html) => {
  const next = new DOMParser().parseFromString(html, "text/html");
  doc.documentElement.replaceWith(next.documentElement);
  syncFrameDarkSimulation();
  emailView.showRedrawn();

  // The email is shorter until its images are there, so it keeps its height.
  frameResizeObserver.disconnect();
  const root = doc.documentElement;
  const settle = () => {
    const isCurrent = doc.documentElement === root;
    if (isCurrent && [...doc.images].every((image) => image.complete)) showSettled();
  };
  [...doc.images].forEach((image) => {
    image.addEventListener("load", settle);
    image.addEventListener("error", settle);
  });
  settle();
};

const readShownHtml = () => {
  const html = email.getHtml({ withIds: true });
  return stripsEmbeddedCss(viewportMode) ? removeStyleBlocks(html) : html;
};

const renderFrame = () => {
  if (!email.isLoaded()) return;
  const shown = readShownHtml();
  if (attachedDocument && attachedDocument === frame.contentDocument) {
    replaceEmail(attachedDocument, shown);
    return;
  }
  frame.srcdoc = shown;
  attachWhenParsed();
};

document.title = `${template.title} | Email Template Preview`;
titleNode.textContent = template.title.replace(/ Emailer$/, "");
stage.style.setProperty("--template-bg", email.getBackground());
downloadLink.download = template.file.split("/").pop();
const backPage = findBackPage(document.referrer, window.location.href) ?? {
  page: template.back ?? "index.html",
  label: template.integration,
};
backLink.href = `./${backPage.page}`;
if (backPage.label) {
  backLink.setAttribute("aria-label", `Back to ${backPage.label} templates`);
}
if (template.integration) {
  copyHtmlButton.textContent = `Copy ${template.integration} HTML`;
}

const getFrameContentHeight = () => {
  const body = frame.contentDocument?.body;
  // There is no body to measure when the template failed to load.
  if (!body) return window.innerHeight - toolbar.offsetHeight;
  // A body with a fixed height, such as 100%, can be shorter than its content.
  const bottoms = [body, ...body.children].map(
    (element) => element.getBoundingClientRect().bottom,
  );
  return Math.ceil(Math.max(...bottoms) - body.getBoundingClientRect().top);
};

const getFrameScrollWidth = () =>
  frame.contentDocument?.documentElement?.scrollWidth ?? 0;

const STAGE_GUTTER = 32;

// Report mobile overflow instead of scaling it away; tolerate sub-pixel rounding.
const OVERFLOW_TOLERANCE = 8;

const updateOverflowWarning = (overflowPx) => {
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
    frameWidth = Math.max(FRAME_MIN_WIDTH, getFrameScrollWidth());
  } else if (stripsEmbeddedCss(viewportMode)) {
    // With breakpoints removed, shrink the natural desktop layout to phone width.
    frame.style.width = `${MOBILE_FRAME_WIDTH}px`;
    frameWidth = Math.max(MOBILE_FRAME_WIDTH, getFrameScrollWidth());
  } else {
    // Must stay exactly at the phone width or a breakpoint flips the layout.
    frameWidth = MOBILE_FRAME_WIDTH;
  }
  frame.style.width = `${frameWidth}px`;

  updateOverflowWarning(
    viewportMode === "mobile" ? getFrameScrollWidth() - MOBILE_FRAME_WIDTH : 0,
  );

  // Some emails are at least as tall as the frame, so an earlier, taller email
  // would keep it from shrinking.
  frame.style.height = "";
  const frameHeight = getFrameContentHeight();
  const available = stage.clientWidth - STAGE_GUTTER;
  const targetWidth = isMobile ? MOBILE_FRAME_WIDTH : frameWidth;
  const scale = Math.min(targetWidth, available) / frameWidth;

  frame.style.height = `${frameHeight}px`;

  frameScaler.style.width = `${frameWidth}px`;
  frameScaler.style.height = `${frameHeight}px`;
  // A centered origin would push the scaled frame rightward.
  frameScaler.style.transform = scale < 1 ? `scale(${scale})` : "";

  // Transformed, not resized, so the shell must reserve the post-scale box.
  frameShell.style.width = `${Math.round(frameWidth * scale)}px`;
  frameShell.style.height = `${Math.round(frameHeight * scale)}px`;
};

const syncSoon = () => requestAnimationFrame(syncPreviewSize);
const frameResizeObserver = new ResizeObserver(syncSoon);

// Runs once the images of the email are there, so it has its full height.
const showSettled = () => {
  const doc = frame.contentDocument;
  frameResizeObserver.disconnect();
  if (doc) {
    frameResizeObserver.observe(doc.documentElement);
    frameResizeObserver.observe(doc.body);
  }
  syncPreviewSize();
  emailView.reveal();
};

frame.addEventListener("load", () => {
  // Animation frames stop in a background tab, so the load attaches it too.
  if (attachEmail()) cancelAnimationFrame(attachRequest);
  showSettled();
});
window.addEventListener("resize", syncSoon);
syncSoon();

const hasMouse = window.matchMedia("(pointer: fine)");

// The stricter versions of a view, by the view that they belong to.
const STRICTER = { "mobile-nocss": "mobile", full: "partial" };

const markPressed = (buttons, name, mode) =>
  buttons.forEach((button) => {
    const isPressed = [mode, STRICTER[mode]].includes(button.dataset[name]);
    button.setAttribute("aria-pressed", String(isPressed));
  });
// A second press on a stricter version goes back to the usual one.
const readMode = (button, name) => {
  const mode = button.dataset[name];
  const isOn = button.getAttribute("aria-pressed") === "true";
  return isOn && STRICTER[mode] ? STRICTER[mode] : mode;
};

const setViewportMode = (mode) => {
  const previous = viewportMode;
  viewportMode = mode;
  markPressed(viewportButtons, "viewport", mode);

  // Stripping <style> changes the document, so re-render rather than resize.
  if (stripsEmbeddedCss(previous) !== stripsEmbeddedCss(mode)) {
    renderFrame();
  } else {
    syncPreviewSize();
  }
};

let darkMode = "none";

const syncFrameDarkSimulation = () =>
  applyDarkSimulation(frame.contentDocument, darkMode === "none" ? null : darkMode);

const setDarkSimulation = (mode) => {
  darkMode = mode;
  stage.classList.toggle("is-dark-sim", mode !== "none");
  markPressed(darkButtons, "darkMode", mode);
  syncFrameDarkSimulation();
};

viewportButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const mode = readMode(button, "viewport");
    if (stripsEmbeddedCss(mode) && darkMode === "full") setDarkSimulation("partial");
    setViewportMode(mode);
    syncSteps();
  });
});
darkButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const mode = readMode(button, "darkMode");
    // The two stricter checks are of different email apps.
    if (mode === "full" && stripsEmbeddedCss(viewportMode)) setViewportMode("mobile");
    setDarkSimulation(mode);
    syncSteps();
  });
});

// What the email looks like while that is not how it is edited.
const describeView = () =>
  [
    viewportMode !== "desktop" && "Phone",
    darkMode !== "none" && (viewportMode === "desktop" ? "Dark" : "dark"),
  ]
    .filter(Boolean)
    .join(", ");

const getFileContent = async (file) => {
  const response = await fetch(file);
  if (!response.ok) throw new Error("Unable to load template");
  return response.text();
};

const copyToClipboard = async (button, getContent) => {
  if (button.getAttribute("aria-disabled") === "true") return;
  const original = button.textContent;
  // The other button would move beside a narrower one.
  button.style.minWidth = `${button.offsetWidth}px`;
  // A disabled button would drop the keyboard focus.
  button.setAttribute("aria-disabled", "true");
  try {
    await navigator.clipboard.writeText(await getContent());
    button.textContent = "Copied";
    getNote.textContent = GET_NOTE;
  } catch {
    button.textContent = "Copy failed";
    if (downloadLink.href) getNote.textContent = "Your browser didn't allow that. Download the HTML instead.";
  }
  setTimeout(() => {
    button.textContent = original;
    button.style.minWidth = "";
    button.removeAttribute("aria-disabled");
  }, 1400);
};

let downloadBlobUrl = null;

const savedEdits = createSavedEdits({ id, email });

window.addEventListener("beforeunload", (event) => {
  if (!savedEdits.isSaved() && email.countChanges()) event.preventDefault();
});

const updateDownload = () => {
  if (!email.isLoaded()) return;
  if (downloadBlobUrl) URL.revokeObjectURL(downloadBlobUrl);
  downloadBlobUrl = URL.createObjectURL(
    new Blob([email.getHtml()], { type: "text/html" }),
  );
  downloadLink.href = downloadBlobUrl;
};

let brandOffer = null;
let companyName = null;
let customizer = null;
const RESET_ALL = "reset all";
// Until something is changed here, this is where the email's last change came from.
let isFromOtherTab = false;
// Once there was a step to undo, the buttons stay, or the next tap would hit what is there.
let hasUndone = false;
let hasSaidSaved = false;

const syncStepButton = (button, { verb, step, isHidden }) => {
  const label = step ? `${verb} ${step.name}` : verb;
  button.hidden = isHidden;
  button.setAttribute("aria-disabled", String(!step));
  button.setAttribute("aria-label", label);
  button.title = step ? label : `Nothing to ${verb.toLowerCase()}`;
};

const syncChangeSummary = () => {
  const count = email.countChanges();
  const step = email.lastStep();
  const isSaved = savedEdits.isSaved();
  // Changes without a step are from an earlier visit.
  const back = count ? "Your edits are back" : "";
  const lastText = step
    ? describeStep(step)
    : isFromOtherTab
      ? "Updated in another tab"
      : back;
  const isFirstSave = Boolean(step) && count > 0 && isSaved && !hasSaidSaved;
  if (isFirstSave) hasSaidSaved = true;
  const included = count ? `${describeCount(count)} included` : describeCount(0);
  changeStatus.textContent = [included, lastText, isFirstSave && "Saved in this browser"]
    .filter(Boolean)
    .join(". ");

  changesButton.hidden = !count;
  changeCount.textContent = describeCount(count);
  savedNote.textContent = isSaved ? " saved" : ", not saved";
  savedNote.classList.toggle("is-warning", !isSaved);
  changesButton.title = "See your changes, and reset any of them";
  // Beside the count there is room for a few words.
  let note = isFromOtherTab ? "From another tab" : "";
  if (!count && !note) note = step?.name === RESET_ALL ? lastText : "Changes save by themselves";
  lastChange.textContent = note;
  lastChange.title = isFromOtherTab ? lastText : "Saved in this browser";
  // Both stay in their place, or one more click would hit what is beside them.
  const isIdle = !step && !hasUndone;
  syncStepButton(undoButton, { verb: "Undo", step, isHidden: isIdle });
  syncStepButton(redoButton, { verb: "Redo", step: email.nextStep(), isHidden: isIdle });
};

// The changes to the brand have a step of their own, and so do the links.
const isBrandChange = ({ id }) => ["brand", "name", "logo", "fixes"].includes(id) || id.startsWith("color:");
const isLinkChange = ({ keys }) =>
  Boolean(keys?.length) && keys.every((key) => isLinkProperty(parseKey(key).property));

// The email would go out with the logo of the template, which is easy to miss.
const hasOldLogo = () =>
  email.name.from !== email.name.to &&
  email.findOldNames().has("logo") &&
  email.findLogos().logos.some(({ link }) => link === undefined);

const syncSteps = () => {
  const changes = email.listChanges();
  const links = email.listLinks();
  const toDo = links.filter(({ isUnfinished }) => isUnfinished).length;
  const edits = changes.filter((change) => !isBrandChange(change) && !isLinkChange(change)).length;
  const { name, color, logo } = email.getBrandParts();
  const isBrandDone = changes.some((change) => isBrandChange(change) && change.id !== "fixes");
  const isCurrent = (id) => steps.current() === id;

  let brand = { text: "Add yours" };
  if (isBrandDone) {
    const isNamed = name && name.from !== name.to;
    const text = isNamed ? name.to : logo?.to ? "Your logo" : color?.to ?? "";
    brand = { text, color: color && color.from !== color.to ? color.to : undefined };
  }
  removeBrandButton.hidden = !isBrandDone;
  const isLogoOld = hasOldLogo();
  if (isLogoOld) brand = { text: "Logo to add", isToDo: true };
  steps.sync({
    brand: isCurrent("brand") ? {} : brand,
    edit: { text: isCurrent("edit") || !edits ? "" : `${edits} ${edits === 1 ? "edit" : "edits"}` },
    links: {
      isHidden: !links.length,
      isToDo: toDo > 0,
      text: toDo ? `${toDo} to add` : "All added",
    },
    view: { text: isCurrent("view") ? "" : describeView() },
  });

  logoCheck.hidden = !isLogoOld;
  logoCount.textContent = `The logo still says ${email.name.from}`;
  linkCheck.hidden = !toDo;
  linkCount.textContent = `${toDo} ${toDo === 1 ? "link needs" : "links need"} an address`;
  addLinksButton.textContent = toDo === 1 ? "Add it" : "Add them";
};

// Redraw once after a burst of picker or keyboard input.
let updateTimer = null;
let isHeld = false;
// How long the redraw waits for the size of a new picture.
const PICTURE_DELAY = 500;
const restartUpdateTimer = (delay = 150) => {
  clearTimeout(updateTimer);
  updateTimer = setTimeout(() => {
    // The size of a picture can start this during a click.
    if (isHeld) return;
    // A new logo would show in the size of the old one first, and then jump.
    if (pictureCheck.update()) return restartUpdateTimer(PICTURE_DELAY);
    updateTimer = null;
    renderFrame();
    updateDownload();
  }, delay);
};

// The redraw waits for a pause, but the caret in the email has to move along with the words.
// So the text that someone types in is drawn right away, and the rest of the email later.
let typedRequest;
const renderTyped = () => {
  const isWaiting = updateTimer !== null && !isHeld;
  if (!isWaiting || !attachedDocument || attachedDocument !== frame.contentDocument) return;
  const next = new DOMParser().parseFromString(readShownHtml(), "text/html");
  if (!emailView.replaceTyped(next)) return;
  syncFrameDarkSimulation();
  emailView.showRedrawn();
};
const renderTypedSoon = () => {
  cancelAnimationFrame(typedRequest);
  if (emailView.isTyping()) typedRequest = requestAnimationFrame(renderTyped);
};

// Everything beside the email that shows something of it, so a change can't miss a part.
// - from: "name", "colors" or "panel" when the change was made there. That one shows it
//   already, and drawing it again would disturb who is typing.
// - target: what to select in the panel, or undefined to keep what is.
const refreshAll = ({ from, target, isUndo = false } = {}) => {
  stage.style.setProperty("--template-bg", email.getBackground());
  // The note below the name counts its places, which every change can add to.
  if (from === "name") companyName.sync();
  else companyName.refresh();
  if (from !== "colors") customizer.refresh();
  // In the list of links the email shows which one came back.
  const isKept = changeList.isOpen() || steps.current() === "links";
  if (isUndo) elementPanel.showUndone(target, { isKept });
  else if (from !== "panel") elementPanel.refresh(target);
  linkList.sync({ isTyped: from === "links" });
  changeList.sync();
  syncChangeSummary();
  syncSteps();
  brandOffer.sync({ isUndo });
};

const showChange = (how) => {
  // The release after a right click can go missing, and an edit means it is over.
  isHeld = false;
  isFromOtherTab = false;
  backNote.hide();
  savedEdits.save();
  refreshAll(how);
  restartUpdateTimer();
};

// A click is lost when its element is replaced between the press and the release.
const holdUpdate = ({ button }) => {
  if (button) return;
  isHeld = true;
  clearTimeout(updateTimer);
};
const resumeUpdate = () => {
  isHeld = false;
  if (updateTimer !== null) restartUpdateTimer();
};

const recordChange = (change, how) => {
  email.record(change);
  showChange(how);
};

const pictureCheck = createPictureCheck({
  getLinks: email.listPictures,
  onSize: (src, size) => {
    if (!email.setPictureSize(src, size)) return;
    savedEdits.saveDetails();
    // The next email can have a logo once it has loaded.
    brandOffer.sync();
    restartUpdateTimer(0);
  },
  onResult: () => elementPanel.showPictureResult(),
});

const logoPixels = createLogoPixels({ onResult: () => elementPanel.showPictureResult() });
// The link can be half typed, or have a placeholder that only the email tool fills in.
const getLogoPicture = (link) => {
  if (isSampleLogoLink(link) || pictureCheck.hasLoaded(link)) return logoPixels.get(link);
  return pictureCheck.isUsable(link) ? null : undefined;
};

const emailView = createEmailView({
  frame,
  email,
  onPress: () => {
    changeList.close();
    brandOffer.clearNote();
  },
  onOpen: (ref, how) => {
    backNote.hide();
    elementPanel.open(ref, how);
  },
  onEscape: () => elementPanel.deselect(),
});

// What a step in the list of changes is called. See describeStep.
const nameReset = ({ id, kind, noun, label }) => {
  if (id === "brand") return "remove brand";
  if (kind === "removed") return `restore ${noun}`;
  if (kind === "copied") return "remove copy";
  return `${kind === "moved" ? noun : label.toLowerCase()} reset`;
};

const changeList = initChangeList({
  email,
  onReset: (change) => {
    const { id, kind, ref } = change;
    email.resetChange(change);
    emailView.revealSoon(ref);
    recordChange(
      { name: nameReset(change), target: kind === "moved" ? null : ref },
      { target: null },
    );
    // They just took it out, so asking to use it again would be odd.
    if (id === "brand") brandOffer.dismiss();
  },
});

// Looking at the email on a phone or in dark mode is a step of its own, so it is over when
// someone goes on to another one. A click in the email keeps the view, to fix what is wrong
// there.
const openStep = (id, from) => {
  changeList.close();
  backNote.hide();
  brandOffer?.clearNote();
  elementPanel.deselect();
  if (id === "view" && from !== "view") {
    if (viewportMode === "desktop" && darkMode === "none") setViewportMode("mobile");
  }
  if (id !== "view" && id !== from) {
    if (viewportMode !== "desktop") setViewportMode("desktop");
    if (darkMode !== "none") setDarkSimulation("none");
    moreChecks.open = false;
  }
  // This is about the whole email.
  if (id === "view" && id !== from) stage.scrollTop = 0;
  if (id === "links" && from !== "links") {
    linkList.sync();
    if (hasMouse.matches) linkList.focusFirst();
  }
  syncSteps();
};
const steps = initSteps({ onOpen: openStep, onShow: () => syncSteps() });

const elementPanel = initElementPanel({
  email,
  view: emailView,
  steps,
  onChange: (change) => {
    recordChange(change, { from: "panel" });
    renderTypedSoon();
  },
  onOpenName: () => {
    steps.open("brand");
    companyName.focus();
  },
  hasPictureFailed: pictureCheck.hasFailed,
  hasPictureLoaded: pictureCheck.hasLoaded,
  isPictureUsable: pictureCheck.isUsable,
  getLogoPicture,
});

// Another tab can have the same template open.
const takeNewerEdits = ({ isOtherTab = false } = {}) => {
  if (!savedEdits.takeNewer()) return;
  isFromOtherTab = isOtherTab;
  const focused = document.activeElement;
  const { selectionStart, selectionEnd } = focused;
  backNote.hide();
  refreshAll();
  // The fields were drawn again, and people go on typing where they were.
  const field = !focused.isConnected && document.getElementById(focused.id);
  if (field) {
    field.focus({ preventScroll: true });
    if (typeof selectionStart === "number") field.setSelectionRange(selectionStart, selectionEnd);
  }
  restartUpdateTimer();
};

const linkList = initLinkList({
  email,
  view: emailView,
  getWarning: elementPanel.getLinkWarning,
  onChange: (change) => recordChange(change, { from: "links" }),
});
document.getElementById("change-logo").addEventListener("click", () => {
  steps.open("brand");
  elementPanel.focusLogo();
});
addLinksButton.addEventListener("click", ({ detail }) =>
  steps.open("links", { isKeyboard: detail === 0 }),
);

// Everything in this step goes back to how it was, as one change that Undo takes back.
removeBrandButton.addEventListener("click", () => {
  email.listChanges().filter(isBrandChange).forEach(email.resetChange);
  recordChange({ name: "remove brand" });
  // They just took it out, so asking to use it again would be odd.
  brandOffer.dismiss();
  // The button is gone, so a keyboard user would lose their place.
  document.querySelector("#step-brand .step-head").focus({ preventScroll: true });
});

const readBrandChanges = () => JSON.stringify(email.listChanges().filter(isBrandChange));

// takeStep goes one step back or forward, and button is the one for it.
const goStep = (takeStep, button) => {
  const brandBefore = readBrandChanges();
  const step = takeStep();
  if (!step) return;
  hasUndone = true;
  const focused = document.activeElement;
  showChange({ target: step.target, isUndo: true });
  // What came back has to show, and an element opened the step for the email already.
  const isBrand = !step.target && readBrandChanges() !== brandBefore;
  if (isBrand && !changeList.isOpen()) steps.show("brand");

  // The fields were drawn again, so the one that had the focus can be gone.
  const isShown = (element) => element?.isConnected && element.offsetParent;
  if (focused === document.body || isShown(focused)) return;
  const field = document.getElementById(focused.id);
  (isShown(field) ? field : button).focus();
};
const undo = () => goStep(email.undo, undoButton);
const redo = () => goStep(email.redo, redoButton);
undoButton.addEventListener("click", undo);
redoButton.addEventListener("click", redo);

// Takes the place of the browser's own undo and redo, which know one field at most.
const stepByKey = (event) => {
  const { metaKey, ctrlKey, shiftKey, altKey } = event;
  const key = event.key?.toLowerCase();
  if (altKey || !(metaKey || ctrlKey)) return;
  const isUndo = key === "z" && !shiftKey;
  // Windows has two shortcuts for it. On a Mac, Command and Y belongs to the browser.
  const isRedo = (key === "z" && shiftKey) || (key === "y" && !metaKey && !shiftKey);
  if (!isUndo && !isRedo) return;
  // Half a color, or none, is not a change yet, so there the browser's undo is
  // right. The same goes for a company name that was cleared.
  const { target } = event;
  const isEmpty =
    target.matches?.(".color-row input, #company-name-input") && !target.value;
  if (isEmpty || target.matches?.(".is-invalid")) return;
  event.preventDefault();
  if (isUndo) undo();
  else redo();
};
document.addEventListener("keydown", stepByKey);

const toggleChanges = ({ isKeyboard }) => {
  backNote.hide();
  // On a phone the list takes the place of what is in the panel, which can be closed.
  elementPanel.expand();
  changeList.toggle({ isKeyboard });
};
changesButton.addEventListener("click", ({ detail }) => toggleChanges({ isKeyboard: detail === 0 }));
const backNote = initBackNote({ onSee: toggleChanges });
const isStrayClick = watchPresses();
document.addEventListener("click", (event) => {
  const { target } = event;
  if (!target.isConnected || target.closest("#change-list, #change-summary, #back-note")) return;
  // The line that opened the list is gone, so a second click lands beside it.
  if (isStrayClick(event)) return;
  changeList.close();
});

resetButton.addEventListener("click", () => {
  email.reset();
  // There is nothing left to list, and the line below says so, beside Undo.
  changeList.close();
  recordChange({ name: RESET_ALL }, { target: null });
  undoButton.focus();
});

// Clicking beside the email clears the outline, for a clean look at the email.
stage.addEventListener("click", () => {
  elementPanel.deselect();
  brandOffer?.clearNote();
});

// Not every browser shows that a download started.
let downloadedTimer;
const showDownloaded = () => {
  clearTimeout(downloadedTimer);
  downloadLink.textContent = "Downloaded";
  downloadedTimer = setTimeout(() => (downloadLink.textContent = "Download HTML"), 1400);
};

// The last keystroke may still be waiting for the redraw, and a new logo for its size.
downloadLink.addEventListener("click", async (event) => {
  updateDownload();
  if (!email.isLoaded()) return;
  showDownloaded();
  pictureCheck.update();
  if (!pictureCheck.isLoading()) return;
  event.preventDefault();
  await pictureCheck.settle();
  updateDownload();
  // Clicks an own link, since this one would wait again for a picture that is slow.
  const link = document.createElement("a");
  link.href = downloadLink.href;
  link.download = downloadLink.download;
  link.click();
});

// The template may still be loading, or may have failed to load.
const readEmail = async () => {
  await ready;
  if (email.isLoaded()) {
    pictureCheck.update();
    await pictureCheck.settle();
    return email.getHtml();
  }
  // The file alone would leave out the edits without a word.
  if (hasSavedEdits(id)) throw new Error("Unable to load the saved edits");
  return getFileContent(template.file);
};

copyHtmlButton.addEventListener("click", () => copyToClipboard(copyHtmlButton, readEmail));
copyTextButton.addEventListener("click", () =>
  copyToClipboard(copyTextButton, async () => emailToText(await readEmail())),
);

const init = async () => {
  let html;
  try {
    html = await getFileContent(template.file);
  } catch (error) {
    frame.src = template.file;
    if (hasSavedEdits(id)) editsWarning.hidden = false;
    else downloadLink.href = template.file;
    steps.showOnly("get");
    return;
  }
  savedEdits.open(html);
  renderFrame();
  updateDownload();

  companyName = initCompanyName({
    email,
    onChange: (change) => recordChange(change, { from: "name" }),
  });
  customizer = initCustomizer({
    colors: email.colors,
    onInput: (color, value, change) => {
      email.setColor(color, value);
      recordChange(change, { from: "colors" });
    },
  });
  brandOffer = initBrandOffer({
    id,
    email,
    onUse: ({ logoSize, ...brand }) => {
      if (brand.logo && logoSize) email.setPictureSize(brand.logo, logoSize);
      email.useBrand(brand);
      recordChange({ name: "your brand" });
    },
  });
  // Someone who comes back goes on where they were.
  steps.show(email.countChanges() ? "edit" : "brand");
  backNote.show(email.countChanges());
  refreshAll({ target: null });
  pictureCheck.update();

  window.addEventListener("storage", (event) => {
    if (savedEdits.isAbout(event)) takeNewerEdits({ isOtherTab: true });
  });
  // The browser's Back button can show this page as it was before later edits.
  window.addEventListener("pageshow", ({ persisted }) => {
    if (persisted) takeNewerEdits();
  });
};

const ready = init();
