// jsdom does not provide setImmediate/clearImmediate, which undici (the
// fetch polyfill in __mocks__/fetch.ts) requires to track connect timeouts.
import { setImmediate, clearImmediate } from 'node:timers';

if (
  typeof globalThis.setImmediate !== 'undefined' ||
  typeof globalThis.clearImmediate !== 'undefined'
) {
  throw new Error('Hello future me. Remove frontend/__mocks__/immediates.ts now please');
}

Object.assign(globalThis, { setImmediate, clearImmediate });
