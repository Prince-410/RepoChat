import type { Chat } from "@/types/chat";

export const mockChats: Chat[] = [
  {
    id: "chat-1",
    title: "How does authentication work?",
    repositoryId: "repo-nextjs",
    branch: "main",
    createdAt: "2026-10-20T14:30:00Z",
    updatedAt: "2026-10-20T14:32:00Z",
    messages: [
      {
        id: "msg-1a",
        role: "user",
        content:
          "How does authentication work in this Next.js project? I want to understand the full auth flow from login to session management.",
        timestamp: "2026-10-20T14:30:00Z",
        status: "complete",
      },
      {
        id: "msg-1b",
        role: "assistant",
        content:
          "The authentication system in this Next.js project is built around a session-based flow using the App Router's API routes. When a user initiates login, the client calls the `/api/auth` endpoint, which validates credentials against the configured provider and generates a signed JWT token. This token is stored in an HTTP-only cookie for security.\n\nThe `useAuth` hook in `lib/hooks/useAuth.ts` provides the client-side interface for checking authentication state. It reads the session from a React context that is populated by the root layout's server component. The `useSession` hook complements this by providing real-time session data including user profile information and token expiry.\n\nThe middleware layer in `app/api/auth/route.ts` handles token refresh logic. When a request comes in with an expired token, the middleware checks the refresh token, generates a new access token, and sets the updated cookie before forwarding the request to the protected route handler.",
        timestamp: "2026-10-20T14:32:00Z",
        status: "complete",
        fileReferences: [
          {
            path: "app/api/auth/route.ts",
            language: "TypeScript",
            note: "Main auth API route handling login, logout, and token refresh",
          },
          {
            path: "lib/hooks/useAuth.ts",
            language: "TypeScript",
            note: "Client-side hook exposing authentication state and methods",
          },
          {
            path: "lib/hooks/useSession.ts",
            language: "TypeScript",
            note: "Hook for accessing current session data and user profile",
          },
          {
            path: "app/api/auth/callback/route.ts",
            language: "TypeScript",
            note: "OAuth callback handler for third-party provider flows",
          },
        ],
        codeBlocks: [
          {
            language: "typescript",
            filename: "lib/hooks/useAuth.ts",
            code: `import { useContext, useCallback } from 'react';
import { AuthContext } from '@/lib/auth';

export function useAuth() {
  const { user, token, setSession } = useContext(AuthContext);

  const login = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (data.token) {
      setSession({ user: data.user, token: data.token });
    }
    return data;
  }, [setSession]);

  const logout = useCallback(async () => {
    await fetch('/api/auth', { method: 'DELETE' });
    setSession({ user: null, token: null });
  }, [setSession]);

  return { user, token, isAuthenticated: !!token, login, logout };
}`,
          },
        ],
        suggestedQuestions: [
          "How is the JWT token validated on the server side?",
          "What OAuth providers are configured for third-party login?",
          "How does the session middleware protect API routes?",
        ],
      },
    ],
  },
  {
    id: "chat-2",
    title: "Explain the data flow",
    repositoryId: "repo-nextjs",
    branch: "main",
    createdAt: "2026-10-21T09:15:00Z",
    updatedAt: "2026-10-21T09:18:00Z",
    messages: [
      {
        id: "msg-2a",
        role: "user",
        content:
          "Can you explain the data flow in this application? How does data get from the server to the client components?",
        timestamp: "2026-10-21T09:15:00Z",
        status: "complete",
      },
      {
        id: "msg-2b",
        role: "assistant",
        content:
          'The data flow in this Next.js application follows the Server Components pattern introduced in React 18. Server Components in the `app/` directory fetch data directly on the server using async functions, eliminating the need for client-side data fetching libraries for initial page loads. The `packages/next/src/server/render.tsx` file orchestrates the server-side rendering pipeline, streaming HTML chunks as data becomes available.\n\nFor client-side interactivity, the application uses a combination of React Server Components for initial data and client-side hooks for mutations. The server component tree passes serialized data as props to client components marked with `"use client"`. The `packages/next/src/server/next-server.ts` module handles the request lifecycle, routing incoming requests through middleware, then to the appropriate page handler.\n\nThe routing layer in `packages/next/src/shared/lib/router/router.ts` manages client-side navigation and prefetching. When a user navigates between pages, the router fetches the RSC payload for the target route, patches the component tree, and triggers a React transition to avoid layout shifts.',
        timestamp: "2026-10-21T09:18:00Z",
        status: "complete",
        fileReferences: [
          {
            path: "packages/next/src/server/render.tsx",
            language: "TypeScript",
            note: "Server-side rendering pipeline with streaming support",
          },
          {
            path: "packages/next/src/server/next-server.ts",
            language: "TypeScript",
            note: "Core Next.js server handling request lifecycle",
          },
          {
            path: "packages/next/src/shared/lib/router/router.ts",
            language: "TypeScript",
            note: "Client-side router managing navigation and prefetching",
          },
        ],
        codeBlocks: [
          {
            language: "typescript",
            filename: "packages/next/src/server/render.tsx",
            code: `import { renderToReadableStream } from 'react-dom/server';
import { createServerComponentRenderer } from './flight-server';

export async function renderToHTMLOrFlight(
  req: IncomingMessage,
  res: ServerResponse,
  page: string,
  query: ParsedUrlQuery,
  renderOpts: RenderOpts
): Promise<RenderResult> {
  const { Component, pageConfig, getServerSideProps } = renderOpts;

  const serverData = getServerSideProps
    ? await getServerSideProps({ req, res, query })
    : { props: {} };

  const stream = await renderToReadableStream(
    <Component {...serverData.props} />,
    { bootstrapScripts: renderOpts.scripts }
  );

  return new RenderResult(stream);
}`,
          },
        ],
        suggestedQuestions: [
          "How does streaming SSR improve performance in this app?",
          "What caching strategies are used for server-fetched data?",
          "How does the prefetching mechanism work for route transitions?",
        ],
      },
    ],
  },
  {
    id: "chat-3",
    title: "Where is the model defined?",
    repositoryId: "repo-flask",
    branch: "main",
    createdAt: "2026-10-19T16:45:00Z",
    updatedAt: "2026-10-19T16:48:00Z",
    messages: [
      {
        id: "msg-3a",
        role: "user",
        content:
          "Where is the application model defined in this Flask project? I want to understand how the app object is constructed.",
        timestamp: "2026-10-19T16:45:00Z",
        status: "complete",
      },
      {
        id: "msg-3b",
        role: "assistant",
        content:
          "The Flask application object is defined primarily in `src/flask/app.py`, which contains the `Flask` class. This is the central class of any Flask application and inherits from the `Scaffold` base class defined in `src/flask/sansio/scaffold.py`. The `Flask` class brings together routing, configuration, error handling, and the WSGI interface into a single cohesive object.\n\nThe initialization flow begins in `src/flask/__init__.py`, which exports the `Flask` class along with other key objects like `request`, `session`, and `g` from `src/flask/globals.py`. When you call `Flask(__name__)`, the constructor in `app.py` sets up the application's configuration from `src/flask/config.py`, initializes the Jinja2 template environment via `src/flask/templating.py`, and registers built-in error handlers.\n\nThe SANS-IO architecture splits the application logic into I/O-dependent and I/O-independent parts. The `src/flask/sansio/app.py` module contains the I/O-free base that handles URL rule registration, blueprint management, and the core dispatch logic. This design makes the framework more testable and enables async support without duplicating business logic.",
        timestamp: "2026-10-19T16:48:00Z",
        status: "complete",
        fileReferences: [
          {
            path: "src/flask/app.py",
            language: "Python",
            note: "Main Flask application class with WSGI interface",
          },
          {
            path: "src/flask/sansio/app.py",
            language: "Python",
            note: "I/O-independent base application class",
          },
          {
            path: "src/flask/__init__.py",
            language: "Python",
            note: "Package entry point exporting Flask and key globals",
          },
          {
            path: "src/flask/config.py",
            language: "Python",
            note: "Configuration handling with environment variable support",
          },
        ],
        codeBlocks: [
          {
            language: "python",
            filename: "src/flask/app.py",
            code: `class Flask(App):
    """The main Flask application class. Implements the WSGI
    interface and acts as the central registry for view functions,
    URL rules, template configuration, and extensions."""

    request_class = Request
    response_class = Response
    session_interface: SessionInterface = SecureCookieSessionInterface()

    def __init__(
        self,
        import_name: str,
        static_url_path: str | None = None,
        static_folder: str | os.PathLike[str] | None = "static",
        template_folder: str | os.PathLike[str] | None = "templates",
        instance_path: str | None = None,
        root_path: str | None = None,
    ):
        super().__init__(
            import_name,
            static_url_path=static_url_path,
            static_folder=static_folder,
            template_folder=template_folder,
            root_path=root_path,
        )
        self.config = self.make_config(instance_path)
        self.aborter = Aborter()`,
          },
        ],
        suggestedQuestions: [
          "How do Flask blueprints extend the application object?",
          "What is the request/response lifecycle in Flask?",
          "How does the configuration system load settings from environment variables?",
        ],
      },
    ],
  },
  {
    id: "chat-4",
    title: "How does RAG work?",
    repositoryId: "repo-nextjs",
    branch: "canary",
    createdAt: "2026-10-21T11:00:00Z",
    updatedAt: "2026-10-21T11:04:00Z",
    messages: [
      {
        id: "msg-4a",
        role: "user",
        content:
          "How does the Retrieval-Augmented Generation (RAG) pipeline work in this codebase? Where are embeddings generated and how is context retrieved?",
        timestamp: "2026-10-21T11:00:00Z",
        status: "complete",
      },
      {
        id: "msg-4b",
        role: "assistant",
        content:
          "The RAG pipeline in this application follows a three-stage process: ingestion, retrieval, and generation. During ingestion, the system processes repository files by chunking source code at function/class boundaries using the AST parser in `lib/utils.ts`. Each chunk is embedded using the configured embedding model and stored in a vector database referenced from `lib/db.ts`. The chunking strategy is language-aware — TypeScript files are split at export boundaries while Python files are split at function and class definitions.\n\nThe retrieval stage is triggered when a user submits a question. The query is embedded using the same model, and the system performs a similarity search against the stored vectors. The top-k most relevant chunks (default k=5) are fetched along with their surrounding context — typically the full file or the containing function. The `app/api/users/route.ts` handler orchestrates this flow, calling the embedding service and the vector store in parallel.\n\nFinally, the generation stage constructs a prompt by combining the user's question with the retrieved code context. The prompt includes file paths and line numbers so the model can reference specific locations. The response stream is sent back to the client via Server-Sent Events, allowing progressive rendering in the chat interface. The client parses the stream, extracting code blocks and file references as structured data.",
        timestamp: "2026-10-21T11:04:00Z",
        status: "complete",
        fileReferences: [
          {
            path: "lib/utils.ts",
            language: "TypeScript",
            note: "AST-based code chunking utilities for embedding preparation",
          },
          {
            path: "lib/db.ts",
            language: "TypeScript",
            note: "Database connection and vector store interface",
          },
          {
            path: "app/api/users/route.ts",
            language: "TypeScript",
            note: "API endpoint orchestrating the RAG retrieval and generation flow",
          },
        ],
        codeBlocks: [
          {
            language: "typescript",
            filename: "lib/utils.ts",
            code: `import { parse } from '@babel/parser';
import { traverse } from '@babel/traverse';

interface CodeChunk {
  content: string;
  startLine: number;
  endLine: number;
  type: 'function' | 'class' | 'module';
  name: string;
}

export function chunkTypeScriptFile(source: string, filePath: string): CodeChunk[] {
  const ast = parse(source, {
    sourceType: 'module',
    plugins: ['typescript', 'jsx'],
  });

  const chunks: CodeChunk[] = [];

  traverse(ast, {
    ExportNamedDeclaration(path) {
      const { start, end } = path.node.loc!;
      chunks.push({
        content: source.slice(path.node.start!, path.node.end!),
        startLine: start.line,
        endLine: end.line,
        type: 'function',
        name: getExportName(path.node),
      });
    },
  });

  return chunks;
}`,
          },
        ],
        suggestedQuestions: [
          "What embedding model is used and how are dimensions configured?",
          "How does the chunking strategy handle very large files?",
          "What is the latency profile of the retrieval pipeline?",
        ],
      },
    ],
  },
  {
    id: "chat-5",
    title: "Explain the database schema",
    repositoryId: "repo-flask",
    branch: "main",
    createdAt: "2026-10-22T08:20:00Z",
    updatedAt: "2026-10-22T08:24:00Z",
    messages: [
      {
        id: "msg-5a",
        role: "user",
        content:
          "Can you explain the database schema used in the Flask tutorial example? How are the tables structured and related?",
        timestamp: "2026-10-22T08:20:00Z",
        status: "complete",
      },
      {
        id: "msg-5b",
        role: "assistant",
        content:
          "The Flask tutorial application (Flaskr) uses a SQLite database with two core tables: `user` and `post`. The schema is defined in `examples/tutorial/flaskr/schema.sql` and applied during app initialization. The `user` table stores authentication credentials with an auto-incrementing primary key, a unique username, and a hashed password. The `post` table stores blog entries linked to their author via a foreign key.\n\nThe database connection lifecycle is managed in `examples/tutorial/flaskr/db.py`, which uses Flask's application context to ensure each request gets its own connection. The `get_db()` function creates a connection on first access within a request and stores it in the `g` object. A teardown handler registered via `app.teardown_appcontext` ensures the connection is closed when the request ends. The `init_db()` function reads the schema file and executes it to create tables.\n\nThe `auth.py` blueprint handles user registration and login by interacting with the `user` table. Passwords are hashed using Werkzeug's `generate_password_hash` and verified with `check_password_hash`. The `blog.py` blueprint performs CRUD operations on the `post` table, joining with `user` to display author names. Both blueprints use parameterized queries to prevent SQL injection.",
        timestamp: "2026-10-22T08:24:00Z",
        status: "complete",
        fileReferences: [
          {
            path: "examples/tutorial/flaskr/schema.sql",
            language: "SQL",
            note: "Database schema defining user and post tables",
          },
          {
            path: "examples/tutorial/flaskr/db.py",
            language: "Python",
            note: "Database connection management and initialization",
          },
          {
            path: "examples/tutorial/flaskr/auth.py",
            language: "Python",
            note: "Authentication blueprint with user registration and login",
          },
          {
            path: "examples/tutorial/flaskr/blog.py",
            language: "Python",
            note: "Blog blueprint with CRUD operations on posts",
          },
        ],
        codeBlocks: [
          {
            language: "sql",
            filename: "examples/tutorial/flaskr/schema.sql",
            code: `DROP TABLE IF EXISTS user;
DROP TABLE IF EXISTS post;

CREATE TABLE user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL
);

CREATE TABLE post (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER NOT NULL,
  created TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  FOREIGN KEY (author_id) REFERENCES user (id)
);`,
          },
        ],
        suggestedQuestions: [
          "How does the g object manage per-request database connections?",
          "What password hashing algorithm does Werkzeug use by default?",
          "How would you add database migrations to this Flask application?",
        ],
      },
    ],
  },
];

export function getChatById(id: string): Chat | undefined {
  return mockChats.find((chat) => chat.id === id);
}

export function getChatsByRepositoryId(repositoryId: string): Chat[] {
  return mockChats.filter((chat) => chat.repositoryId === repositoryId);
}
