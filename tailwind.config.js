module.exports = {
  // The postcss7-compat plugin is Tailwind v2, which reads `purge`, not
  // `content` — with `content` the config was ignored and every utility
  // class (~3.8 MB of CSS) shipped in the bundle.
  purge: {
    enabled: true,
    content: [
      "./src/**/*.{js,jsx,ts,tsx}",
      "./public/index.html"
    ],
  },
  theme: {
    extend: {},
  },
  plugins: [],
}
