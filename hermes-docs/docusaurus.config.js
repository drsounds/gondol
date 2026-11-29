// @ts-check
// The hm:// protocol's documentation, a Docusaurus site of its own beside gondol's VitePress docs
// (docs/). .github/workflows/docs.yml builds both and publishes this one under the other's base, at
// https://drsounds.github.io/gondol/hermes/. Run it locally with `npm start` in this folder.
import { themes as prismThemes } from "prism-react-renderer";

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "hm:// protocol",
  tagline: "One request/response API over every gondol app's entities and functions, with SUB and PUB.",
  favicon: "img/favicon.svg",
  url: "https://drsounds.github.io",
  baseUrl: process.env.HERMES_DOCS_BASE_URL ?? "/gondol/hermes/",
  organizationName: "drsounds",
  projectName: "gondol",
  trailingSlash: false,
  onBrokenLinks: "throw",
  markdown: { hooks: { onBrokenMarkdownLinks: "throw" } },
  i18n: { defaultLocale: "en", locales: ["en"] },
  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          routeBasePath: "/",
          sidebarPath: "./sidebars.js",
          editUrl: "https://github.com/drsounds/gondol/edit/main/hermes-docs/",
        },
        blog: false,
        theme: { customCss: "./src/css/custom.css" },
      }),
    ],
  ],
  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: { respectPrefersColorScheme: true },
      navbar: {
        title: "hm://",
        logo: { alt: "hm://", src: "img/favicon.svg" },
        items: [
          { type: "docSidebar", sidebarId: "protocol", position: "left", label: "Protocol" },
          { to: "/javascript-api", label: "JavaScript API", position: "left" },
          { href: "https://drsounds.github.io/gondol/", label: "Gondol docs", position: "right" },
          { href: "https://github.com/drsounds/gondol/tree/main/src/hermes", label: "Source", position: "right" },
        ],
      },
      footer: {
        style: "dark",
        links: [
          {
            title: "Protocol",
            items: [
              { label: "Introduction", to: "/" },
              { label: "Methods", to: "/methods" },
              { label: "SUB and PUB", to: "/sub-pub" },
            ],
          },
          {
            title: "Gondol",
            items: [
              { label: "Guide", href: "https://drsounds.github.io/gondol/" },
              { label: "GitHub", href: "https://github.com/drsounds/gondol" },
            ],
          },
        ],
        copyright: `Gondol · LGPL-3.0`,
      },
      prism: { theme: prismThemes.github, darkTheme: prismThemes.dracula, additionalLanguages: ["bash", "sql", "http", "java"] },
    }),
};

export default config;
