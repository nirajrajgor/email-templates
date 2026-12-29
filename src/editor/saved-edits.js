// Keeps the edits to a template in this browser, and in step with other tabs that have
// the same template open.
//
// Each save has the whole email. So a tab takes over what another one saved before it
// saves again, or it would delete that.

// Every site on nirajrajgor.github.io shares the storage, so the key starts with this
// one's name.
const toKey = (id) => `email-templates:edits:${id}`;

const readText = (key, getStorage) => {
  try {
    return getStorage().getItem(key);
  } catch {
    // The storage can be turned off in the browser's settings.
    return null;
  }
};

export const hasSavedEdits = (id, getStorage = () => localStorage) =>
  readText(toKey(id), getStorage) !== null;

// email is what createEditedEmail returns, for the template with this id.
export const createSavedEdits = ({ id, email, getStorage = () => localStorage }) => {
  const key = toKey(id);
  const read = () => readText(key, getStorage);
  let file = null;
  // What the browser has saved as far as this tab knows, and whether this tab saved it.
  let known = null;
  let isOwn = false;
  let isSaved = true;

  const load = () => {
    known = read();
    isOwn = false;
    try {
      email.load(file, JSON.parse(known));
      email.getHtml({ withIds: true });
    } catch {
      // Saved edits that can't be read must not keep the template from opening.
      email.load(file);
    }
  };

  const save = () => {
    try {
      const text = email.countChanges() ? JSON.stringify(email.getSaved()) : null;
      if (text === null) getStorage().removeItem(key);
      else getStorage().setItem(key, text);
      known = text;
      isOwn = true;
      isSaved = true;
    } catch {
      // The storage can be full, or turned off in the browser's settings.
      isSaved = false;
    }
  };

  return {
    // Opens the email with the edits from an earlier visit. html is the template's file.
    open: (html) => {
      file = html;
      load();
    },
    // Call this after each change.
    save,
    // For what the page found out by itself, such as the size of a picture. Nobody changed
    // anything here, so this must not replace what another tab saved.
    saveDetails: () => {
      if (isOwn && read() === known) save();
    },
    // Opens what another tab saved, if anything, and returns whether it did. The steps to
    // undo go, because they would delete it too.
    takeNewer: () => {
      // Edits that could not be saved are only here.
      if (file === null || !isSaved || read() === known) return false;
      load();
      return true;
    },
    // Whether a storage event is about these edits.
    isAbout: (event) => event.key === key,
    // False once the last change could not be saved.
    isSaved: () => isSaved,
  };
};
