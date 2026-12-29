// Reads the colors of logos, to see whether they show on their background.

// Wide enough for the letters of a name, and small enough to go through while typing.
const MAX_WIDTH = 200;
const MAX_WAIT = 8000;

// A website has to allow this, and many don't. The preview loads the same logo without
// asking, and the browser could answer from that, so this skips the cache.
const loadImage = async (link) => {
  const response = await fetch(link, {
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(MAX_WAIT),
  });
  if (!response.ok) throw new Error("Unable to load the logo");
  const url = URL.createObjectURL(await response.blob());
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
};

const readPixels = (image) => {
  const { naturalWidth, naturalHeight } = image;
  const width = Math.min(MAX_WIDTH, naturalWidth);
  const height = Math.round((naturalHeight * width) / naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, width, height);
  // Throws when the logo has no size, such as an SVG that does not say it.
  return context.getImageData(0, 0, width, height);
};

// onResult runs once it is known whether a logo can be read.
export const createLogoPixels = ({ onResult }) => {
  const pictures = new Map();
  const load = async (link) => {
    pictures.set(link, undefined);
    try {
      pictures.set(link, readPixels(await loadImage(link)));
    } catch {
      pictures.set(link, null);
    }
    onResult();
  };
  return {
    // The pixels of a logo, null when they can't be read, or undefined until then.
    get: (link) => {
      if (!pictures.has(link)) load(link);
      return pictures.get(link);
    },
  };
};
