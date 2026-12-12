import { consoleLogger } from '@openshift/dynamic-plugin-sdk';
import { REMOTE_ENTRY_CALLBACK } from '../constants';
import { getSharedScope } from './plugin-shared-modules';

/**
 * Console provided shared modules that plugin-bundled React modules are replaced with.
 */
type ReactSharedModuleName = 'react' | 'react-dom' | 'react/jsx-runtime' | 'react/jsx-dev-runtime';

/** Webpack module factory function as found in plugin chunk data. */
type ModuleFactory = (module: { exports: unknown }) => unknown;

/** Data pushed to a `webpackChunk*` global array when a plugin chunk script is loaded. */
type ChunkData = [chunkIds: unknown[], modules: Record<string, ModuleFactory>];

/**
 * React 19 modules are natively compatible with the shared singleton modules and
 * must never be rewritten.
 */
const REACT_19_SOURCE =
  /react\.transitional\.element|__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE/;

// React 17/18 modules are classified by their export assignments, which are
// stable across development, production and minified builds.
const SECRET_INTERNALS = /__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED/;
const JSX_DEV_RUNTIME_EXPORT = /\.jsxDEV\s*=/;
const REACT_DOM_EXPORT = /\.createPortal\s*=/;
const JSX_RUNTIME_EXPORTS = /\.jsx\s*=|\.jsxs\s*=/;
const FRAGMENT_EXPORT = /\.Fragment\s*=/;
const REACT_EXPORT = /\.createElement\s*=/;

const sharedModules = new Map<ReactSharedModuleName, object>();

/**
 * Resolve a Console provided shared module by name from the webpack share scope.
 *
 * Successfully resolved modules are cached. Returns `null` when the module is not
 * available, in which case the plugin's original module code is kept. Note that
 * `react/jsx-dev-runtime` may come from the share scope directly (React refresh
 * builds) or from the alias of `react/jsx-runtime` installed by
 * {@link monkeyPatchSharedScope}.
 */
const resolveSharedModule = (name: ReactSharedModuleName): object | null => {
  if (!sharedModules.has(name)) {
    try {
      const versions = getSharedScope()[name];
      const entry = versions && (Object.values(versions)[0] as { get?: () => unknown } | undefined);

      if (entry && typeof entry.get === 'function') {
        const factory = entry.get();
        const resolved = typeof factory === 'function' ? (factory as () => unknown)() : factory;

        // Console registers its shared modules eagerly, so `get` resolves
        // synchronously; a thenable (lazy share) cannot be used as a module
        const isThenable =
          !!resolved && typeof (resolved as { then?: unknown }).then === 'function';

        if (resolved && typeof resolved === 'object' && !isThenable) {
          sharedModules.set(
            name,
            ((resolved as { default?: object }).default ?? resolved) as object,
          );
        }
      }
    } catch {
      // Shared module is not available, fall back to the plugin's original module code
    }
  }

  return sharedModules.get(name) ?? null;
};

/**
 * Classify a plugin-bundled module as an incompatible React module based on its source code.
 *
 * Returns the name of the Console provided shared module that should replace it, or `null`
 * if the module does not need to be replaced.
 */
export const classifyReactModule = (source: string): ReactSharedModuleName | null => {
  if (REACT_19_SOURCE.test(source) || !SECRET_INTERNALS.test(source)) {
    return null;
  }

  if (JSX_DEV_RUNTIME_EXPORT.test(source)) {
    return 'react/jsx-dev-runtime';
  }

  if (REACT_DOM_EXPORT.test(source)) {
    // react-dom client builds; react-dom/server does not export createPortal and
    // cannot be replaced with the shared client module
    return 'react-dom';
  }

  if (JSX_RUNTIME_EXPORTS.test(source) && FRAGMENT_EXPORT.test(source)) {
    return 'react/jsx-runtime';
  }

  if (REACT_EXPORT.test(source)) {
    return 'react';
  }

  return null;
};

/**
 * Replace plugin-bundled React 17/18 modules in the given chunk data with Console provided
 * shared modules. Returns the number of replaced module factories.
 */
export const rewriteReactModules = (
  chunkData: ChunkData,
  resolveModule: (name: ReactSharedModuleName) => object | null = resolveSharedModule,
): number => {
  const modules = chunkData?.[1];

  if (!modules) {
    return 0;
  }

  let replacedCount = 0;

  Object.keys(modules).forEach((id) => {
    const factory = modules[id];

    if (typeof factory !== 'function') {
      return;
    }

    let source: string;
    try {
      source = Function.prototype.toString.call(factory);
    } catch (e) {
      return;
    }

    const sharedName = classifyReactModule(source);

    if (!sharedName) {
      return;
    }

    const sharedModule = resolveModule(sharedName);

    if (!sharedModule) {
      // Keep the plugin's original module code when no shared module is available
      return;
    }

    modules[id] = (module: { exports: unknown }) => {
      module.exports = sharedModule;
    };
    replacedCount += 1;
  });

  return replacedCount;
};

/** Chunk arrays whose `push` function is currently wrapped by this module. */
const wrappedPushFunctions = new WeakMap<object[], (...args: unknown[]) => unknown>();

/**
 * Wrap the `push` function of a plugin chunk array so that React modules in pushed
 * chunk data are rewritten before the plugin's webpack runtime registers them.
 *
 * The wrapper delegates to the push function that is installed at wrap time. The
 * plugin's runtime re-assigns `push` when its entry script is (re)evaluated, so the
 * array is re-wrapped whenever our wrapper is no longer installed.
 */
const wrapChunkArray = (array: object[]) => {
  if (wrappedPushFunctions.get(array) === array.push) {
    return;
  }

  const originalPush = array.push.bind(array);

  const wrappedPush = (...args: unknown[]) => {
    try {
      rewriteReactModules(args[0] as ChunkData);
    } catch {
      // Never interfere with plugin chunk loading
    }

    return originalPush(...args);
  };

  wrappedPushFunctions.set(array, wrappedPush);
  array.push = wrappedPush as typeof array.push;
};

/** Global array prefixes used by webpack, rspack and webpack 4 (beta 5) built plugin chunks. */
const CHUNK_ARRAY_PREFIXES = ['webpackChunk', 'rspackChunk', 'webpackJsonp'];

/**
 * Get the possible global chunk array names of the given plugin, one for each
 * supported bundler. Non-alphanumeric characters of the plugin name are replaced
 * with underscores, matching how the bundlers derive the array name.
 */
const getChunkArrayNames = (pluginName: string) =>
  CHUNK_ARRAY_PREFIXES.map((prefix) => `${prefix}${pluginName.replace(/[^A-Za-z0-9]/g, '_')}`);

/** Chunk arrays that existed when the shim was installed and must never be wrapped. */
const hostChunkArrays = new WeakSet<object[]>();

/**
 * Wraps the chunk array of the given plugin, plus the chunk arrays of any other
 * plugin whose entry script has already run. Arrays that existed at install
 * time belong to the Console application itself and are excluded.
 *
 * Returns the chunk arrays that were newly wrapped.
 */
const wrapPluginChunkArrays = (pluginName: string): object[][] => {
  const windowRecord = window as unknown as Record<string, unknown>;
  const newlyWrapped: object[][] = [];

  const wrapArray = (name: string) => {
    const array = windowRecord[name];

    if (Array.isArray(array) && !hostChunkArrays.has(array)) {
      if (wrappedPushFunctions.get(array) !== array.push) {
        wrapChunkArray(array);
        newlyWrapped.push(array);
      }
    }
  };

  getChunkArrayNames(pluginName).forEach(wrapArray);

  Object.keys(window)
    .filter((key) => CHUNK_ARRAY_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .forEach(wrapArray);

  return newlyWrapped;
};

/**
 * Warns about React modules in chunks that were pushed before the entry
 * callback fired: the plugin runtime already registered them, so they cannot
 * be rewritten to the shared React modules.
 */
const warnUnrewritableReactModules = (pluginName: string, chunkArrays: object[][]) => {
  chunkArrays.forEach((array) => {
    array.forEach((entry) => {
      const modules = (entry as ChunkData)?.[1];
      if (!modules) {
        return;
      }
      Object.keys(modules).forEach((id) => {
        const factory = modules[id];
        if (typeof factory !== 'function') {
          return;
        }
        let source: string;
        try {
          source = Function.prototype.toString.call(factory);
        } catch {
          return;
        }
        if (classifyReactModule(source)) {
          consoleLogger.warn(
            `Plugin ${pluginName} bundles React in chunks loaded before its entry callback; these cannot be rewritten to the shared React modules`,
          );
        }
      });
    });
  });
};

/**
 * Keeps dynamic plugins that bundle React 17/18 module code working with Console
 * builds that provide React 19 as shared singleton modules, by rewriting bundled
 * React module factories to the shared modules at chunk-load time.
 */
export const installReactCompatShim = () => {
  const storeCallback = window[REMOTE_ENTRY_CALLBACK] as
    | ((pluginName: string, entryModule: unknown) => void)
    | undefined;

  if (typeof storeCallback !== 'function') {
    consoleLogger.warn('Cannot install React compatibility shim, plugin entry callback is missing');
    return;
  }

  // Runs before any dynamic plugin script loads, so the chunk arrays that exist
  // now are exactly the Console application's own and must never be wrapped
  const windowRecord = window as unknown as Record<string, unknown>;
  Object.keys(window)
    .filter((key) => CHUNK_ARRAY_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => {
      const array = windowRecord[key];

      if (Array.isArray(array)) {
        hostChunkArrays.add(array);
      }
    });

  window[REMOTE_ENTRY_CALLBACK] = (pluginName: string, entryModule: unknown) => {
    try {
      warnUnrewritableReactModules(pluginName, wrapPluginChunkArrays(pluginName));
    } catch {
      // Never interfere with plugin loading
    }

    return storeCallback(pluginName, entryModule);
  };
};
