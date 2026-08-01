# Contributing to langgraph-zod

Thank you for your interest in contributing to **`langgraph-zod`**! We welcome bug reports, feature proposals, documentation improvements, and pull requests.

---

## 🛠️ Local Development Setup

### Prerequisites

- [Node.js](https://nodejs.org/) v18.0.0 or higher
- [pnpm](https://pnpm.io/) v10.0.0 or higher

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/your-username/langgraph-zod.git
cd langgraph-zod
pnpm install
```

### 2. Available Scripts

* **`pnpm test`** — Run full Vitest test suite.
* **`pnpm test:watch`** — Run Vitest in interactive watch mode during development.
* **`pnpm typecheck`** — Run strict TypeScript typechecking (`tsc --noEmit`).
* **`pnpm build`** — Build dual CJS/ESM distribution bundles and declaration files via `tsup`.

---

## 🧪 Testing Guidelines

* All new features or bug fixes **must include tests** under `src/__tests__/`.
* Ensure 100% of existing tests pass before opening a Pull Request.

```bash
pnpm typecheck && pnpm test && pnpm build
```

---

## 📐 Coding Conventions

* **Strict TypeScript**: Avoid `any` where possible. Use `z.ZodTypeAny` or generics.
* **Functional & Modular**: Keep files focused in single-responsibility modules under `src/`.
* **Zero Bloat**: Peer depend on `@langchain/langgraph` and `zod`. Keep core runtime footprint minimal.

---

## 🔀 Pull Request Process

1. Fork the repository and create your feature branch (`git checkout -b feature/my-cool-feature`).
2. Make your changes and add corresponding unit tests under `src/__tests__/`.
3. Verify typecheck and tests pass cleanly (`pnpm typecheck && pnpm test`).
4. Commit your changes following clear message conventions (`feat: ...`, `fix: ...`, `docs: ...`).
5. Push to your branch and open a Pull Request!

---

## 📜 Code of Conduct

Please note that this project adheres to our [Code of Conduct](.github/CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code.
