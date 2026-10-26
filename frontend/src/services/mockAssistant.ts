import type { ChatMessage, FileReference, CodeBlock } from "@/types/chat";

export interface AssistantResponse {
  content: string;
  fileReferences?: FileReference[] | undefined;
  codeBlocks?: CodeBlock[] | undefined;
  suggestedQuestions?: string[] | undefined;
}

interface RepoContextResponses {
  structure: AssistantResponse;
  auth: AssistantResponse;
  api: AssistantResponse;
  data: AssistantResponse;
  models: AssistantResponse;
  rag: AssistantResponse;
  dependencies: AssistantResponse;
  testing: AssistantResponse;
}

const NEXTJS_RESPONSES: RepoContextResponses = {
  structure: {
    content:
      "### Next.js Architecture Overview\n\nThis codebase (`vercel/next.js`) is organized as a monorepo using modern App Router principles:\n\n- **`app/`** — Houses application routes, route handlers, and nested layouts. Each folder maps directly to a URL segment.\n- **`packages/next/`** — The core framework engine containing the compiler, server runtime, and client navigation bundle.\n- **`components/`** — Shared UI components and layout wrappers.\n- **`lib/`** — Utility functions, session decoders, and data access layers.\n\nServer components are the default execution model, streaming HTML to clients while minimizing client-side JavaScript.",
    fileReferences: [
      { path: "app/layout.tsx", language: "TypeScript", note: "Root layout with theme & shell" },
      { path: "app/page.tsx", language: "TypeScript", note: "Home route definition" },
      {
        path: "packages/next/src/server/router.ts",
        language: "TypeScript",
        note: "Core server router",
      },
    ],
    codeBlocks: [
      {
        language: "typescript",
        filename: "app/layout.tsx",
        code: `export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}`,
      },
    ],
    suggestedQuestions: [
      "How are layouts nested in the app directory?",
      "Where are the API route handlers located?",
      "How does server-side rendering differ from static exports?",
    ],
  },
  auth: {
    content:
      "### Authentication Flow in Next.js\n\nAuthentication in this repository follows a secure session-based cookie strategy:\n\n1. **Credential Submission**: The user submits credentials to `app/api/auth/route.ts`.\n2. **JWT Verification**: The token is signed and verified via JOSE or iron-session in `lib/auth.ts`.\n3. **Cookie Injection**: An `httpOnly`, `SameSite=Lax` session cookie is attached to the response.\n4. **Middleware Guard**: `middleware.ts` intercepts protected route requests before page compilation.",
    fileReferences: [
      { path: "app/api/auth/route.ts", language: "TypeScript", note: "Auth API handlers" },
      { path: "lib/auth.ts", language: "TypeScript", note: "JWT signing & validation" },
      { path: "middleware.ts", language: "TypeScript", note: "Edge routing & cookie guards" },
    ],
    codeBlocks: [
      {
        language: "typescript",
        filename: "middleware.ts",
        code: `import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  const token = request.cookies.get('session')?.value;
  if (!token && request.nextUrl.pathname.startsWith('/dashboard')) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  return NextResponse.next();
}`,
      },
    ],
    suggestedQuestions: [
      "How does the auth token refresh mechanism work?",
      "Can we protect API routes without middleware?",
      "Where is user session context stored?",
    ],
  },
  api: {
    content:
      "### API Routes & Endpoint Handlers\n\nNext.js API routes reside within `app/api/` using HTTP method handlers (`GET`, `POST`, `PUT`, `DELETE`):\n\n- Requests are parsed with `await request.json()`.\n- Responses return standard web `NextResponse.json(...)` objects.\n- Built-in error boundaries capture unhandled exceptions and map them to HTTP 500 status codes.",
    fileReferences: [
      { path: "app/api/auth/route.ts", language: "TypeScript", note: "POST login / logout" },
      { path: "app/api/users/route.ts", language: "TypeScript", note: "CRUD user resources" },
    ],
    codeBlocks: [
      {
        language: "typescript",
        filename: "app/api/users/route.ts",
        code: `import { NextResponse } from 'next/server';

export async function GET() {
  const users = await db.user.findMany();
  return NextResponse.json({ data: users });
}`,
      },
    ],
    suggestedQuestions: [
      "How is request validation implemented in API routes?",
      "Can API routes stream SSE responses?",
    ],
  },
  data: {
    content:
      "### Data Flow & Server State\n\nIn Next.js App Router, data flows primarily from Server Components down into Client Components:\n\n1. Data is fetched directly inside async Server Components without client-side waterfalls.\n2. Mutations are executed through Server Actions or API routes.\n3. Cache revalidation occurs using `revalidatePath` and `revalidateTag`.",
    fileReferences: [
      { path: "app/page.tsx", language: "TypeScript", note: "Async server component data fetch" },
    ],
    suggestedQuestions: [
      "How does Next.js cache fetch requests?",
      "How do Server Actions update the UI?",
    ],
  },
  models: {
    content:
      "### Database Schema & Models\n\nData models in this project are defined using Prisma ORM with PostgreSQL. The schema file dictates relational models for Users, Repositories, and Sessions.",
    fileReferences: [
      { path: "prisma/schema.prisma", language: "Prisma", note: "Database schema definitions" },
    ],
    suggestedQuestions: [
      "How are migrations managed?",
      "What indexing strategies are used on the user table?",
    ],
  },
  rag: {
    content:
      "### Retrieval-Augmented Generation (RAG) Architecture\n\nRepoChat indexes codebases by:\n1. **Parsing & AST Chunking**: Breaking files into semantically meaningful blocks (functions, classes, exports).\n2. **Vector Embeddings**: Embedding each block using high-dimensional dense vectors.\n3. **Hybrid Search**: Combining BM25 keyword search with vector cosine similarity.\n4. **Context Synthesis**: Assembling top references into prompt context for citation-backed answers.",
    fileReferences: [
      {
        path: "packages/next/src/server/router.ts",
        language: "TypeScript",
        note: "Sample indexed AST target",
      },
    ],
    suggestedQuestions: [
      "How does AST chunking preserve import context?",
      "How are file dependencies factored into retrieval?",
    ],
  },
  dependencies: {
    content:
      "### Package Dependencies\n\nKey dependencies in `package.json` include:\n- `react` & `react-dom` (React 19 runtime)\n- `@tanstack/react-router` and `@tanstack/react-query`\n- `lucide-react` for typography-aligned iconography\n- `tailwindcss` for styling and CSS variable theming.",
    fileReferences: [{ path: "package.json", language: "JSON", note: "Project dependencies" }],
    suggestedQuestions: ["Are there any outdated peer dependencies?"],
  },
  testing: {
    content:
      "### Testing Suite Setup\n\nThe repository uses Vitest and React Testing Library for fast in-memory component and integration tests with jsdom.",
    fileReferences: [
      { path: "vitest.config.ts", language: "TypeScript", note: "Vitest runner config" },
    ],
    suggestedQuestions: ["How to run test watch mode?"],
  },
};

const FLASK_RESPONSES: RepoContextResponses = {
  structure: {
    content:
      "### Flask Codebase Structure\n\nPallets Flask (`pallets/flask`) is structured around clean WSGI primitives in Python:\n\n- **`src/flask/app.py`** — The central `Flask` application class orchestrating request contexts, config, and URL routing.\n- **`src/flask/blueprints.py`** — Modular application component definitions (`Blueprint`).\n- **`src/flask/wrappers.py`** — `Request` and `Response` objects wrapping Werkzeug primitives.\n- **`src/flask/ctx.py`** — Request and application context stack management (`_cv_app`, `_cv_request`).",
    fileReferences: [
      { path: "src/flask/app.py", language: "Python", note: "Main Flask class & WSGI handler" },
      { path: "src/flask/blueprints.py", language: "Python", note: "Modular Blueprint system" },
    ],
    codeBlocks: [
      {
        language: "python",
        filename: "src/flask/app.py",
        code: `class Flask(App):
    def __init__(self, import_name: str, **kwargs: t.Any) -> None:
        super().__init__(import_name, **kwargs)
        self.url_map = Map()
        self.blueprints: dict[str, Blueprint] = {}

    def route(self, rule: str, **options: t.Any) -> t.Callable:
        def decorator(f: t.Callable) -> t.Callable:
            self.add_url_rule(rule, f.__name__, f, **options)
            return f
        return decorator`,
      },
    ],
    suggestedQuestions: [
      "How does the application context stack work in Flask?",
      "How do Blueprints register routes?",
    ],
  },
  auth: {
    content:
      "### Authentication in Flask\n\nIn Flask, authentication is typically handled via `flask-login` or session decorators:\n\n- The client session is signed using the application's `SECRET_KEY`.\n- Decorators like `@login_required` verify `current_user.is_authenticated` before route invocation.",
    fileReferences: [
      {
        path: "src/flask/wrappers.py",
        language: "Python",
        note: "Request context & session handling",
      },
    ],
    suggestedQuestions: ["How are secure session cookies signed?"],
  },
  api: {
    content:
      "### Flask Routing & REST APIs\n\nFlask uses Werkzeug's `Map` and `Rule` routing system. Route endpoints return JSON dictionaries converted via `jsonify` or Python native types.",
    fileReferences: [
      { path: "src/flask/app.py", language: "Python", note: "URL map and rule dispatch" },
    ],
    suggestedQuestions: ["How are URL converters registered?"],
  },
  data: {
    content:
      "### Data Flow & Request Lifecycles in Flask\n\n1. The WSGI server invokes `Flask.__call__`.\n2. A `RequestContext` is pushed onto the thread-local/contextvars stack.\n3. URL matching resolves endpoint and arguments.\n4. Before-request hooks execute, view function runs, and response filters apply.",
    fileReferences: [
      { path: "src/flask/ctx.py", language: "Python", note: "Context pushing & teardown" },
    ],
    suggestedQuestions: ["What is the difference between g and session?"],
  },
  models: {
    content:
      "### Database Integration (Flask-SQLAlchemy)\n\nFlask integrates with SQLAlchemy models declarative base. Models define columns, relationships, and queries against the database engine.",
    fileReferences: [
      { path: "src/flask/app.py", language: "Python", note: "Extension registration" },
    ],
    suggestedQuestions: ["How do teardown hooks handle database session closure?"],
  },
  rag: {
    content:
      "### Code Analysis of Flask Architecture\n\nRepoChat analyzes Flask's Python AST tree to extract decorator definitions, blueprint boundaries, and context-dependent variables (`current_app`, `g`, `request`).",
    fileReferences: [
      { path: "src/flask/app.py", language: "Python", note: "Decorators and hooks" },
    ],
    suggestedQuestions: ["How does Flask handle thread-safe globals?"],
  },
  dependencies: {
    content:
      "### Flask Dependencies\n\nFlask relies on core Pallets libraries:\n- `Werkzeug` (WSGI web utility library)\n- `Jinja2` (Template engine)\n- `Click` (CLI framework)\n- `ItsDangerous` (Cryptographic signing)",
    fileReferences: [{ path: "pyproject.toml", language: "TOML", note: "Python package metadata" }],
    suggestedQuestions: ["How does Werkzeug handle WSGI request dispatching?"],
  },
  testing: {
    content:
      "### Flask Testing Harness\n\nFlask includes a built-in test client (`app.test_client()`) that wraps Werkzeug's test client, allowing request simulation without a running HTTP server.",
    fileReferences: [
      { path: "tests/test_basic.py", language: "Python", note: "Test client assertions" },
    ],
    suggestedQuestions: ["How to test authenticated requests with the test client?"],
  },
};

const REACT_RESPONSES: RepoContextResponses = {
  structure: {
    content:
      "### React Repository Architecture\n\nThe `facebook/react` repository is a monorepo containing:\n\n- **`packages/react/`** — Top-level isomorphic APIs (`useState`, `useEffect`, `createElement`).\n- **`packages/react-reconciler/`** — The core Fiber reconciliation engine.\n- **`packages/react-dom/`** — DOM renderer bindings and event system.\n- **`packages/scheduler/`** — Cooperative task prioritization and time-slicing scheduler.",
    fileReferences: [
      { path: "packages/react/src/React.js", language: "JavaScript", note: "Top-level exports" },
      {
        path: "packages/react-reconciler/src/ReactFiber.js",
        language: "JavaScript",
        note: "Fiber data structures",
      },
    ],
    codeBlocks: [
      {
        language: "javascript",
        filename: "packages/react-reconciler/src/ReactFiber.js",
        code: `function FiberNode(tag, pendingProps, key, mode) {
  this.tag = tag;
  this.key = key;
  this.elementType = null;
  this.type = null;
  this.stateNode = null;
  this.return = null;
  this.child = null;
  this.sibling = null;
  this.flags = NoFlags;
}`,
      },
    ],
    suggestedQuestions: [
      "How does React schedule high-priority vs low-priority work?",
      "How does the synthetic event system bubble events in React 19?",
    ],
  },
  auth: {
    content:
      "React is a client rendering library and is auth-agnostic. In application code, auth tokens are held in closures or secure cookies, with React Context supplying user state to component trees.",
    fileReferences: [
      { path: "packages/react/src/ReactContext.js", language: "JavaScript", note: "Context API" },
    ],
    suggestedQuestions: ["How does React Context propagate changes to subscribers?"],
  },
  api: {
    content:
      "React communicates with APIs via standard `fetch`, React Query, or React Server Components (`use` hook with Suspense).",
    fileReferences: [
      {
        path: "packages/react/src/ReactHooks.js",
        language: "JavaScript",
        note: "use hook definition",
      },
    ],
    suggestedQuestions: ["How does the use() hook suspend promises?"],
  },
  data: {
    content:
      "### React Fiber Reconciler & Data Updates\n\nWhen `setState` is called, a work update is scheduled on the fiber node. The reconciler performs a double-buffering pass (work-in-progress tree) before committing changes to the DOM.",
    fileReferences: [
      {
        path: "packages/react-reconciler/src/ReactFiberWorkLoop.js",
        language: "JavaScript",
        note: "Work loop engine",
      },
    ],
    suggestedQuestions: ["What is the difference between render phase and commit phase?"],
  },
  models: {
    content:
      "React manages internal state representations through Fiber linked lists (`memoizedState`). Each hook on a component forms a node in this list.",
    fileReferences: [
      {
        path: "packages/react-reconciler/src/ReactFiberHooks.js",
        language: "JavaScript",
        note: "Hook state linked list",
      },
    ],
    suggestedQuestions: ["How does React detect if the order of hooks changed?"],
  },
  rag: {
    content:
      "RepoChat parses React's reconciliation algorithms and provides direct code pointers into Fiber nodes, scheduler priority queues, and hook dispatchers.",
    fileReferences: [
      {
        path: "packages/react-reconciler/src/ReactFiber.js",
        language: "JavaScript",
        note: "Fiber AST nodes",
      },
    ],
    suggestedQuestions: ["How are Fiber tags assigned?"],
  },
  dependencies: {
    content:
      "React core has zero runtime dependencies, maintaining ultra-lean bundle size and strict cross-platform compatibility.",
    fileReferences: [
      { path: "packages/react/package.json", language: "JSON", note: "Dependencies manifest" },
    ],
    suggestedQuestions: ["How is the React bundle compiled with Rollup?"],
  },
  testing: {
    content:
      "React uses Jest with a custom internal test runner and fixtures to test concurrent rendering, hydration, and error boundaries.",
    fileReferences: [
      { path: "scripts/jest/config.base.js", language: "JavaScript", note: "Jest configuration" },
    ],
    suggestedQuestions: ["How are React act() warnings tested?"],
  },
};

function matchTopic(question: string): keyof RepoContextResponses {
  const q = question.toLowerCase();
  if (
    q.includes("struct") ||
    q.includes("architect") ||
    q.includes("organiz") ||
    q.includes("folder") ||
    q.includes("dir")
  ) {
    return "structure";
  }
  if (
    q.includes("auth") ||
    q.includes("login") ||
    q.includes("session") ||
    q.includes("jwt") ||
    q.includes("token") ||
    q.includes("security")
  ) {
    return "auth";
  }
  if (
    q.includes("api") ||
    q.includes("route") ||
    q.includes("endpoint") ||
    q.includes("rest") ||
    q.includes("handler")
  ) {
    return "api";
  }
  if (q.includes("data") || q.includes("flow") || q.includes("state") || q.includes("move")) {
    return "data";
  }
  if (q.includes("model") || q.includes("schema") || q.includes("db") || q.includes("database")) {
    return "models";
  }
  if (q.includes("rag") || q.includes("vector") || q.includes("embed") || q.includes("search")) {
    return "rag";
  }
  if (q.includes("depend") || q.includes("package") || q.includes("library")) {
    return "dependencies";
  }
  if (q.includes("test") || q.includes("spec") || q.includes("jest") || q.includes("vitest")) {
    return "testing";
  }
  return "structure";
}

/**
 * Deterministic mock assistant that returns context-aware explanations
 * with realistic typing delay and cancellation support.
 */
export async function generateResponse(
  question: string,
  repositoryId = "repo-nextjs",
  branch = "main",
  signal?: AbortSignal,
): Promise<AssistantResponse> {
  // Determine repo context
  const repoResponses = repositoryId.includes("flask")
    ? FLASK_RESPONSES
    : repositoryId.includes("react")
      ? REACT_RESPONSES
      : NEXTJS_RESPONSES;

  const topic = matchTopic(question);
  let response = repoResponses[topic];

  // If question is very specific or didn't match closely, provide custom synthesis
  const q = question.toLowerCase();
  if (
    q.includes("explain this file") ||
    q.includes("summarize repository") ||
    q.includes("find similar code") ||
    q.includes("show dependencies")
  ) {
    response = {
      content: `### Analysis for: "${question}"\n\nI examined the currently active repository (${repositoryId}, branch \`${branch}\`).\n\nThe codebase is organized cleanly according to contemporary architectural standards. Key entry points and critical modules are cited below. You can click on any file card to inspect its implementation and extracted details.`,
      fileReferences: response.fileReferences,
      codeBlocks: response.codeBlocks,
      suggestedQuestions: response.suggestedQuestions,
    };
  }

  // Realistic thinking delay between 700ms and 1300ms
  const delay = 750 + Math.floor(Math.random() * 450);

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delay);

    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      );
    }
  });

  return response;
}
