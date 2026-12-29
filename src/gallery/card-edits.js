// A card says "Customize" in the page's HTML. This changes it to "Continue editing"
// when the template has saved edits in this browser.
import { hasSavedEdits } from "../editor/saved-edits.js";

const buttons = document.querySelectorAll(".catalog-card-edit");

const syncLabels = () =>
  buttons.forEach((button) => {
    const isEdited = hasSavedEdits(new URL(button.href).searchParams.get("template"));
    button.classList.toggle("is-edited", isEdited);
    button.querySelector(".catalog-card-edit-label").textContent = isEdited
      ? "Continue editing"
      : "Customize";
  });

syncLabels();
// The browser's Back button can show this page as it was before the edits.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) syncLabels();
});
// The template can be open in another tab.
window.addEventListener("storage", syncLabels);
