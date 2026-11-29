// @ts-check
/** @type {import('@docusaurus/plugin-content-docs').SidebarsConfig} */
const sidebars = {
  protocol: [
    "intro",
    "quick-start",
    {
      type: "category",
      label: "Protocol",
      collapsed: false,
      items: ["uris", "methods", "entities", "functions", "sub-pub", "errors"],
    },
    "javascript-api",
    {
      type: "category",
      label: "Platforms",
      collapsed: false,
      items: ["platforms/web", "platforms/electron", "platforms/android"],
    },
    "security",
    "server-setup",
  ],
};

export default sidebars;
