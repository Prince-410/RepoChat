import "@testing-library/jest-dom/vitest";

// This file is shared by every suite, including the server suites that opt into
// the `node` environment (for Web Crypto). Guard the browser-only stubs so the
// setup does not throw where there is no `window`.
const hasWindow = typeof window !== "undefined";

if (hasWindow) {
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: () => {},
  });

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}
