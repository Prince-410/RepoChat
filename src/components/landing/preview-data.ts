export const previewData = {
  nav: ["New Chat", "Home", "Repositories", "Settings"],
  repo: "vercel/next.js",
  branch: "main",
  question: "How does routing work in this repo?",
  answer:
    "Routing is handled by the App Router. Each folder inside app/ maps to a URL segment, layout.tsx wraps its children, and page.tsx makes a segment publicly routable.",
  references: [
    { path: "app/layout.tsx", note: "Root layout" },
    { path: "app/page.tsx", note: "Index route" },
    { path: "app/api/", note: "Route handlers" },
  ],
  code: [
    [
      ["key", "export default function "],
      ["fn", "RootLayout"],
      ["plain", "({ children }) {"],
    ],
    [
      ["key", "  return "],
      ["plain", "<html lang="],
      ["str", '"en"'],
      ["plain", ">"],
    ],
    [["plain", "    <body>{children}</body>"]],
    [["plain", "  </html>"]],
    [["plain", "}"]],
  ] as [string, string][][],
  tree: [
    { name: "app", depth: 0, dir: true },
    { name: "layout.tsx", depth: 1 },
    { name: "page.tsx", depth: 1 },
    { name: "api", depth: 1, dir: true },
    { name: "components", depth: 0, dir: true },
    { name: "router.tsx", depth: 1 },
    { name: "packages", depth: 0, dir: true },
    { name: "next", depth: 1, dir: true },
    { name: "public", depth: 0, dir: true },
  ],
};
