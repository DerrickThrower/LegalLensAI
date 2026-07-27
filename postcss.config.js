module.exports = {
  plugins: {
    // Tailwind v4 scans source files itself and handles vendor prefixing,
    // so no autoprefixer and no content globs are needed here.
    '@tailwindcss/postcss': {},
  },
};
