// The email in the preview: what people click there or reach with Tab, the outlines
// around it, and the keyboard focus.
//
// Elements are named by their ref, as in edited-email.js. The panel says what to outline
// and hears what was opened. A redraw replaces every element, so the outlines and the
// focus are put back after each one.

import { findClickedPlace, findLinePlace, isDrag, readPress } from "./click-place.js";
import { markTyping, TYPING_CSS } from "./typing-mark.js";

// The keyboard focus ring: a blue line with a white one inside it, which keeps
// it visible on a blue button or a dark card.
const RING_LINE = 3;
const RING_GAP = 2;
const RING_WIDTH = RING_LINE + RING_GAP;

// Without the pointer cursor, Safari on iPhone ignores taps on plain text.
const HIGHLIGHT_CSS = `
  [data-edit-id] { cursor: pointer; }
  /* A click on these is enough to type, with a mouse. */
  @media (pointer: fine) {
    [data-edit-text] { cursor: text; }
    [data-edit-text][data-edit-hover]:not([data-edit-selected]) { box-shadow: inset 0 0 0 9999px rgba(37, 99, 235, 0.09) !important; }
  }
  /* A drag would take the link along, instead of selecting its words. */
  a { -webkit-user-drag: none; }
  [data-edit-empty] { outline: 1px dashed #98a2b3; outline-offset: 2px; }
  [data-edit-empty]::after { content: "Empty text"; font: 500 13px/1.4 Arial, sans-serif; opacity: 0.7; }
  [data-edit-section] { outline: 1px dashed #2563eb; outline-offset: -1px; scroll-margin: 16px; }
  /* Some pictures have a style that turns the outline off. */
  [data-edit-hover] { outline: 1px solid #2563eb !important; outline-offset: 2px; }
  [data-edit-selected] { outline: 2px solid #2563eb !important; outline-offset: 2px; scroll-margin: 16px; }
  [data-edit-id]:focus-visible { outline: ${RING_LINE}px solid #2563eb !important; outline-offset: ${RING_GAP}px !important; box-shadow: 0 0 0 ${RING_GAP}px #fff !important; scroll-margin: 16px; }
  /* Over the section, so that it also shows where the section has a color of its own. */
  #edit-removal { background: rgba(217, 45, 32, 0.16); box-shadow: inset 0 0 0 2px #d92d20; pointer-events: none; position: absolute; z-index: 2147483647; }
  [data-edit-inset]:focus-visible { outline-offset: -${RING_LINE}px !important; box-shadow: inset 0 0 0 ${RING_WIDTH}px #fff !important; }
  ${TYPING_CSS}
`;

// Whether a focus ring around the element would be cut off, by the edge of the
// frame or by a parent that hides its overflow, such as a rounded card.
const isRingClipped = (element) => {
  const view = element.ownerDocument.defaultView;
  const ring = element.getBoundingClientRect();
  const isOutside = ({ left, top, right, bottom }) =>
    ring.left - RING_WIDTH < left ||
    ring.top - RING_WIDTH < top ||
    ring.right + RING_WIDTH > right ||
    ring.bottom + RING_WIDTH > bottom;
  const page = { left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight };
  if (isOutside(page)) return true;
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflow } = view.getComputedStyle(node);
    if (overflow !== "visible" && isOutside(node.getBoundingClientRect())) return true;
  }
  return false;
};

export const isOpenKey = ({ key, ctrlKey, metaKey, altKey }) =>
  (key === "Enter" || key === " ") && !ctrlKey && !metaKey && !altKey;

const findRef = (element) => element.closest?.("[data-edit-id]")?.dataset.editId || null;

// - onPress runs for every click in the email, and each key press that opens something.
// - onOpen gets the ref of what to open, with isKeyboard. After a click with the mouse it
//   also gets findPlace, which takes a ref and its text, and returns the place in that text
//   that was clicked. See findClickedPlace.
// - onEscape runs when someone presses Escape in the email.
export const createEmailView = ({ frame, email, onPress, onOpen, onEscape }) => {
  let doc = null;
  // The refs with an outline.
  let outlined = { section: null, selected: null };
  // The section that would be removed, while someone is about to.
  let removalRef = null;
  // The text that someone types in, and where: { ref, text, start, end }.
  let typing = null;
  // The element that has the keyboard focus in the email, or had it last.
  let focusedRef = null;
  // Whether that element shows its focus ring, which it has to keep in a redraw.
  let hasRing = false;
  // Where Enter or Space went down in the email. A release alone opens nothing.
  let pressed = null;
  let needsReveal = false;
  let revealRef = null;

  const find = (ref) => doc?.querySelector(`[data-edit-id="${ref}"]`);

  const mark = (attribute, ref) => {
    doc
      ?.querySelectorAll(`[${attribute}]`)
      .forEach((element) => element.removeAttribute(attribute));
    if (ref !== null) find(ref)?.setAttribute(attribute, "");
  };

  const outline = ({ section, selected }) => {
    outlined = { section, selected };
    mark("data-edit-section", section);
    mark("data-edit-selected", selected);
    // An element that was pointed at can still have its outline.
    if (selected === null && section === null) mark("data-edit-hover", null);
  };

  const markRemoval = (ref) => {
    removalRef = ref;
    doc?.getElementById("edit-removal")?.remove();
    const element = ref !== null && find(ref);
    if (!element) return;
    const { left, top, width, height } = element.getBoundingClientRect();
    const { scrollX, scrollY } = doc.defaultView;
    const cover = doc.createElement("div");
    cover.id = "edit-removal";
    Object.assign(cover.style, {
      left: `${left + scrollX}px`,
      top: `${top + scrollY}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    // Outside the body, whose own position would move it.
    doc.documentElement.append(cover);
  };

  const syncTyping = () => {
    if (doc) markTyping(doc, typing && find(typing.ref), typing ?? undefined);
  };

  const scrollTo = (ref, block = "nearest") => find(ref)?.scrollIntoView({ block });

  const findHovered = (element) => {
    const ref = findRef(element);
    return ref && (email.describe(ref)?.id ?? null);
  };

  // Everything a click can pick becomes a Tab stop, in the order of the email. The texts
  // also get the pointer of a text.
  const addTabStops = () => {
    doc.querySelectorAll("[data-edit-id]").forEach((node) => {
      const ref = node.dataset.editId;
      const element = email.describe(ref);
      if (element?.fields.some(({ kind }) => kind === "rich")) node.dataset.editText = "";
      if (element?.id !== ref) {
        // A link in a sentence opens with the sentence.
        if (node.tagName === "A") node.tabIndex = -1;
        return;
      }
      node.tabIndex = 0;
      node.setAttribute("aria-description", `${element.label}, press Enter to edit`);
    });
  };

  // Marks a new email the way the last one was marked.
  const showRedrawn = () => {
    outline(outlined);
    markRemoval(removalRef);
    addTabStops();
    syncTyping();
    // Replacing the email drops the focus of the element that had it.
    if (focusedRef !== null && document.activeElement === frame) {
      find(focusedRef)?.focus({ preventScroll: true, focusVisible: hasRing || undefined });
    }
  };

  // Where Tab goes on after a section is removed. The line beside it can be
  // gone too, and with it a place that Tab stopped at. The frame still shows the
  // email from before the removal.
  const findStopBeside = (ref) => {
    const removed = find(ref);
    // A new duplicate can be removed before it is in the email.
    if (!removed) return focusedRef;
    const stops = [...doc.querySelectorAll('[tabindex="0"]')];
    const isLeft = ({ dataset }) => email.isPresent(dataset.editId);
    const last = stops.findLastIndex((stop) => removed.contains(stop));
    const stop = stops.slice(last + 1).find(isLeft) ?? stops.findLast(isLeft);
    return stop.dataset.editId;
  };

  const listen = () => {
    // A tap must not start the typing, or the keyboard of a phone would come up over
    // the email with every tap.
    let pointer = null;
    let press = null;
    doc.addEventListener("pointerdown", (event) => {
      pointer = event.pointerType;
      const text = event.target.closest?.("[data-edit-text]");
      press = { ...readPress(doc, event), text: text ? findHovered(text) : null, typing, isHeld: true };
    });
    const openAt = (ref, event) => {
      const findPlace = (textRef, text) =>
        findClickedPlace(find(textRef), event, text, {
          ...press,
          typing: press.typing?.ref === textRef ? press.typing : null,
        });
      onOpen(ref, { isKeyboard: false, ...(pointer === "mouse" && { findPlace }) });
    };
    // A drag that starts in a text is about that text, wherever it ends. The browser would
    // click on what is around both places, or on nothing when it ends outside the email.
    doc.addEventListener("mouseup", (event) => {
      // A press that started in the panel can end here too.
      if (event.button || !press?.isHeld) return;
      press.isHeld = false;
      const { text } = press;
      if (pointer !== "mouse" || !text || !isDrag(press, event)) return;
      if (findHovered(event.target) === text) return;
      press.isOver = true;
      // The click comes right after this, if there is one.
      setTimeout(() => (press.isOver = false));
      onPress();
      openAt(text, event);
    });
    doc.addEventListener("click", (event) => {
      // The email's own links would replace the preview.
      event.preventDefault();
      if (press?.isOver) return;
      onPress();
      const ref = findRef(event.target);
      if (!ref) return;
      // A screen reader clicks without a mouse, which leaves the detail at 0.
      if (event.detail === 0) onOpen(ref, { isKeyboard: true });
      else openAt(ref, event);
    });
    doc.addEventListener("keydown", (event) => {
      if (event.key === "Escape") onEscape();
      // Another key, such as Escape, cancels a press that is still held.
      pressed = isOpenKey(event) ? findRef(event.target) : null;
      // Enter would also click a link, and Space would scroll the page.
      if (isOpenKey(event)) event.preventDefault();
    });
    // Opening on the key press would let a held key repeat into the field.
    doc.addEventListener("keyup", (event) => {
      if (!isOpenKey(event)) return;
      const ref = findRef(event.target);
      const isPressed = ref !== null && ref === pressed;
      pressed = null;
      if (!isPressed) return;
      onPress();
      onOpen(ref, { isKeyboard: true });
    });
    doc.addEventListener("focusin", (event) => {
      focusedRef = event.target.dataset.editId ?? null;
      hasRing = event.target.matches(":focus-visible");
      event.target.toggleAttribute("data-edit-inset", isRingClipped(event.target));
    });
    // A finger does not hover, and nothing would take the outline away again.
    doc.addEventListener("pointerover", ({ target, pointerType }) =>
      mark("data-edit-hover", pointerType === "touch" ? null : findHovered(target)),
    );
    doc.addEventListener("mouseleave", () => mark("data-edit-hover", null));
    // A picture that loads can move the text away from the caret.
    ["load", "error"].forEach((type) => doc.addEventListener(type, syncTyping, true));
    doc.defaultView.addEventListener("resize", syncTyping);
  };

  return {
    // Runs once for a document, which stays when the email in it is redrawn.
    attach: (next) => {
      doc = next;
      const sheet = new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync(HIGHLIGHT_CSS);
      doc.adoptedStyleSheets = [sheet];
      listen();
      showRedrawn();
    },
    // Call this after each redraw.
    showRedrawn,

    // Outlines the selected element and the section around it, each a ref or null.
    outline,
    // Shows in red what the Remove button would take, or nothing for null.
    markRemoval,
    isTyping: () => typing !== null,
    // See findLinePlace.
    findLinePlace: (ref, text, place, how) => findLinePlace(find(ref), text, place, how),
    // Takes the text that someone types in from a newer version of the email. Returns
    // whether it is in both. Call showRedrawn after it.
    replaceTyped: (next) => {
      const element = typing && find(typing.ref);
      const newer = element && next.querySelector(`[data-edit-id="${typing.ref}"]`);
      if (newer) element.replaceWith(newer);
      return Boolean(newer);
    },
    // Shows the caret or the selected words of the box in the panel, or nothing for null.
    showTyping: (next) => {
      typing = next;
      // The words that a double-click selected are selected in the box now, and stay
      // selected here only as long as they are there.
      const selection = doc?.getSelection();
      if (typing && !selection.isCollapsed) {
        selection.collapse(selection.anchorNode, selection.anchorOffset);
      }
      syncTyping();
    },
    scrollTo,
    // Shows an element without selecting it.
    point: (ref) => {
      scrollTo(ref, "center");
      mark("data-edit-hover", ref);
    },
    // Scrolls to the outlined section once the email is drawn and has its new height, or
    // there may be nowhere to scroll. The page calls reveal then. With a ref, it shows that
    // element without selecting it.
    revealSoon: (ref = null) => {
      needsReveal = true;
      revealRef = ref;
    },
    reveal: () => {
      if (!needsReveal) return;
      needsReveal = false;
      scrollTo(revealRef ?? outlined.section);
      if (revealRef !== null) mark("data-edit-hover", revealRef);
    },

    // Without a ref, the focus goes back to where it was last. Before a new duplicate is in
    // the email, only the frame can take the focus, and the redraw passes it on.
    focus: (ref = focusedRef) => {
      focusedRef = ref;
      // After a click in the email, the browser would show no ring for this.
      hasRing = true;
      frame.focus();
      find(ref)?.focus({ focusVisible: true });
    },
    // Call this once the section with this ref is removed, and before the redraw.
    leave: (ref) => {
      focusedRef = findStopBeside(ref);
    },
    // Call this after an undo. The element with the focus can be gone, and then ref gets it.
    keepFocus: (ref) => {
      if (focusedRef !== null && !email.isPresent(focusedRef)) focusedRef = ref;
    },
  };
};
