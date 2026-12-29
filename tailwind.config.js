/** @type {import('tailwindcss').Config} */
export default {
  content: ["./*.html", "./src/**/*.js", "./partials/*.html"],
  plugins: [require("tailwindcss-animated")],
};
