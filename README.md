# RepoChat

A light-themed UI for chatting with a codebase: a welcome page and a chat workspace
with answers, numbered explanations, syntax-highlighted code, clickable file
references with line numbers, source-confidence badges, chat history, repository
sync, a resizable panel, and keyboard / screen-reader support.

> **Note:** this is a UI-only build. Answers, repositories, files, chat history and
> figures are placeholder examples — no GitHub or AI service is connected yet.

## Built with

- TanStack Start v1 (React 19, Vite)
- TypeScript
- Tailwind CSS v4
- shadcn/ui + Radix primitives

## Run it locally

You need Node.js 20+ and either [bun](https://bun.sh) or npm.

```sh
cd repo-chat
bun install        # or: npm install
bun run dev        # or: npm run dev
```

Then open the printed URL (usually http://localhost:8080).

## Scripts

| Command             | What it does                    |
| ------------------- | ------------------------------- |
| `bun run dev`       | Start the dev server            |
| `bun run build`     | Production build                |
| `bun run preview`   | Serve the production build      |
| `bun run test`      | Run the test suite              |
| `bun run lint`      | ESLint                          |
| `bun run format`    | Prettier                        |

## Where things live

```text
src/routes/index.tsx          welcome page
src/routes/chat.tsx           chat workspace
src/routes/__root.tsx         shared layout, fonts, head metadata
src/components/repo/          answer, code block, repository panel
src/components/ui/            shadcn/ui primitives
src/lib/mock-data.ts          placeholder content (repos, chats, answers)
src/styles.css                theme tokens, spacing, focus styles
```

To swap in real data, replace the values in `src/lib/mock-data.ts` with fetches
from your own backend, then wire the actions in `src/routes/chat.tsx`.