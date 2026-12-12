// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference types="@rspack/core/module" />

const SHARED_SCOPE_NAME = 'default';

/**
 * Initialize the webpack share scope object.
 *
 * Console application uses webpack `ModuleFederationPlugin` to declare shared modules
 * provided by Console to its plugins. Plugins may also add new modules to this share
 * scope object as part of their loading process.
 */
export const initSharedScope = async () => __webpack_init_sharing__(SHARED_SCOPE_NAME);

/**
 * webpack provided type of `__webpack_share_scopes__` object is incorrect; at runtime,
 * each shared module comes with one or more version(s) with each version scoped to its
 * own object, for example:
 *
 * ```js
 * {
 *   [SCOPE_NAME]: {
 *     'react': {
 *       '18.3.1': {
 *         from: 'openshift-console',
 *         eager: true,
 *         loaded: 1,
 *         get: moduleFactoryFunction,
 *       }
 *     }
 *   }
 * }
 * ```
 */
type WebpackShareScopes = {
  [scopeName: string]: {
    [moduleName: string]: {
      [moduleVersion: string]: (typeof __webpack_share_scopes__)[string][string];
    };
  };
};

/**
 * Get the webpack share scope object.
 */
export const getSharedScope = () => {
  if (!Object.keys(__webpack_share_scopes__).includes(SHARED_SCOPE_NAME)) {
    throw new Error('Attempt to access share scope object before its initialization');
  }

  // TODO: Remove this type cast once __webpack_share_scopes__ object type is fixed
  return __webpack_share_scopes__[SHARED_SCOPE_NAME] as unknown as WebpackShareScopes[string];
};

/**
 * Build a `react/jsx-dev-runtime` module from the given `react/jsx-runtime` module.
 *
 * The `jsxDEV` signature is positionally compatible with `jsx`, so plugins built in
 * development mode can be served from the production JSX runtime.
 */
export const makeJsxDevRuntime = (jsxRuntime: {
  Fragment?: unknown;
  jsx?: (...args: unknown[]) => unknown;
  jsxs?: (...args: unknown[]) => unknown;
}): { Fragment: unknown; jsxDEV: (...args: unknown[]) => unknown } => ({
  Fragment: jsxRuntime.Fragment,
  // source/self are intentionally dropped: they only carry dev-mode debug info
  jsxDEV: (type, config, maybeKey, isStaticChildren) =>
    (isStaticChildren ? (jsxRuntime.jsxs ?? jsxRuntime.jsx) : (jsxRuntime.jsx ?? jsxRuntime.jsxs))(
      type,
      config,
      maybeKey,
    ),
});

/**
 * Add `react/jsx-dev-runtime` to the share scope, aliased to `react/jsx-runtime`.
 *
 * Console builds that don't use React refresh have no consumer for
 * `react/jsx-dev-runtime`, which prevents its share from being registered by the
 * bundler. Plugins built in development mode expect the module in the share scope,
 * so it is provided as a version-matched alias of the shared `react/jsx-runtime`.
 */
const addJsxDevRuntimeSharedModule = (scope: ReturnType<typeof getSharedScope>) => {
  if (Object.keys(scope).includes('react/jsx-dev-runtime')) {
    // Genuinely shared, e.g. Console builds using React refresh
    return;
  }

  const jsxRuntimeVersions = scope['react/jsx-runtime'];

  if (!jsxRuntimeVersions) {
    // Warn instead of throwing: the alias is a compat enhancement, and failing
    // here must not abort the plugin loading chain that depends on this function
    console.warn('Cannot alias react/jsx-dev-runtime: react/jsx-runtime is not shared');
    return;
  }

  const [version, entry] = (Object.entries(jsxRuntimeVersions)[0] ?? []) as [
    string,
    { from?: string; eager?: boolean; get?: () => unknown },
  ];

  if (!entry) {
    console.warn('Cannot alias react/jsx-dev-runtime: react/jsx-runtime has no versions');
    return;
  }

  scope['react/jsx-dev-runtime'] = {
    [version]: {
      from: entry.from,
      eager: entry.eager,
      loaded: 1,
      get: () => {
        const factory = entry.get?.();
        const raw = typeof factory === 'function' ? (factory as () => unknown)() : factory;
        // Unwrap ESM interop the same way resolveSharedModule does; a thenable
        // (lazy share) cannot be used to build the dev runtime
        const isThenable = !!raw && typeof (raw as { then?: unknown }).then === 'function';
        if (isThenable) {
          console.warn(
            'Cannot alias react/jsx-dev-runtime: react/jsx-runtime is not eagerly shared',
          );
          return () => ({}) as ReturnType<typeof makeJsxDevRuntime>;
        }
        const jsxRuntime = (raw as { default?: unknown })?.default ?? raw;
        return () => makeJsxDevRuntime(jsxRuntime as Parameters<typeof makeJsxDevRuntime>[0]);
      },
    },
  } as unknown as typeof jsxRuntimeVersions;
};

/**
 * Patch the webpack share scope object for backwards compatibility with existing plugins.
 *
 * - add `react-router-dom-v5-compat` module aliased to `react-router`
 * - add `react-router-dom` module aliased to `react-router`
 * - add `react/jsx-dev-runtime` module aliased to `react/jsx-runtime`
 *
 * TODO cleanup: remove the react-router aliases when doing Console plugin runtime
 * breaking changes along with removing corresponding shared module configs in
 * console-shared-modules.ts. The `react/jsx-dev-runtime` alias is permanent, see
 * {@link addJsxDevRuntimeSharedModule}.
 */
export const monkeyPatchSharedScope = (scope: ReturnType<typeof getSharedScope>) => {
  if (!Object.keys(scope).includes('react-router')) {
    throw new Error('Share scope object is not initialized');
  }

  scope['react-router-dom'] = scope['react-router'];
  scope['react-router-dom-v5-compat'] = scope['react-router'];
  addJsxDevRuntimeSharedModule(scope);
};
