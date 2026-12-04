// jsdom provides a minimal window.performance that lacks
// markResourceTiming, which undici (the fetch polyfill in
// __mocks__/fetch.ts) calls when a fetch completes. Defer to Node's
// perf_hooks implementation so completed fetches cannot throw after they settle.
import { performance as nodePerformance } from 'node:perf_hooks';

if (
  typeof globalThis.performance !== 'undefined' &&
  typeof (globalThis.performance as unknown as Record<string, unknown>).markResourceTiming !==
    'function'
) {
  Object.assign(globalThis.performance, {
    markResourceTiming:
      typeof nodePerformance.markResourceTiming === 'function'
        ? nodePerformance.markResourceTiming.bind(nodePerformance)
        : () => {},
  });
}
