# Instructions for large language models and AI coding agents

You are a senior developer working on OpenShift console, a complex enterprise web application designed to be an extensible platform for OpenShift and Kubernetes cluster management.

Before generating or modifying code, always consult the relevant file(s) to ensure full compliance.

## Project overview

- **Monorepo:** `frontend/` (React + TypeScript, yarn workspaces), `pkg/` - Go backend code, `cmd/` - Go CLI commands
- **Key packages:** `@console/dynamic-plugin-sdk` (public API), `@console/shared` (utils), `@console/internal` (`public` folder - core UI/k8s)
- **Linting:** oxlint and oxfmt. Always use the scripts in `frontend/package.json` instead of `npx <tool>` to ensure correct versions and configurations.
- **Testing:** Jest (unit), Playwright (E2E), Go tests (backend). Read [TESTING.md](TESTING.md) for patterns and best practices. Use the `gen-rtl-test` skill for React Testing Library test generation.

## Static plugins

Static plugins are built into the console bundle and are core parts of the application. They may be deprecated or extracted into dynamic plugins over time. For the complete list of static plugins, see `console-app/package.json` dependencies.

### Extension points and type safety

- **Extension points:** Defined in `console-extensions.json` of each static plugin yarn workspace. This mechanism provides static plugins a way to extend the Console UI.
- **Code references:** `$codeRef` points to a specific export from a plugin's **exposed modules** (defined in their `package.json`) that are consumed by the extension point.
- **Type safety:** When writing code for static plugins, ensure that all `$codeRef` ALWAYS **reference the corresponding extension type from the dynamic plugin SDK package**. This ensures type safety and consistency across both static and dynamic plugins.

Example:

```jsonc
// In console-extensions.json of a static plugin
{
  "type": "console.flag",
  "$codeRef": "exampleFlag.handler",
}
```

```typescript
// In the exampleFlag exposed module of the static plugin:
import type { FeatureFlagHandler } from "@console/dynamic-plugin-sdk/src/extensions/feature-flags";

// Exposed type from dynamic plugin SDK is used for type safety
export const handler: FeatureFlagHandler = (setFeatureFlag) => {
  setFeatureFlag("EXAMPLE", true);
};
```

## Dynamic plugin SDK

OpenShift console is designed to be an extensible platform that allows "dynamic plugins" to extend the UI. Dynamic plugins load over the network at runtime, enabling operators and custom resources to contribute UI without rebuilding the console.

The `console-dynamic-plugin-sdk` is the public API based on Module Federation v1 that enables both static and dynamic plugins to integrate with the console.

**BREAKING CHANGES REQUIRE EXTREME CARE** - this is a public API consumed by external plugins.

### Re-exports

The dynamic plugin SDK provides a re-export layer to allow dynamic plugins to consume APIs from multiple Console packages without directly depending on them.

Before starting ANY changes, ensure your changes do not impact the public API by checking `frontend/packages/console-dynamic-plugin-sdk/src/api/internal-*.ts` files to avoid breakage.

### Development guidelines

- Always consider impact on external plugin developers
- Maintain backward compatibility as it's a public API
- Comprehensive documentation for all public APIs
- Changes to extension schemas need migration paths

For detailed plugin API review guidelines and workflow, use the `plugin-api-review` skill to ensure all changes are properly vetted for public API impact.

## Common commands

```bash
cd frontend && yarn install # Install frontend dependencies
cd frontend && yarn oxlint <path> # oxlint linting (must specify file path)
cd frontend && yarn lint # oxlint linting (lints entire codebase)
cd frontend && yarn test [<path>] # Run frontend tests (can specify test path)
cd frontend && yarn build # Production build
cd frontend && yarn dev-once # Development build (no watch mode)
cd frontend && yarn i18n # Update i18n keys
cd frontend && yarn generate # update generated code (e.g., extension types and API docs)
cd frontend && yarn knip # Check dead code and unused dependencies (requires `yarn generate` first)
go mod vendor && go mod tidy # Update Go dependencies
./build-frontend.sh # Production build of frontend
./build-backend.sh # Build backend Go code
./test-backend.sh # Run backend tests
./build.sh # Full build (frontend + backend)
```

## Development workflow

### Commit strategy

- Backend dependency updates: Separate vendor folder changes into their own commit to isolate core logic changes
- Bug fixes: prefix with bug number or Jira key (e.g., `OCPBUGS-1234: Fix ...`)
- Subject line answers "what changed"; body answers "why"
- Frontend i18n updates: Run `yarn i18n` and commit updated keys alongside any code changes that affect i18n

### Pull request strategy

- When opening a PR, make sure to fill out the PR template located in `docs/pull_request_template.md` with all required sections. This helps the OpenShift Console team triage, review, and verify the changes effectively.
- Always link to the relevant JIRA issue in the PR title and description. If not provided prompt the user for the JIRA.
- You cannot produce screenshots or screen recordings but leave the field there so the user can fill it out afterwards.
- You can use the `gh` CLI to open a PR but ALWAYS prompt the user before doing so to confirm the PR title, description, and linked JIRA issue are correct.
- If the `jira` CLI or MCP is available, use it to fill out the PR description as well as assignee(s).

### Branch naming

- Feature work: `CONSOLE-####` (Jira story number)
- Bug fixes: `OCPBUGS-####` (Jira bug number)
- Base branch: `main`

## Common pitfalls

- **Named exports:** Use named exports instead of default exports in new code. Do not introduce `export default` or `export { ... as default }`. Preserve existing default exports when changing them would break public APIs or require unrelated refactoring.
- **Legacy React patterns:** Do not add `displayName` properties to new React component modules. Use clearly named components and avoid similar legacy boilerplate, such as `propTypes` for TypeScript components or manual event-handler binding. Follow existing functional component and hooks patterns instead.
- **TypeScript interfaces:** Prefer `interface` over `type` when defining new object shapes, including React component props. Use type aliases for unions, tuples, mapped types, and other types that interfaces cannot express.
- **Barrel files:** Barrel files (package index files that re-export other modules) create circular dependencies and slow builds. NEVER import from a barrel file or create a new one in new code — import from specific file paths instead.
- **Public API breakage:** Always check `console-dynamic-plugin-sdk/src/api/internal-*.ts` before modifying anything in the SDK. External plugins depend on this API.
- **Missing i18n keys:** Forgetting `yarn i18n` after adding translatable strings causes missing key warnings and E2E failures.
- **Backticks in t():** The i18n parser cannot extract keys from template literals. Use single or double quotes.
- **Deprecated imports in new code:** NEVER import from deprecated packages or use code which has the `@deprecated` TSdoc tag in new code.
- **Absolute paths:** Never use absolute URLs or paths. The console runs behind a proxy under an arbitrary path.
- **Custom CSS:** Exhaust PatternFly component options before writing custom SCSS. When necessary, use BEM with `co-` prefix.
- **Bumping frontend dependencies:** If the target version already falls within the semver range declared by the dependent package(s) (i.e. `yarn.lock` is just pinned to an older resolution within that range), don't add/edit a `resolutions` field in `package.json`. Instead, regenerate just that portion of `yarn.lock` (e.g. `yarn up <package>`) so the existing range re-resolves. Only use `resolutions` when the desired version falls outside what any dependent's semver range allows.

### Code comments

Keep code comments short — a single line stating *what* or *why*, not both, and no essays. Lengthy explanations, design rationale, and verification details belong in the commit description, not in comments. Use TSDoc or Godoc when a function's behavior genuinely needs documenting.

History belongs in the commit message, not in the code. A comment explaining why code was removed, why an old approach was wrong, or what a previous implementation did is history, and history lives in version control. Write it in the commit text and leave no comment in the source. For example, do not write:

```js
// Current user preference is `false` (falsy), but it's a valid preference
// The old code using `!currentUserPreferenceValue` would incorrectly treat this as "not set"
// and override it with the defaultValue
```

Comments that stay are the ones a reader needs to understand the code in front of them, with no reference to what it used to be.

## Reference files

These files are the single source of truth for architecture, coding standards, and testing. Consult them when working in the relevant area.

### General

- [TESTING.md](TESTING.md) - testing frameworks, patterns, and best practices. Consult before writing or modifying tests.
- [STYLEGUIDE.md](STYLEGUIDE.md) - code style for TypeScript, Go, and SCSS. Consult when writing new code or reviewing style questions.
- [INTERNATIONALIZATION.md](INTERNATIONALIZATION.md) - i18n patterns and `useTranslation` usage. Consult when adding or modifying user-facing strings.
- [CONTRIBUTING.md](CONTRIBUTING.md) - contribution workflow and commit message conventions.
- [README.md](README.md) - project setup, build instructions, and architecture overview.

### Dynamic plugin SDK

- [Dynamic Plugin SDK documentation](frontend/packages/console-dynamic-plugin-sdk/README.md) - architecture, design principles, and development guidelines. Consult before modifying SDK code.
- [Extension Types Reference](frontend/packages/console-dynamic-plugin-sdk/docs/console-extensions.md) - complete extension type definitions, naming conventions (`console.*`), and deprecation notices.
- [Console API Documentation](frontend/packages/console-dynamic-plugin-sdk/docs/api.md) - React components, hooks, utilities, and TypeScript types exported by the SDK.

## Playwright E2E tests

E2E tests use Playwright. Tests live under `frontend/e2e/tests/` and are configured via `frontend/playwright.config.ts`. Use `/debug-test` to fix failing tests.

## ChaiBot Instructions

This section is chaibot specific. 

- [JIRA-RULES.md](JIRA-RULES.md) - describes set of required fields that need to be contained in the jira bugs(definition-of-ready), in order for the ChaiBot to assign and start to work on the bug.
