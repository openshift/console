/* global __webpack_share_scopes__, __webpack_init_sharing__ */

/// <reference types="@rspack/core/module" />

import type { getSharedScope } from '../packages/console-dynamic-plugin-sdk/src/runtime/plugin-shared-modules';

// Console's plugin initialization aliases react-router in the default share scope
// and requires react/jsx-runtime to be shared (monkeyPatchSharedScope throws
// without it). Eager share entries resolve synchronously, matching production.
const mockDefaultScope: ReturnType<typeof getSharedScope> = {
  'react-router': {
    '0.0.0': {
      from: 'openshift-console',
      eager: true,
      loaded: 1,
      get: jest.fn(async () => () => ({})),
    },
  },
  'react/jsx-runtime': {
    '19.3.1': {
      from: 'openshift-console',
      eager: true,
      loaded: 1,
      // Eager shares resolve synchronously; the declaration types get as Promise-returning
      get: (() => () => ({
        Fragment: Symbol.for('react.fragment'),
        jsx: () => null,
        jsxs: () => null,
      })) as unknown as () => Promise<unknown>,
    },
  },
};

// The bundler declaration omits the version level present in the runtime scope.
const mockShareScopes = { default: mockDefaultScope } as unknown as typeof __webpack_share_scopes__;

const mockInitSharing: typeof __webpack_init_sharing__ = jest.fn(() => Promise.resolve());

// @ts-expect-error - __webpack_share_scopes__ should be typed as 'declare var' instead of 'declare const'
global.__webpack_share_scopes__ = mockShareScopes;
global.__webpack_init_sharing__ = mockInitSharing;
