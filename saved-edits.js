// Edits are kept in this browser, for each template on its own. Every site on
// nirajrajgor.github.io shares the storage, so the key starts with this one's name.
export const editsKey = (id) => `email-templates:edits:${id}`;

export const hasSavedEdits = (id) => {
  try {
    return localStorage.getItem(editsKey(id)) !== null;
  } catch {
    // The storage can be turned off in the browser's settings.
    return false;
  }
};
