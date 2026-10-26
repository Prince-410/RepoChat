import type { Chat, ChatMessage } from "@/types/chat";

/**
 * Deterministic seed chats for the mock data layer.
 */
const seedChats: Chat[] = [
  {
    id: "chat-1",
    title: "How does the Next.js router work?",
    repositoryId: "repo-nextjs",
    branch: "main",
    createdAt: "2026-10-21T14:00:00Z",
    updatedAt: "2026-10-21T14:05:00Z",
    messages: [
      {
        id: "msg-1a",
        role: "user",
        content: "How does the Next.js router work?",
        timestamp: "2026-10-21T14:00:00Z",
        status: "complete",
      },
      {
        id: "msg-1b",
        role: "assistant",
        content:
          "The Next.js router is built on top of the file-system based routing paradigm. Each file inside the `app/` directory automatically becomes a route.\n\nHere's how it works at a high level:\n\n1. **File-based routing** — Files in `app/` map to URL segments.\n2. **Layouts** — `layout.tsx` files provide shared UI that wraps child routes.\n3. **Server Components** — By default, all components in the `app/` directory are React Server Components.\n4. **Client Navigation** — The `<Link>` component in `packages/next/src/client/link.tsx` provides client-side navigation with prefetching.",
        timestamp: "2026-10-21T14:00:05Z",
        status: "complete",
        fileReferences: [
          {
            path: "packages/next/src/server/router.ts",
            language: "TypeScript",
            note: "Core server-side router implementation",
          },
          {
            path: "packages/next/src/client/link.tsx",
            language: "TypeScript",
            note: "Client-side Link component for navigation",
          },
        ],
        codeBlocks: [
          {
            language: "typescript",
            filename: "app/page.tsx",
            code: "export default function Home() {\n  return <h1>Hello, Next.js!</h1>;\n}",
          },
        ],
        suggestedQuestions: [
          "How does prefetching work in Next.js?",
          "What is the difference between app/ and pages/ routing?",
          "How are layouts nested in the app directory?",
        ],
      },
    ],
  },
  {
    id: "chat-2",
    title: "Explain React Fiber reconciler",
    repositoryId: "repo-react",
    branch: "main",
    createdAt: "2026-10-22T09:30:00Z",
    updatedAt: "2026-10-22T09:35:00Z",
    messages: [
      {
        id: "msg-2a",
        role: "user",
        content: "Can you explain how React Fiber works?",
        timestamp: "2026-10-22T09:30:00Z",
        status: "complete",
      },
      {
        id: "msg-2b",
        role: "assistant",
        content:
          "React Fiber is the reconciliation engine introduced in React 16. It reimplements the core algorithm for rendering in React.\n\n**Key concepts:**\n\n- **Fiber nodes** — Each React element gets a corresponding fiber node that tracks the component's state, props, and position in the tree.\n- **Work loop** — The `ReactFiberWorkLoop.js` implements a cooperative scheduling loop that can pause and resume work.\n- **Reconciliation** — `ReactFiberReconciler.js` determines the minimal set of changes needed to update the DOM.\n- **Hooks** — `ReactFiberHooks.js` implements useState, useEffect, and other hooks as linked lists attached to fiber nodes.",
        timestamp: "2026-10-22T09:30:08Z",
        status: "complete",
        fileReferences: [
          {
            path: "packages/react-reconciler/src/ReactFiber.js",
            language: "JavaScript",
            note: "Fiber node data structure",
          },
          {
            path: "packages/react-reconciler/src/ReactFiberWorkLoop.js",
            language: "JavaScript",
            note: "Cooperative scheduling work loop",
          },
          {
            path: "packages/react-reconciler/src/ReactFiberHooks.js",
            language: "JavaScript",
            note: "Hooks implementation on fibers",
          },
        ],
        suggestedQuestions: [
          "How does React prioritize updates?",
          "What is the difference between Fiber and the old stack reconciler?",
          "How does useEffect attach to a fiber node?",
        ],
      },
    ],
  },
  {
    id: "chat-3",
    title: "Flask blueprints overview",
    repositoryId: "repo-flask",
    branch: "main",
    createdAt: "2026-10-20T16:00:00Z",
    updatedAt: "2026-10-20T16:03:00Z",
    messages: [
      {
        id: "msg-3a",
        role: "user",
        content: "What are Flask blueprints and how are they used?",
        timestamp: "2026-10-20T16:00:00Z",
        status: "complete",
      },
      {
        id: "msg-3b",
        role: "assistant",
        content:
          "Flask Blueprints allow you to organize your application into modular, reusable components.\n\n**How they work:**\n\n1. A `Blueprint` object is created, similar to a Flask application, but it doesn't represent the full application.\n2. Routes, error handlers, and other request callbacks are registered on the blueprint.\n3. The blueprint is then registered on the main application with `app.register_blueprint()`.\n\nThis pattern is defined in `src/flask/blueprints.py` and used extensively in larger Flask projects to keep code maintainable.",
        timestamp: "2026-10-20T16:00:06Z",
        status: "complete",
        fileReferences: [
          {
            path: "src/flask/blueprints.py",
            language: "Python",
            note: "Blueprint class implementation",
          },
          {
            path: "src/flask/app.py",
            language: "Python",
            note: "Flask application with blueprint registration",
          },
        ],
        codeBlocks: [
          {
            language: "python",
            filename: "example_blueprint.py",
            code: "from flask import Blueprint\n\nbp = Blueprint('auth', __name__, url_prefix='/auth')\n\n@bp.route('/login')\ndef login():\n    return 'Login page'",
          },
        ],
        suggestedQuestions: [
          "How do blueprint error handlers work?",
          "Can blueprints have their own templates?",
          "What is the difference between a blueprint and a Flask app?",
        ],
      },
    ],
  },
];

/**
 * Returns the initial set of chats.
 */
export function getChats(): Chat[] {
  return seedChats.map((chat) => ({ ...chat, messages: [...chat.messages] }));
}

/**
 * Returns a single chat by ID from the provided chat list.
 */
export function getChatById(chats: Chat[], id: string): Chat | undefined {
  return chats.find((chat) => chat.id === id);
}

let nextChatNumber = 4;

/**
 * Creates a new empty chat for the given repository and branch.
 */
export function createChat(repositoryId: string, branch: string): Chat {
  const id = `chat-${nextChatNumber++}`;
  const now = new Date().toISOString();
  return {
    id,
    title: "New Chat",
    repositoryId,
    branch,
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

/**
 * Creates a ChatMessage object.
 */
export function createMessage(
  role: "user" | "assistant",
  content: string,
  extras?: {
    fileReferences?: ChatMessage["fileReferences"];
    codeBlocks?: ChatMessage["codeBlocks"];
    suggestedQuestions?: ChatMessage["suggestedQuestions"];
    status?: ChatMessage["status"];
  },
): ChatMessage {
  const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    role,
    content,
    timestamp: new Date().toISOString(),
    status: extras?.status ?? "complete",
    ...(extras?.fileReferences && { fileReferences: extras.fileReferences }),
    ...(extras?.codeBlocks && { codeBlocks: extras.codeBlocks }),
    ...(extras?.suggestedQuestions && { suggestedQuestions: extras.suggestedQuestions }),
  };
}
