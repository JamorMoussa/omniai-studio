# Omniai Studio

A modern React application built with Vite, Tailwind CSS, and shadcn UI.

## Requirements

- Node.js 20.19+ or 22.12+
- npm 10+

## Getting started

```bash
npm install
cp .env.example .env.local
npm run dev
```

Vite prints the local development URL, normally `http://localhost:5173`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run preview` | Preview the production build locally |
| `npm run lint` | Run ESLint |
| `npm run check` | Run all CI-ready validation checks |

## Project structure

```text
src/
├── components/ui/   Reusable shadcn UI primitives
├── lib/             Shared utilities
├── App.jsx          Application root
├── index.css        Tailwind theme and global styles
└── main.jsx         Browser entry point
```

Use the `@/` alias for imports rooted at `src/`. Add shadcn components with
`npx shadcn@latest add <component>`.

Client-side environment variables must start with `VITE_`. Never put secrets in
these variables because they are bundled into browser code.
