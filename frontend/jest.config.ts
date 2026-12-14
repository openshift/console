import type { Options as SwcOptions } from '@swc/core';
import { defineConfig } from 'jest';

export default defineConfig({
  moduleFileExtensions: ['js', 'ts', 'tsx', 'json'],
  moduleNameMapper: {
    '\\.(jpg|jpeg|png|gif|eot|otf|webp|svg|ttf|woff|woff2|mp4|webm|wav|mp3|m4a|aac|oga)$':
      '<rootDir>/__mocks__/fileMock.ts',
    '\\.(css|less|scss)$': '<rootDir>/__mocks__/styleMock.ts',
    '^\\.\\./get-local-plugins$': '<rootDir>/__mocks__/get-local-plugins.ts',
  },
  testEnvironment: 'jsdom',
  workerIdleMemoryLimit: '1GB', // workaround nodejs/node#63186 nodejs/node#66490 jestjs/jest#14605
  workerGracefulExitTimeout: 2000,
  haste: { forceNodeFilesystemAPI: true },
  transform: {
    '__mocks__/get-local-plugins\\.ts$': '<rootDir>/scripts/jest-transform-local-plugins.js',
    '^.+\\.(ts|tsx|js|mjs)$': [
      '@swc/jest',
      {
        jsc: {
          parser: {
            syntax: 'typescript',
            tsx: true,
          },
          transform: {
            react: {
              runtime: 'automatic',
            },
          },
        },
        module: {
          type: 'commonjs',
          noInterop: true,
        },
      } satisfies SwcOptions,
    ],
  },
  transformIgnorePatterns: [
    '<rootDir>/node_modules/(?!(@patternfly(-\\S+)?|d3(-\\S+)?|delaunator|robust-predicates|internmap|lodash-es|istextorbinary|@console|@novnc|@spice-project|@popperjs|i18next(-\\S+)?|@babel/runtime|jsonpath-plus|nanoid|@rjsf|@x0k|git-url-parse|git-up|parse-url|protocols|sanitize-html|domhandler|domelementtype|domutils|dom-serializer|entities|htmlparser2|linkify-react|fuzzysearch)/.*)',
  ],
  testPathIgnorePatterns: ['<rootDir>/node_modules/', '<rootDir>/public/dist', '<rootDir>/e2e'],
  modulePathIgnorePatterns: ['<rootDir>/public/dist', '<rootDir>/e2e'],
  testRegex: '.*\\.spec\\.(ts|tsx)$',
  testEnvironmentOptions: {
    url: 'http://localhost',
    globalsCleanup: 'on',
  },
  setupFiles: [
    './__mocks__/textEncoderDecoder.ts',
    './__mocks__/transformStream.ts',
    './__mocks__/fetch.ts',
    './__mocks__/helmet.ts',
    './__mocks__/matchMedia.ts',
    './__mocks__/resizeObserver.ts',
    './__mocks__/serverFlags.ts',
    './__mocks__/sharedScope.ts',
    './__mocks__/structuredClone.ts',
  ],
  setupFilesAfterEnv: ['<rootDir>/setup-tests.ts'],
  coverageDirectory: '__coverage__',
  coverageReporters: ['json', 'lcov', 'text', 'text-summary'],
  collectCoverageFrom: [
    'public/*.{ts,tsx}',
    'public/{components,module,ui}/**/*.{ts,tsx}',
    'packages/*/src/**/*.{ts,tsx}',
    '!**/node_modules/**',
  ],
});
