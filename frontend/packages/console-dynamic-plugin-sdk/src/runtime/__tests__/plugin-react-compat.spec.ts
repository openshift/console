import { consoleLogger } from '@openshift/dynamic-plugin-sdk';
import {
  classifyReactModule,
  installReactCompatShim,
  rewriteReactModules,
} from '../plugin-react-compat';

let mockSharedScope: Record<string, unknown> = {};

jest.mock('../plugin-shared-modules', () => ({
  getSharedScope: () => mockSharedScope,
}));

/** React 18.3 `react/jsx-runtime` production module, webpack build (truncated). */
const REACT_18_JSX_RUNTIME_SOURCE = `var r=n(19365),l=Symbol.for("react.element"),i=Symbol.for("react.fragment"),s=Object.prototype.hasOwnProperty,o=r.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner;function a(e,t,n){return{$$typeof:l,type:e,key:n,ref:t,props:arguments[3],_owner:o.current}}t.Fragment=i,t.jsx=a,t.jsxs=a`;

/**
 * React 18.3 `react/jsx-runtime` production module as minified by rspack,
 * taken from the kubevirt-plugin build (truncated).
 */
const RSPACK_REACT_18_JSX_RUNTIME_SOURCE = `var c=t(831144),n=Symbol.for("react.element"),o=Symbol.for("react.fragment"),f=Object.prototype.hasOwnProperty,l=c.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,s={key:!0,ref:!0,__self:!0,__source:!0};function i(e,r,t){var c,o={},i=null,a=null;for(c in void 0!==t&&(i=""+t),void 0!==r.key&&(i=""+r.key),void 0!==r.ref&&(a=r.ref),r)f.call(r,c)&&!s.hasOwnProperty(c)&&(o[c]=r[c]);if(e&&e.defaultProps)for(c in r=e.defaultProps)void 0===o[c]&&(o[c]=r[c]);return{$$typeof:n,type:e,key:i,ref:a,props:o,_owner:l.current}}r.Fragment=o,r.jsx=i,r.jsxs=i`;

/**
 * React 17.0.2 `react/jsx-runtime` production module. Note the aliased
 * `Symbol.for` call, which does not contain the literal `Symbol.for("react.element")`.
 */
const REACT_17_JSX_RUNTIME_SOURCE = `var f=require("react"),g=60103;exports.Fragment=60107;if("function"===typeof Symbol&&Symbol.for){var h=Symbol.for;g=h("react.element");exports.Fragment=h("react.fragment")}var m=f.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner,n=Object.prototype.hasOwnProperty,p={key:!0,ref:!0,__self:!0,__source:!0};function q(c,a,k){var b,d={},e=null,l=null;void 0!==k&&(e=""+k);void 0!==a.key&&(e=""+a.key);void 0!==a.ref&&(l=a.ref);for(b in a)n.call(a,b)&&!p.hasOwnProperty(b)&&(d[b]=a[b]);if(c&&c.defaultProps)for(b in a=c.defaultProps,a)void 0===d[b]&&(d[b]=a[b]);return{$$typeof:g,type:c,key:e,ref:l,props:d,_owner:m.current}}exports.jsx=q;exports.jsxs=q`;

/** React 18.3 `react` production module (minified, truncated). */
const REACT_18_REACT_SOURCE = `var r=Symbol.for("react.element"),l=Symbol.for("react.portal"),i=Symbol.for("react.fragment"),o=Symbol.for("react.strict_mode"),c=Symbol.for("react.profiler"),a=Symbol.for("react.provider"),u=Symbol.for("react.context"),p=Symbol.for("react.forward_ref"),d=Symbol.for("react.suspense"),f=Symbol.for("react.memo"),m=Symbol.for("react.lazy");exports.Children={map:mapChildren,forEach:forEachChildren};exports.Component=Component;exports.createElement=M;exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED={ReactCurrentOwner:ReactCurrentOwner};exports.version="18.3.1"`;

/**
 * React 18.3 `react/jsx-runtime` development module, taken from the
 * troubleshooting-panel-console-plugin build (truncated).
 */
const REACT_18_DEV_JSX_RUNTIME_SOURCE = `var React = __webpack_require__("webpack/sharing/consume/default/react");
var REACT_ELEMENT_TYPE = Symbol.for('react.element');
var REACT_FRAGMENT_TYPE = Symbol.for('react.fragment');
var ReactSharedInternals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
function getComponentName(type) { return null; }
function jsx(type, config, maybeKey) { return ReactElement(type, config, maybeKey); }
function jsxs(type, config, maybeKey) { return ReactElement(type, config, maybeKey); }
exports.Fragment = REACT_FRAGMENT_TYPE;
exports.jsx = jsx;
exports.jsxs = jsxs;`;

/**
 * React 18.3 `react-dom` development module, taken from the
 * troubleshooting-panel-console-plugin build (truncated).
 */
const REACT_18_DEV_REACT_DOM_SOURCE = `${'var React = __webpack_require__("webpack/sharing/consume/default/react"); var Scheduler = __webpack_require__("scheduler"); var ReactSharedInternals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED; var getComponentName = function(type) { return null; };'}exports.createPortal = createPortal; exports.findDOMNode = function(component) { return null; }; exports.flushSync = flushSync; exports.version = '18.3.1';`;

/**
 * React 18 `react-dom/server` production module fragments, taken from the
 * kubevirt-plugin build (truncated). Not classifiable: the shared `react-dom`
 * module is the client build without `renderToString`.
 */
const REACT_18_REACT_DOM_SERVER_SOURCE = `${'var r=t(831144);function a(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e}var l=r.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;'}exports.renderToString=function(e){return renderToString(e,{})};exports.version="18.3.1";`;

/**
 * React 17.0.2 `react-dom` production module with the `react` core module
 * concatenated into the same factory by webpack, taken from the
 * gitops-console-plugin build (truncated).
 */
const REACT_17_CONCATENATED_REACT_DOM_SOURCE = `${'var r=t(16603);function a(e){for(var n="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)n+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e}var l=t(16603).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;'}n.createElement=V,n.Children={map:mapChildren},n.createPortal=ls,n.findDOMNode=function(e){return null},n.version="17.0.2"`;

/**
 * React 17.0.2 `react-dom` production module fragments, webpack build, taken from
 * the pipelines-console-plugin build (reconciler code between fragments elided).
 */
const REACT_17_REACT_DOM_SOURCE = `${'var r=t(8893),l=t(21664),a=t(91434);function o(e){for(var n="https://reactjs.org/docs/error-decoder.html?invariant="+e,t=1;t<arguments.length;t++)n+="&args[]="+encodeURIComponent(arguments[t]);return"Minified React error #"+e+"; visit "+n+" for the full message or use the non-minified dev environment for full errors and additional helpful warnings."}if(!r)throw Error(o(227));'}n.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=as,n.createPortal=ls,n.findDOMNode=function(e){if(null==e)return null;if(1===e.nodeType)return e}`;

/** React 18.3 `react-dom` production module (minified, truncated). */
const REACT_18_REACT_DOM_SOURCE = `${'var r=n(19365);var l=r.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;function i(e){for(var t="https://reactjs.org/docs/error-decoder.html?invariant="+e,n=1;n<arguments.length;n++)t+="&args[]="+encodeURIComponent(arguments[n]);return"Minified React error #"+e+"; visit "+t}exports.createPortal=function(e,t,n){return null==n?null:n(e)};exports.version="18.3.1";'}`;

/** React 18 `react/jsx-dev-runtime` development module (truncated). */
const REACT_18_JSX_DEV_RUNTIME_SOURCE = `var r=n(19365),l=r.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner;function jsxWithValidation(type,props,key,isStaticChildren,source,self){return jsxDEV(type,props,key,isStaticChildren,source,self)}exports.jsxDEV=jsxDEV`;

/** React 19 `react/jsx-runtime` production module (truncated). */
const REACT_19_JSX_RUNTIME_SOURCE = `var REACT_ELEMENT_TYPE=Symbol.for("react.transitional.element"),REACT_FRAGMENT_TYPE=Symbol.for("react.fragment");function jsx(type,config,maybeKey){return ReactElement(type,config,maybeKey)}exports.Fragment=REACT_FRAGMENT_TYPE;exports.jsx=jsx;exports.jsxs=jsx`;

/** React 19 `react` production module (truncated). */
const REACT_19_REACT_SOURCE = `var ReactSharedInternals={H:null,A:null,T:null,S:null};exports.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=ReactSharedInternals;exports.createElement=createElement;exports.version="19.3.1"`;

/** React 19 `react-dom` production module (truncated). */
const REACT_19_REACT_DOM_SOURCE = `exports.createPortal=function(e,t){return null==t?null:t(e)};function throwMinifiedError(){throw new Error("Minified React error #"+arguments[0])}exports.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=ReactSharedInternals;`;

const UNRELATED_MODULE_SOURCE = `function classNames(){var e=[];return Array.prototype.slice.call(arguments).forEach(function(t){t&&e.push(t)}),e.join(" ")}module.exports=classNames`;

/**
 * Consume-shared wrapper of a plugin built for React 18 with an SDK that already shares
 * `react/jsx-runtime` (webpack build of dynamic-demo-plugin, CONSOLE-5571 era). Such
 * plugins have no bundled React modules and must not be touched by the shim.
 */
const WEBPACK_JSX_RUNTIME_CONSUME_WRAPPER_SOURCE = `var g={},x={6466:()=>P("default","react/jsx-runtime",!1,[1,18,3,1]),9365:()=>P("default","react",!1,[1,18,3,1]),7732:()=>P("default","react-i18next",!1,[2,16,8,1])}`;

/**
 * Module of an rspack built plugin consuming the shared `react/jsx-runtime`
 * (rspack build of dynamic-demo-plugin).
 */
const RSPACK_JSX_RUNTIME_CONSUMER_SOURCE = `var r=n(4629),o=n(8291),a=["input:not([inert]):not([inert] *)","select:not([inert]):not([inert] *)"];return(0,o.jsx)("div",Object.assign({ref:d},s))`;

describe('classifyReactModule', () => {
  it('classifies React 18 jsx-runtime from a webpack build', () => {
    expect(classifyReactModule(REACT_18_JSX_RUNTIME_SOURCE)).toBe('react/jsx-runtime');
  });

  it('classifies React 18 jsx-runtime from an rspack build', () => {
    expect(classifyReactModule(RSPACK_REACT_18_JSX_RUNTIME_SOURCE)).toBe('react/jsx-runtime');
  });

  it('classifies React 17 jsx-runtime with aliased Symbol.for calls', () => {
    expect(classifyReactModule(REACT_17_JSX_RUNTIME_SOURCE)).toBe('react/jsx-runtime');
  });

  it('classifies React 18 jsx-dev-runtime', () => {
    expect(classifyReactModule(REACT_18_JSX_DEV_RUNTIME_SOURCE)).toBe('react/jsx-dev-runtime');
  });

  it('classifies React 18 jsx-runtime development builds', () => {
    expect(classifyReactModule(REACT_18_DEV_JSX_RUNTIME_SOURCE)).toBe('react/jsx-runtime');
  });

  it('classifies React 18 react-dom development builds', () => {
    expect(classifyReactModule(REACT_18_DEV_REACT_DOM_SOURCE)).toBe('react-dom');
  });

  it('classifies React 18 react', () => {
    expect(classifyReactModule(REACT_18_REACT_SOURCE)).toBe('react');
  });

  it('classifies React 17 react-dom from a webpack build', () => {
    expect(classifyReactModule(REACT_17_REACT_DOM_SOURCE)).toBe('react-dom');
  });

  it('classifies react-dom modules with the react core concatenated into them', () => {
    expect(classifyReactModule(REACT_17_CONCATENATED_REACT_DOM_SOURCE)).toBe('react-dom');
  });

  it('classifies React 18 react-dom', () => {
    expect(classifyReactModule(REACT_18_REACT_DOM_SOURCE)).toBe('react-dom');
  });

  it('does not classify React 19 modules', () => {
    expect(classifyReactModule(REACT_19_JSX_RUNTIME_SOURCE)).toBeNull();
    expect(classifyReactModule(REACT_19_REACT_SOURCE)).toBeNull();
    expect(classifyReactModule(REACT_19_REACT_DOM_SOURCE)).toBeNull();
  });

  it('does not classify unrelated modules', () => {
    expect(classifyReactModule(UNRELATED_MODULE_SOURCE)).toBeNull();
  });

  it('does not classify consume-shared wrappers of plugins that use the shared jsx-runtime', () => {
    expect(classifyReactModule(WEBPACK_JSX_RUNTIME_CONSUME_WRAPPER_SOURCE)).toBeNull();
  });

  it('does not classify rspack modules that consume the shared jsx-runtime', () => {
    expect(classifyReactModule(RSPACK_JSX_RUNTIME_CONSUMER_SOURCE)).toBeNull();
  });

  it('does not classify react-dom/server modules, which have no shared replacement', () => {
    expect(classifyReactModule(REACT_18_REACT_DOM_SERVER_SOURCE)).toBeNull();
  });

  it('does not classify react-compiler-runtime modules, which support React 19', () => {
    // Dual-compat module reading __CLIENT_INTERNALS with a __SECRET_INTERNALS fallback
    const compilerRuntimeSource = `e.exports=h(s({},"__esModule",{value:!0}),d);var _=(null!=(r=n(144))?i(p(r)):{},h(r&&r.__esModule?o:s(o,"default",{value:r,enumerable:!0}),r)),{useRef:g}=_,j=null!=(l=_.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE)?l:_.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED,N=Symbol.for("react.memo_cache_sentinel")`;
    expect(classifyReactModule(compilerRuntimeSource)).toBeNull();
  });

  it('does not classify react-is modules, which are type-checking utilities', () => {
    // react-is@16 pulled in via PatternFly charts; reads React type symbols
    // but has no React internals and must never be replaced
    const reactIsSource = `var r="function"==typeof Symbol&&Symbol.for,n=r?Symbol.for("react.element"):60103,i=r?Symbol.for("react.portal"):60106,o=r?Symbol.for("react.fragment"):60107,s=r?Symbol.for("react.strict_mode"):60108,a=r?Symbol.for("react.profiler"):60114,l=r?Symbol.for("react.provider"):60109,u=r?Symbol.for("react.context"):60110;t.isValidElementType=function(e){return"string"==typeof e||"function"==typeof e||e===o};t.typeOf=w`;
    expect(classifyReactModule(reactIsSource)).toBeNull();
  });

  it('does not classify rehackt modules, which re-export the shared react module', () => {
    // rehackt (bundled via @apollo/client and redux) stubs both internals
    // properties and re-exports the shared react module
    const rehacktSource = `n.exports.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=void 0,n.exports.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=void 0,n.exports.__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE=void 0,Object.assign(n.exports,e(19365))`;
    expect(classifyReactModule(rehacktSource)).toBeNull();
  });
});

describe('rewriteReactModules', () => {
  const sharedReact = { jsx: jest.fn(), jsxs: jest.fn(), Fragment: Symbol.for('react.fragment') };
  const resolveModule = jest.fn((name: string) =>
    name === 'react/jsx-runtime' ? sharedReact : null,
  );

  /** Module factory whose source code matches the given React module source. */
  const makeFactory = (source: string) =>
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', '__webpack_require__', source) as () => unknown;

  const makeChunkData = (modules: Record<string, () => unknown>) =>
    [[1234], modules] as Parameters<typeof rewriteReactModules>[0];

  it('replaces bundled React module factories with the shared module', () => {
    const jsxRuntimeFactory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const reExportFactory = () => 'jsx-runtime re-export';
    const otherFactory = () => 'unrelated module';
    const chunkData = makeChunkData({
      2192: jsxRuntimeFactory,
      62540: reExportFactory,
      9999: otherFactory,
    });

    const replacedCount = rewriteReactModules(chunkData, resolveModule);

    expect(replacedCount).toBe(1);

    const module = { exports: {} };
    (chunkData[1][2192] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedReact);
    expect(chunkData[1][62540]).toBe(reExportFactory); // untouched
    expect(chunkData[1][9999]).toBe(otherFactory);
  });

  it('keeps original module code when no shared module is available', () => {
    const jsxRuntimeFactory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = makeChunkData({ 2192: jsxRuntimeFactory });

    const replacedCount = rewriteReactModules(chunkData, () => null);

    expect(replacedCount).toBe(0);
    expect(chunkData[1][2192]).toBe(jsxRuntimeFactory);
  });

  it('handles chunk data without modules', () => {
    expect(rewriteReactModules(undefined as never, resolveModule)).toBe(0);
    expect(rewriteReactModules([[], {}], resolveModule)).toBe(0);
  });

  it('ignores non-function module entries', () => {
    const chunkData = makeChunkData({ 2192: 'not a function' as unknown as () => unknown });
    expect(rewriteReactModules(chunkData, resolveModule)).toBe(0);
  });
});

describe('installReactCompatShim', () => {
  const sharedJsxRuntime = {
    Fragment: Symbol.for('react.fragment'),
    jsx: jest.fn(),
    jsxs: jest.fn(),
  };
  const sharedReact = { createElement: jest.fn(), version: '19.3.1' };
  const sharedReactDom = { createPortal: jest.fn(), flushSync: jest.fn(), version: '19.3.1' };

  /** Module factory whose source code matches the given React module source. */
  const makeFactory = (source: string) =>
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', '__webpack_require__', source) as () => unknown;

  const entryCallback = jest.fn();
  const windowRecord = window as unknown as Record<string, unknown>;

  beforeEach(() => {
    mockSharedScope = {
      react: {
        '19.3.1': {
          from: 'openshift-console',
          eager: true,
          loaded: 1,
          get: () => () => sharedReact,
        },
      },
      'react-dom': {
        '19.3.1': {
          from: 'openshift-console',
          eager: true,
          loaded: 1,
          get: () => () => sharedReactDom,
        },
      },
      'react/jsx-runtime': {
        '19.3.1': {
          from: 'openshift-console',
          eager: true,
          loaded: 1,
          get: () => () => sharedJsxRuntime,
        },
      },
      // Simulates the jsx-dev-runtime alias installed by monkeyPatchSharedScope
      'react/jsx-dev-runtime': {
        '19.3.1': {
          from: 'openshift-console',
          eager: true,
          loaded: 1,
          get: () => () => ({
            Fragment: sharedJsxRuntime.Fragment,
            jsxDEV: () => null,
          }),
        },
      },
    };
    entryCallback.mockClear();
    windowRecord.__load_plugin_entry__ = entryCallback;
    installReactCompatShim();
  });

  afterEach(() => {
    delete windowRecord.rspackChunkkubevirt_plugin;
    delete windowRecord.webpackChunkpipelines_console_plugin;
    delete windowRecord.webpackJsonpconsole_telemetry_plugin;
    delete windowRecord.webpackJsonp;
    delete windowRecord.rspackChunkopenshift_console;
    windowRecord.__load_plugin_entry__ = entryCallback;
  });

  const simulatePluginEntry = (arrayName: string) => {
    // Plugin entry scripts create their chunk array and replace its `push` function
    // with the webpack/rspack runtime chunk handler before the entry callback fires.
    const array: unknown[] = [];
    const registeredChunks: unknown[] = [];
    array.push = ((data: unknown) => {
      registeredChunks.push(data);
      return 1;
    }) as typeof array.push;
    (windowRecord as Record<string, unknown>)[arrayName] = array;
    (windowRecord.__load_plugin_entry__ as (name: string, mod: unknown) => void)('test-plugin', {
      get: jest.fn(),
      init: jest.fn(),
    });
    return { array, registeredChunks };
  };

  it('rewrites React modules in chunks of rspack built plugins', () => {
    const { array, registeredChunks } = simulatePluginEntry('rspackChunkkubevirt_plugin');

    const factory = makeFactory(RSPACK_REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = [[100190], { 402192: factory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    expect(entryCallback).toHaveBeenCalledWith('test-plugin', expect.anything());
    expect(registeredChunks).toHaveLength(1);
    expect(chunkData[1][402192]).not.toBe(factory);

    const module = { exports: {} };
    (chunkData[1][402192] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedJsxRuntime);
  });

  it('warns about React modules in chunks pushed before the entry callback', () => {
    // Webpack 4 era plugins push their entry chunk data before the entry
    // callback fires; the runtime has already registered those factories
    const array: unknown[] = [[[42], { 21: makeFactory(REACT_17_JSX_RUNTIME_SOURCE) }]];
    (windowRecord as Record<string, unknown>).webpackJsonpconsole_telemetry_plugin = array;

    const warnSpy = jest.spyOn(consoleLogger, 'warn').mockImplementation(() => {});
    (windowRecord.__load_plugin_entry__ as (name: string, mod: unknown) => void)('test-plugin', {
      get: jest.fn(),
      init: jest.fn(),
    });

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('chunks loaded before its entry callback'),
    );
    warnSpy.mockRestore();
  });

  it('re-wraps push after the plugin runtime reassigns it', () => {
    const { array } = simulatePluginEntry('rspackChunkkubevirt_plugin');

    // The plugin's webpack runtime re-assigns push when its entry script is re-evaluated
    const chunksAfterReassign: unknown[] = [];
    array.push = ((data: unknown) => {
      chunksAfterReassign.push(data);
      return 1;
    }) as typeof array.push;

    // Any later entry callback re-runs the chunk-array scan, which re-wraps
    (windowRecord.__load_plugin_entry__ as (name: string, mod: unknown) => void)('other-plugin', {
      get: jest.fn(),
      init: jest.fn(),
    });

    const factory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = [[99], { 77: factory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    expect(chunksAfterReassign).toHaveLength(1);
    expect(chunkData[1][77]).not.toBe(factory);

    const module = { exports: {} };
    (chunkData[1][77] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedJsxRuntime);
  });

  it('rewrites React modules in chunks of webpack built plugins', () => {
    const { array, registeredChunks } = simulatePluginEntry('webpackChunkpipelines_console_plugin');

    const factory = makeFactory(REACT_17_JSX_RUNTIME_SOURCE);
    const chunkData = [[8325], { 21664: factory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    expect(registeredChunks).toHaveLength(1);
    expect(chunkData[1][21664]).not.toBe(factory);

    const module = { exports: {} };
    (chunkData[1][21664] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedJsxRuntime);
  });

  it('rewrites React modules in chunks of webpack 4 era plugins using webpackJsonp arrays', () => {
    const { array, registeredChunks } = simulatePluginEntry('webpackJsonpconsole_telemetry_plugin');

    const factory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = [[47], { 383: factory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    expect(registeredChunks).toHaveLength(1);
    expect(chunkData[1][383]).not.toBe(factory);

    const module = { exports: {} };
    (chunkData[1][383] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedJsxRuntime);
  });

  it('rewrites React modules pushed to a plain webpackJsonp array via the catch-all scan', () => {
    // Plain webpack 4 uses the unsuffixed global; only the prefix scan finds it
    const { array, registeredChunks } = simulatePluginEntry('webpackJsonp');

    const factory = makeFactory(REACT_17_JSX_RUNTIME_SOURCE);
    const chunkData = [[8325], { 21664: factory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    expect(registeredChunks).toHaveLength(1);

    const module = { exports: {} };
    (chunkData[1][21664] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toBe(sharedJsxRuntime);
  });

  it('rewrites bundled react and react-dom modules through the share scope', () => {
    const { array } = simulatePluginEntry('webpackChunkpipelines_console_plugin');

    const reactFactory = makeFactory(REACT_18_REACT_SOURCE);
    const reactDomFactory = makeFactory(REACT_17_REACT_DOM_SOURCE);
    const jsxFactory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = [
      [8325],
      { 2192: jsxFactory, 76067: reactDomFactory, 96540: reactFactory },
    ] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    const reactModule = { exports: {} };
    (chunkData[1][96540] as (module: { exports: unknown }) => unknown)(reactModule);
    expect(reactModule.exports).toBe(sharedReact);

    const reactDomModule = { exports: {} };
    (chunkData[1][76067] as (module: { exports: unknown }) => unknown)(reactDomModule);
    expect(reactDomModule.exports).toBe(sharedReactDom);

    const jsxModule = { exports: {} };
    (chunkData[1][2192] as (module: { exports: unknown }) => unknown)(jsxModule);
    expect(jsxModule.exports).toBe(sharedJsxRuntime);
  });

  it('rewrites bundled react/jsx-dev-runtime modules through the share scope alias', () => {
    const { array } = simulatePluginEntry('rspackChunkkubevirt_plugin');

    const devRuntimeFactory = makeFactory(REACT_18_JSX_DEV_RUNTIME_SOURCE);
    const chunkData = [[999], { 77699: devRuntimeFactory }] as unknown[];
    (array.push as (data: unknown) => unknown)(chunkData);

    const module = { exports: {} };
    (chunkData[1][77699] as (module: { exports: unknown }) => unknown)(module);
    expect(module.exports).toEqual({
      Fragment: sharedJsxRuntime.Fragment,
      jsxDEV: expect.any(Function),
    });
  });

  it('does not wrap the Console application chunk array that existed at install time', () => {
    // The host array must exist before the shim is installed so that the
    // install-time snapshot records it as a Console-owned array
    const hostArray: unknown[] = [];
    const originalPush = hostArray.push;
    windowRecord.rspackChunkopenshift_console = hostArray;
    installReactCompatShim();

    simulatePluginEntry('rspackChunkkubevirt_plugin');

    expect(hostArray.push).toBe(originalPush);

    const factory = makeFactory(REACT_18_JSX_RUNTIME_SOURCE);
    const chunkData = [[100190], { 402192: factory }] as unknown[];
    originalPush.call(hostArray, chunkData);

    // Host chunk data passes through unmodified
    expect(chunkData[1][402192]).toBe(factory);
  });
});
