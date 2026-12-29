// The small picture of a logo in the panel.

export const createLogoThumb = () => {
  const root = document.createElement("span");
  root.className = "logo-thumb";
  const image = document.createElement("img");
  image.alt = "";
  root.append(image);
  return {
    root,
    image,
    // src is null for a picture that can't be shown. The background is the one that the
    // logo has in the email.
    sync: ({ src, background = "" }) => {
      image.hidden = !src;
      if (src && image.getAttribute("src") !== src) image.src = src;
      root.style.background = src ? background : "";
    },
  };
};
