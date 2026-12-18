import { dump, load, loadAll, CORE_SCHEMA, mergeTag, intYaml11Tag } from 'js-yaml';
import type { DumpOptions, LoadOptions } from 'js-yaml';

/**
 * CORE_SCHEMA plus what kubectl's YAML->JSON conversion also supports: merge keys and
 * YAML 1.1 octal-style ints (e.g. defaultMode: 0400).
 *
 * YAML-only timestamp/binary/omap/pairs tags are omitted: Kubernetes resources are JSON,
 * so `!!timestamp` would coerce date-like strings to Date and `!!binary` to Uint8Array,
 * corrupting ConfigMap/Secret data on JSON round-trips.
 */
const yamlSafeSchema = CORE_SCHEMA.withTags(mergeTag, intYaml11Tag);

interface SafeJSToYAMLOptions extends DumpOptions {
  fallback?: string;
  swallowExceptions?: boolean;
}

/** Safely parse js obj to yaml. Returns fallback (emtpy string by default) on exception. */
export const safeJSToYAML = (
  js: any,
  { fallback = '', swallowExceptions = true, ...options }: SafeJSToYAMLOptions = {},
): string => {
  try {
    return dump(js, options);
  } catch (e) {
    if (swallowExceptions) {
      return fallback;
    }
    throw e;
  }
};

interface SafeYAMLToJSOptions<T> extends LoadOptions {
  fallback?: T;
  swallowExceptions?: boolean;
}

/** Safely parse yaml to js object. Returns fallback (empty object by default) on exception. */
export const safeYAMLToJS = <T = any>(
  yaml: string,
  { fallback = {} as T, swallowExceptions = true, ...options }: SafeYAMLToJSOptions<T> = {},
): T => {
  try {
    return load(yaml, { schema: yamlSafeSchema, ...options }) as T;
  } catch (e) {
    if (swallowExceptions) {
      return fallback;
    }
    throw e;
  }
};

/** Safely parse multiple yaml documents to an array of js objects. Returns fallback (empty array by default) on exception. */
export const safeYAMLToJSAll = <T = any[]>(
  yaml: string,
  { fallback = [] as T, swallowExceptions = true, ...options }: SafeYAMLToJSOptions<T> = {},
): T => {
  try {
    return loadAll(yaml, { schema: yamlSafeSchema, ...options }) as T;
  } catch (e) {
    if (swallowExceptions) {
      return fallback;
    }
    throw e;
  }
};

export const asyncYAMLToJS = (yaml: string, options: any = {}): Promise<any> =>
  new Promise((resolve, reject) => {
    try {
      const js = load(yaml, { schema: yamlSafeSchema, ...options });
      resolve(js);
    } catch (e) {
      reject(e);
    }
  });
