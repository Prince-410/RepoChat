import type { Repository } from "@/types/repository";

export const mockRepositories: Repository[] = [
  {
    id: "repo-nextjs",
    name: "next.js",
    fullName: "vercel/next.js",
    defaultBranch: "main",
    branches: ["main", "canary", "develop"],
    language: "TypeScript",
    fileCount: 4200,
    lineCount: 890000,
    updatedAt: "2026-10-21T18:45:00Z",
    fileTree: [
      {
        name: "app",
        path: "app",
        type: "directory",
        children: [
          {
            name: "layout.tsx",
            path: "app/layout.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "page.tsx",
            path: "app/page.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "globals.css",
            path: "app/globals.css",
            type: "file",
            language: "CSS",
          },
          {
            name: "api",
            path: "app/api",
            type: "directory",
            children: [
              {
                name: "auth",
                path: "app/api/auth",
                type: "directory",
                children: [
                  {
                    name: "route.ts",
                    path: "app/api/auth/route.ts",
                    type: "file",
                    language: "TypeScript",
                  },
                  {
                    name: "callback",
                    path: "app/api/auth/callback",
                    type: "directory",
                    children: [
                      {
                        name: "route.ts",
                        path: "app/api/auth/callback/route.ts",
                        type: "file",
                        language: "TypeScript",
                      },
                    ],
                  },
                ],
              },
              {
                name: "users",
                path: "app/api/users",
                type: "directory",
                children: [
                  {
                    name: "route.ts",
                    path: "app/api/users/route.ts",
                    type: "file",
                    language: "TypeScript",
                  },
                ],
              },
            ],
          },
          {
            name: "dashboard",
            path: "app/dashboard",
            type: "directory",
            children: [
              {
                name: "page.tsx",
                path: "app/dashboard/page.tsx",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "layout.tsx",
                path: "app/dashboard/layout.tsx",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "settings",
                path: "app/dashboard/settings",
                type: "directory",
                children: [
                  {
                    name: "page.tsx",
                    path: "app/dashboard/settings/page.tsx",
                    type: "file",
                    language: "TypeScript",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "pages",
        path: "pages",
        type: "directory",
        children: [
          {
            name: "_app.tsx",
            path: "pages/_app.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "_document.tsx",
            path: "pages/_document.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "index.tsx",
            path: "pages/index.tsx",
            type: "file",
            language: "TypeScript",
          },
        ],
      },
      {
        name: "packages",
        path: "packages",
        type: "directory",
        children: [
          {
            name: "next",
            path: "packages/next",
            type: "directory",
            children: [
              {
                name: "src",
                path: "packages/next/src",
                type: "directory",
                children: [
                  {
                    name: "server",
                    path: "packages/next/src/server",
                    type: "directory",
                    children: [
                      {
                        name: "next-server.ts",
                        path: "packages/next/src/server/next-server.ts",
                        type: "file",
                        language: "TypeScript",
                      },
                      {
                        name: "render.tsx",
                        path: "packages/next/src/server/render.tsx",
                        type: "file",
                        language: "TypeScript",
                      },
                      {
                        name: "router.ts",
                        path: "packages/next/src/server/router.ts",
                        type: "file",
                        language: "TypeScript",
                      },
                    ],
                  },
                  {
                    name: "client",
                    path: "packages/next/src/client",
                    type: "directory",
                    children: [
                      {
                        name: "index.tsx",
                        path: "packages/next/src/client/index.tsx",
                        type: "file",
                        language: "TypeScript",
                      },
                      {
                        name: "link.tsx",
                        path: "packages/next/src/client/link.tsx",
                        type: "file",
                        language: "TypeScript",
                      },
                      {
                        name: "image.tsx",
                        path: "packages/next/src/client/image.tsx",
                        type: "file",
                        language: "TypeScript",
                      },
                    ],
                  },
                  {
                    name: "shared",
                    path: "packages/next/src/shared",
                    type: "directory",
                    children: [
                      {
                        name: "lib",
                        path: "packages/next/src/shared/lib",
                        type: "directory",
                        children: [
                          {
                            name: "router",
                            path: "packages/next/src/shared/lib/router",
                            type: "directory",
                            children: [
                              {
                                name: "router.ts",
                                path: "packages/next/src/shared/lib/router/router.ts",
                                type: "file",
                                language: "TypeScript",
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              {
                name: "package.json",
                path: "packages/next/package.json",
                type: "file",
                language: "JSON",
              },
            ],
          },
          {
            name: "create-next-app",
            path: "packages/create-next-app",
            type: "directory",
            children: [
              {
                name: "index.ts",
                path: "packages/create-next-app/index.ts",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "create-app.ts",
                path: "packages/create-next-app/create-app.ts",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "templates",
                path: "packages/create-next-app/templates",
                type: "directory",
                children: [
                  {
                    name: "default",
                    path: "packages/create-next-app/templates/default",
                    type: "directory",
                    children: [
                      {
                        name: "page.tsx",
                        path: "packages/create-next-app/templates/default/page.tsx",
                        type: "file",
                        language: "TypeScript",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "components",
        path: "components",
        type: "directory",
        children: [
          {
            name: "Header.tsx",
            path: "components/Header.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "Footer.tsx",
            path: "components/Footer.tsx",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "ui",
            path: "components/ui",
            type: "directory",
            children: [
              {
                name: "Button.tsx",
                path: "components/ui/Button.tsx",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "Modal.tsx",
                path: "components/ui/Modal.tsx",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "Input.tsx",
                path: "components/ui/Input.tsx",
                type: "file",
                language: "TypeScript",
              },
            ],
          },
        ],
      },
      {
        name: "lib",
        path: "lib",
        type: "directory",
        children: [
          {
            name: "auth.ts",
            path: "lib/auth.ts",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "db.ts",
            path: "lib/db.ts",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "utils.ts",
            path: "lib/utils.ts",
            type: "file",
            language: "TypeScript",
          },
          {
            name: "hooks",
            path: "lib/hooks",
            type: "directory",
            children: [
              {
                name: "useAuth.ts",
                path: "lib/hooks/useAuth.ts",
                type: "file",
                language: "TypeScript",
              },
              {
                name: "useSession.ts",
                path: "lib/hooks/useSession.ts",
                type: "file",
                language: "TypeScript",
              },
            ],
          },
        ],
      },
      {
        name: "public",
        path: "public",
        type: "directory",
        children: [
          {
            name: "favicon.ico",
            path: "public/favicon.ico",
            type: "file",
          },
          {
            name: "next.svg",
            path: "public/next.svg",
            type: "file",
          },
          {
            name: "vercel.svg",
            path: "public/vercel.svg",
            type: "file",
          },
        ],
      },
      {
        name: "next.config.js",
        path: "next.config.js",
        type: "file",
        language: "JavaScript",
      },
      {
        name: "tsconfig.json",
        path: "tsconfig.json",
        type: "file",
        language: "JSON",
      },
      {
        name: "package.json",
        path: "package.json",
        type: "file",
        language: "JSON",
      },
    ],
  },
  {
    id: "repo-react",
    name: "react",
    fullName: "facebook/react",
    defaultBranch: "main",
    branches: ["main", "stable", "experimental"],
    language: "JavaScript",
    fileCount: 3100,
    lineCount: 720000,
    updatedAt: "2026-10-22T09:12:00Z",
    fileTree: [
      {
        name: "packages",
        path: "packages",
        type: "directory",
        children: [
          {
            name: "react",
            path: "packages/react",
            type: "directory",
            children: [
              {
                name: "src",
                path: "packages/react/src",
                type: "directory",
                children: [
                  {
                    name: "React.js",
                    path: "packages/react/src/React.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactElement.js",
                    path: "packages/react/src/ReactElement.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactHooks.js",
                    path: "packages/react/src/ReactHooks.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactContext.js",
                    path: "packages/react/src/ReactContext.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "jsx",
                    path: "packages/react/src/jsx",
                    type: "directory",
                    children: [
                      {
                        name: "ReactJSXElement.js",
                        path: "packages/react/src/jsx/ReactJSXElement.js",
                        type: "file",
                        language: "JavaScript",
                      },
                    ],
                  },
                ],
              },
              {
                name: "index.js",
                path: "packages/react/index.js",
                type: "file",
                language: "JavaScript",
              },
              {
                name: "package.json",
                path: "packages/react/package.json",
                type: "file",
                language: "JSON",
              },
            ],
          },
          {
            name: "react-dom",
            path: "packages/react-dom",
            type: "directory",
            children: [
              {
                name: "src",
                path: "packages/react-dom/src",
                type: "directory",
                children: [
                  {
                    name: "client",
                    path: "packages/react-dom/src/client",
                    type: "directory",
                    children: [
                      {
                        name: "ReactDOMRoot.js",
                        path: "packages/react-dom/src/client/ReactDOMRoot.js",
                        type: "file",
                        language: "JavaScript",
                      },
                      {
                        name: "ReactDOMComponent.js",
                        path: "packages/react-dom/src/client/ReactDOMComponent.js",
                        type: "file",
                        language: "JavaScript",
                      },
                    ],
                  },
                  {
                    name: "server",
                    path: "packages/react-dom/src/server",
                    type: "directory",
                    children: [
                      {
                        name: "ReactDOMServerRendering.js",
                        path: "packages/react-dom/src/server/ReactDOMServerRendering.js",
                        type: "file",
                        language: "JavaScript",
                      },
                    ],
                  },
                  {
                    name: "events",
                    path: "packages/react-dom/src/events",
                    type: "directory",
                    children: [
                      {
                        name: "DOMPluginEventSystem.js",
                        path: "packages/react-dom/src/events/DOMPluginEventSystem.js",
                        type: "file",
                        language: "JavaScript",
                      },
                      {
                        name: "ReactDOMEventListener.js",
                        path: "packages/react-dom/src/events/ReactDOMEventListener.js",
                        type: "file",
                        language: "JavaScript",
                      },
                    ],
                  },
                ],
              },
              {
                name: "index.js",
                path: "packages/react-dom/index.js",
                type: "file",
                language: "JavaScript",
              },
              {
                name: "package.json",
                path: "packages/react-dom/package.json",
                type: "file",
                language: "JSON",
              },
            ],
          },
          {
            name: "react-reconciler",
            path: "packages/react-reconciler",
            type: "directory",
            children: [
              {
                name: "src",
                path: "packages/react-reconciler/src",
                type: "directory",
                children: [
                  {
                    name: "ReactFiber.js",
                    path: "packages/react-reconciler/src/ReactFiber.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactFiberWorkLoop.js",
                    path: "packages/react-reconciler/src/ReactFiberWorkLoop.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactFiberHooks.js",
                    path: "packages/react-reconciler/src/ReactFiberHooks.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "ReactFiberReconciler.js",
                    path: "packages/react-reconciler/src/ReactFiberReconciler.js",
                    type: "file",
                    language: "JavaScript",
                  },
                ],
              },
            ],
          },
          {
            name: "scheduler",
            path: "packages/scheduler",
            type: "directory",
            children: [
              {
                name: "src",
                path: "packages/scheduler/src",
                type: "directory",
                children: [
                  {
                    name: "Scheduler.js",
                    path: "packages/scheduler/src/Scheduler.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "SchedulerMinHeap.js",
                    path: "packages/scheduler/src/SchedulerMinHeap.js",
                    type: "file",
                    language: "JavaScript",
                  },
                  {
                    name: "SchedulerPriorities.js",
                    path: "packages/scheduler/src/SchedulerPriorities.js",
                    type: "file",
                    language: "JavaScript",
                  },
                ],
              },
              {
                name: "index.js",
                path: "packages/scheduler/index.js",
                type: "file",
                language: "JavaScript",
              },
            ],
          },
        ],
      },
      {
        name: "fixtures",
        path: "fixtures",
        type: "directory",
        children: [
          {
            name: "dom",
            path: "fixtures/dom",
            type: "directory",
            children: [
              {
                name: "src",
                path: "fixtures/dom/src",
                type: "directory",
                children: [
                  {
                    name: "index.js",
                    path: "fixtures/dom/src/index.js",
                    type: "file",
                    language: "JavaScript",
                  },
                ],
              },
              {
                name: "package.json",
                path: "fixtures/dom/package.json",
                type: "file",
                language: "JSON",
              },
            ],
          },
          {
            name: "flight",
            path: "fixtures/flight",
            type: "directory",
            children: [
              {
                name: "server",
                path: "fixtures/flight/server",
                type: "directory",
                children: [
                  {
                    name: "global.js",
                    path: "fixtures/flight/server/global.js",
                    type: "file",
                    language: "JavaScript",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "scripts",
        path: "scripts",
        type: "directory",
        children: [
          {
            name: "rollup",
            path: "scripts/rollup",
            type: "directory",
            children: [
              {
                name: "build.js",
                path: "scripts/rollup/build.js",
                type: "file",
                language: "JavaScript",
              },
              {
                name: "bundles.js",
                path: "scripts/rollup/bundles.js",
                type: "file",
                language: "JavaScript",
              },
            ],
          },
          {
            name: "jest",
            path: "scripts/jest",
            type: "directory",
            children: [
              {
                name: "config.base.js",
                path: "scripts/jest/config.base.js",
                type: "file",
                language: "JavaScript",
              },
            ],
          },
        ],
      },
      {
        name: "package.json",
        path: "package.json",
        type: "file",
        language: "JSON",
      },
      {
        name: "README.md",
        path: "README.md",
        type: "file",
        language: "Markdown",
      },
    ],
  },
  {
    id: "repo-flask",
    name: "flask",
    fullName: "pallets/flask",
    defaultBranch: "main",
    branches: ["main", "2.x", "develop"],
    language: "Python",
    fileCount: 280,
    lineCount: 45000,
    updatedAt: "2026-10-20T11:30:00Z",
    fileTree: [
      {
        name: "src",
        path: "src",
        type: "directory",
        children: [
          {
            name: "flask",
            path: "src/flask",
            type: "directory",
            children: [
              {
                name: "__init__.py",
                path: "src/flask/__init__.py",
                type: "file",
                language: "Python",
              },
              {
                name: "app.py",
                path: "src/flask/app.py",
                type: "file",
                language: "Python",
              },
              {
                name: "blueprints.py",
                path: "src/flask/blueprints.py",
                type: "file",
                language: "Python",
              },
              {
                name: "cli.py",
                path: "src/flask/cli.py",
                type: "file",
                language: "Python",
              },
              {
                name: "config.py",
                path: "src/flask/config.py",
                type: "file",
                language: "Python",
              },
              {
                name: "ctx.py",
                path: "src/flask/ctx.py",
                type: "file",
                language: "Python",
              },
              {
                name: "globals.py",
                path: "src/flask/globals.py",
                type: "file",
                language: "Python",
              },
              {
                name: "helpers.py",
                path: "src/flask/helpers.py",
                type: "file",
                language: "Python",
              },
              {
                name: "logging.py",
                path: "src/flask/logging.py",
                type: "file",
                language: "Python",
              },
              {
                name: "sessions.py",
                path: "src/flask/sessions.py",
                type: "file",
                language: "Python",
              },
              {
                name: "templating.py",
                path: "src/flask/templating.py",
                type: "file",
                language: "Python",
              },
              {
                name: "testing.py",
                path: "src/flask/testing.py",
                type: "file",
                language: "Python",
              },
              {
                name: "views.py",
                path: "src/flask/views.py",
                type: "file",
                language: "Python",
              },
              {
                name: "wrappers.py",
                path: "src/flask/wrappers.py",
                type: "file",
                language: "Python",
              },
              {
                name: "json",
                path: "src/flask/json",
                type: "directory",
                children: [
                  {
                    name: "__init__.py",
                    path: "src/flask/json/__init__.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "provider.py",
                    path: "src/flask/json/provider.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "tag.py",
                    path: "src/flask/json/tag.py",
                    type: "file",
                    language: "Python",
                  },
                ],
              },
              {
                name: "sansio",
                path: "src/flask/sansio",
                type: "directory",
                children: [
                  {
                    name: "app.py",
                    path: "src/flask/sansio/app.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "blueprints.py",
                    path: "src/flask/sansio/blueprints.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "scaffold.py",
                    path: "src/flask/sansio/scaffold.py",
                    type: "file",
                    language: "Python",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: "tests",
        path: "tests",
        type: "directory",
        children: [
          {
            name: "conftest.py",
            path: "tests/conftest.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_app.py",
            path: "tests/test_app.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_blueprints.py",
            path: "tests/test_blueprints.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_config.py",
            path: "tests/test_config.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_helpers.py",
            path: "tests/test_helpers.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_templating.py",
            path: "tests/test_templating.py",
            type: "file",
            language: "Python",
          },
          {
            name: "test_views.py",
            path: "tests/test_views.py",
            type: "file",
            language: "Python",
          },
        ],
      },
      {
        name: "docs",
        path: "docs",
        type: "directory",
        children: [
          {
            name: "conf.py",
            path: "docs/conf.py",
            type: "file",
            language: "Python",
          },
          {
            name: "index.rst",
            path: "docs/index.rst",
            type: "file",
          },
          {
            name: "quickstart.rst",
            path: "docs/quickstart.rst",
            type: "file",
          },
          {
            name: "api.rst",
            path: "docs/api.rst",
            type: "file",
          },
          {
            name: "patterns",
            path: "docs/patterns",
            type: "directory",
            children: [
              {
                name: "appfactories.rst",
                path: "docs/patterns/appfactories.rst",
                type: "file",
              },
              {
                name: "sqlite3.rst",
                path: "docs/patterns/sqlite3.rst",
                type: "file",
              },
            ],
          },
        ],
      },
      {
        name: "examples",
        path: "examples",
        type: "directory",
        children: [
          {
            name: "tutorial",
            path: "examples/tutorial",
            type: "directory",
            children: [
              {
                name: "flaskr",
                path: "examples/tutorial/flaskr",
                type: "directory",
                children: [
                  {
                    name: "__init__.py",
                    path: "examples/tutorial/flaskr/__init__.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "db.py",
                    path: "examples/tutorial/flaskr/db.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "auth.py",
                    path: "examples/tutorial/flaskr/auth.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "blog.py",
                    path: "examples/tutorial/flaskr/blog.py",
                    type: "file",
                    language: "Python",
                  },
                  {
                    name: "schema.sql",
                    path: "examples/tutorial/flaskr/schema.sql",
                    type: "file",
                    language: "SQL",
                  },
                ],
              },
            ],
          },
          {
            name: "javascript",
            path: "examples/javascript",
            type: "directory",
            children: [
              {
                name: "app.py",
                path: "examples/javascript/app.py",
                type: "file",
                language: "Python",
              },
            ],
          },
        ],
      },
      {
        name: "pyproject.toml",
        path: "pyproject.toml",
        type: "file",
      },
      {
        name: "README.md",
        path: "README.md",
        type: "file",
        language: "Markdown",
      },
      {
        name: "CHANGES.rst",
        path: "CHANGES.rst",
        type: "file",
      },
    ],
  },
];

export function getRepositoryById(id: string): Repository | undefined {
  return mockRepositories.find((repo) => repo.id === id);
}

export function getRepositoryByFullName(fullName: string): Repository | undefined {
  return mockRepositories.find((repo) => repo.fullName === fullName);
}
