import type { getSharedScope } from '../plugin-shared-modules';
import { makeJsxDevRuntime, monkeyPatchSharedScope } from '../plugin-shared-modules';

type TestScope = ReturnType<typeof getSharedScope>;
interface TestEntry {
  from: string;
  eager: boolean;
  loaded: 1;
  get: () => () => unknown;
}

/** Share scope entry whose `get` resolves to the given module. */
const makeEntry = (module: unknown, from = 'openshift-console'): TestEntry => ({
  from,
  eager: true,
  loaded: 1,
  get: () => () => module,
});

const makeTestScope = (extra: Record<string, unknown> = {}): TestScope =>
  ({
    'react-router': {
      '7.13.1': makeEntry(jest.fn()),
    },
    'react/jsx-runtime': {
      '19.3.1': makeEntry({
        Fragment: Symbol.for('react.fragment'),
        jsx: jest.fn(),
        jsxs: jest.fn(),
      }),
    },
    ...extra,
  }) as unknown as TestScope;

describe('makeJsxDevRuntime', () => {
  it('synthesizes jsxDEV from the shared jsx-runtime', () => {
    const jsx = jest.fn();
    const fragment = Symbol.for('react.fragment');
    const devRuntime = makeJsxDevRuntime({ Fragment: fragment, jsx });

    expect(devRuntime.Fragment).toBe(fragment);
    (devRuntime.jsxDEV as (...args: unknown[]) => unknown)('type', 'config', 'key', true);
    expect(jsx).toHaveBeenCalledWith('type', 'config', 'key');
  });

  it('falls back to jsxs when jsx is not available', () => {
    const jsxs = jest.fn();
    const devRuntime = makeJsxDevRuntime({ jsxs });

    (devRuntime.jsxDEV as (...args: unknown[]) => unknown)('type', 'config');
    expect(jsxs).toHaveBeenCalledWith('type', 'config', undefined);
  });

  it('selects jsxs for static children and jsx otherwise', () => {
    const jsx = jest.fn();
    const jsxs = jest.fn();
    const devRuntime = makeJsxDevRuntime({ jsx, jsxs });

    (devRuntime.jsxDEV as (...args: unknown[]) => unknown)('type', 'config', 'key', true);
    expect(jsxs).toHaveBeenCalledWith('type', 'config', 'key');
    expect(jsx).not.toHaveBeenCalled();

    (devRuntime.jsxDEV as (...args: unknown[]) => unknown)('type', 'config', 'key', false);
    expect(jsx).toHaveBeenCalledWith('type', 'config', 'key');
  });
});

describe('monkeyPatchSharedScope', () => {
  it('adds aliased modules to share scope object', () => {
    const testScope = makeTestScope();

    monkeyPatchSharedScope(testScope);

    expect(Object.keys(testScope)).toEqual([
      'react-router',
      'react/jsx-runtime',
      'react-router-dom',
      'react-router-dom-v5-compat',
      'react/jsx-dev-runtime',
    ]);

    expect(testScope['react-router-dom']).toEqual(testScope['react-router']);
    expect(testScope['react-router-dom-v5-compat']).toEqual(testScope['react-router']);
  });

  it('adds react/jsx-dev-runtime aliased to react/jsx-runtime', () => {
    const jsxRuntimeModule = {
      Fragment: Symbol.for('react.fragment'),
      jsx: jest.fn(),
      jsxs: jest.fn(),
    };
    const testScope = makeTestScope();
    testScope['react/jsx-runtime'] = {
      '19.3.1': makeEntry(jsxRuntimeModule),
    } as unknown as TestScope['react/jsx-runtime'];

    monkeyPatchSharedScope(testScope);

    const devRuntimeVersions = testScope['react/jsx-dev-runtime'] as unknown as Record<
      string,
      TestEntry
    >;

    expect(Object.keys(devRuntimeVersions)).toEqual(['19.3.1']);
    expect(devRuntimeVersions['19.3.1'].from).toEqual('openshift-console');
    expect(devRuntimeVersions['19.3.1'].eager).toEqual(true);

    const factory = devRuntimeVersions['19.3.1'].get() as () => unknown;
    const devRuntime = factory() as { Fragment: unknown; jsxDEV: (...args: unknown[]) => unknown };

    expect(devRuntime.Fragment).toBe(jsxRuntimeModule.Fragment);
    devRuntime.jsxDEV('type', 'config', 'key', false);
    expect(jsxRuntimeModule.jsx).toHaveBeenCalledWith('type', 'config', 'key');
  });

  it('keeps an existing react/jsx-dev-runtime module', () => {
    const existingEntry = makeEntry(jest.fn());
    const testScope = makeTestScope({
      'react/jsx-dev-runtime': { '19.3.1': existingEntry },
    });

    monkeyPatchSharedScope(testScope);

    expect(testScope['react/jsx-dev-runtime']).toEqual({ '19.3.1': existingEntry });
  });

  it('throws error when share scope object is not initialized', () => {
    expect(() => {
      monkeyPatchSharedScope({} as TestScope);
    }).toThrow();

    expect(() => {
      monkeyPatchSharedScope({ react: {} } as unknown as TestScope);
    }).toThrow();
  });

  it('warns when react/jsx-runtime is not shared', () => {
    const testScope = {
      'react-router': {
        '7.13.1': makeEntry(jest.fn()),
      },
    } as unknown as TestScope;

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    monkeyPatchSharedScope(testScope);
    expect(warnSpy).toHaveBeenCalledWith(
      'Cannot alias react/jsx-dev-runtime: react/jsx-runtime is not shared',
    );
    warnSpy.mockRestore();

    // The react-router aliases are still installed despite the warning
    expect(testScope['react-router-dom']).toEqual(testScope['react-router']);
  });

  it('warns when react/jsx-runtime has no versions', () => {
    const testScope = {
      'react-router': {
        '7.13.1': makeEntry(jest.fn()),
      },
      'react/jsx-runtime': {},
    } as unknown as TestScope;

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => monkeyPatchSharedScope(testScope)).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(
      'Cannot alias react/jsx-dev-runtime: react/jsx-runtime has no versions',
    );
    warnSpy.mockRestore();

    expect(testScope['react-router-dom']).toEqual(testScope['react-router']);
    expect(testScope['react/jsx-dev-runtime']).toBeUndefined();
  });

  it('unwraps an ESM default export when aliasing react/jsx-dev-runtime', () => {
    const jsxRuntimeModule = {
      Fragment: Symbol.for('react.fragment'),
      jsx: jest.fn(),
      jsxs: jest.fn(),
    };
    const testScope = makeTestScope();
    testScope['react/jsx-runtime'] = {
      '19.3.1': makeEntry({ default: jsxRuntimeModule }),
    } as unknown as TestScope['react/jsx-runtime'];

    monkeyPatchSharedScope(testScope);

    const devRuntimeVersions = testScope['react/jsx-dev-runtime'] as unknown as Record<
      string,
      TestEntry
    >;
    const factory = devRuntimeVersions['19.3.1'].get() as () => unknown;
    const devRuntime = factory() as { Fragment: unknown; jsxDEV: (...args: unknown[]) => unknown };

    expect(devRuntime.Fragment).toBe(jsxRuntimeModule.Fragment);
    devRuntime.jsxDEV('type', 'config', 'key', false);
    expect(jsxRuntimeModule.jsx).toHaveBeenCalledWith('type', 'config', 'key');
  });
});
