import type { FC, ReactNode } from 'react';
import { createContext, useEffect, useMemo, useRef, useState } from 'react';
import { getImpersonate, getUser } from '@console/dynamic-plugin-sdk';
import { useK8sWatchResource } from '@console/internal/components/utils/k8s-watch-hook';
import { ConfigMapModel } from '@console/internal/models';
import type { K8sResourceKind } from '@console/internal/module/k8s';
import { useConsoleSelector } from '@console/shared/src/hooks/useConsoleSelector';
import {
  createConfigMap,
  deserializeData,
  hashUsernameForSettings,
  updateConfigMap,
  USER_SETTING_CONFIGMAP_NAMESPACE,
} from '@console/shared/src/utils/user-settings';

const alwaysUseFallbackLocalStorage = window.SERVER_FLAGS.userSettingsLocation === 'localstorage';

if (alwaysUseFallbackLocalStorage) {
  console.info('user-settings will be stored in localstorage instead of configmap.');
}

/**
 * A snapshot of all user settings. `data` maps each (sanitized) key to its
 * serialized (JSON string) value, matching the ConfigMap `data` format so that
 * both the ConfigMap and localStorage backends can be consumed uniformly.
 */
export interface UserSettingsSnapshot {
  data: { [key: string]: string };
  loaded: boolean;
  isLocalStorage: boolean;
}

export interface UserSettingsStore {
  subscribe: (listener: VoidFunction) => VoidFunction;
  getSnapshot: () => UserSettingsSnapshot;
  /**
   * Persist a single already-serialized value for the given sanitized key.
   * Resolves once the value, or a newer value for the same key, has been
   * written, or once the write is abandoned because the storage backend
   * changed. Rejects only when the newest value for the key failed to persist,
   * after reverting the key to its latest durable value, so callers can revert
   * their own local copy too.
   *
   * Before a storage backend is wired up this is a no-op; that window is safe
   * because writes are gated on `loaded`, which only becomes `true` from inside
   * a backend once it has also installed the real implementation.
   */
  updateKey: (sanitizedKey: string, serializedValue: string) => Promise<void>;
}

interface MutableUserSettingsStore extends UserSettingsStore {
  setSnapshot: (next: UserSettingsSnapshot) => void;
  setUpdateKey: (fn: UserSettingsStore['updateKey']) => void;
}

// Sentinel meaning "no same-window synthetic storage event is pending". Distinct
// from any real `StorageEvent.newValue` (always `string | null`) so it can never
// collide with a genuine cross-tab event, in particular a key removal, whose
// `newValue` is `null`.
const NO_PENDING_SYNTHETIC_STORAGE_EVENT = Symbol('no-pending-synthetic-storage-event');

const EMPTY_SNAPSHOT: UserSettingsSnapshot = {
  data: {},
  loaded: false,
  isLocalStorage: alwaysUseFallbackLocalStorage,
};

export const createUserSettingsStore = (): MutableUserSettingsStore => {
  let snapshot: UserSettingsSnapshot = EMPTY_SNAPSHOT;
  let updateKey: UserSettingsStore['updateKey'] = async () => {};
  const listeners = new Set<VoidFunction>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSnapshot: (next) => {
      if (
        next.loaded !== snapshot.loaded ||
        next.isLocalStorage !== snapshot.isLocalStorage ||
        next.data !== snapshot.data
      ) {
        snapshot = next;
        listeners.forEach((listener) => listener());
      }
    },
    updateKey: (sanitizedKey, serializedValue) => updateKey(sanitizedKey, serializedValue),
    setUpdateKey: (fn) => {
      updateKey = fn;
    },
  };
};

/** @internal - this should only be used by `useUserPreference`. */
export const UserPreferenceContext = createContext<UserSettingsStore | null>(null);

const getStorageKey = (userUid: string, impersonate: boolean): string =>
  alwaysUseFallbackLocalStorage && !impersonate
    ? 'console-user-settings'
    : `console-user-settings-${userUid}`;

// Convert a parsed localStorage object ({ key: nativeValue }) into the
// serialized-per-key form used by the store snapshot.
const localStorageObjectToData = (obj: unknown): UserSettingsSnapshot['data'] => {
  if (!obj || typeof obj !== 'object') {
    return {};
  }
  return Object.entries(obj).reduce(
    (acc, [key, value]) => {
      acc[key] = JSON.stringify(value);
      return acc;
    },
    {} as UserSettingsSnapshot['data'],
  );
};

// Optimistically write a single serialized value into the shared store ahead of
// the backend confirming it, so consumers reflect the change immediately.
const optimisticallySetKey = (
  store: MutableUserSettingsStore,
  sanitizedKey: string,
  serializedValue: string,
): void => {
  const snapshot = store.getSnapshot();
  store.setSnapshot({
    ...snapshot,
    data: { ...snapshot.data, [sanitizedKey]: serializedValue },
  });
};

// Set a single serialized value, or remove the key when `undefined`. Rebased on
// the latest snapshot so a concurrent write to a different key is preserved.
const setKey = (
  store: MutableUserSettingsStore,
  sanitizedKey: string,
  value: string | undefined,
): void => {
  const snapshot = store.getSnapshot();
  if (snapshot.data[sanitizedKey] === value) {
    return;
  }
  const data = { ...snapshot.data };
  if (value === undefined) {
    delete data[sanitizedKey];
  } else {
    data[sanitizedKey] = value;
  }
  store.setSnapshot({ ...snapshot, data });
};

const DECIMAL_RESOURCE_VERSION = /^[1-9][0-9]*$/;

const isDecimalResourceVersion = (version: string | undefined): version is string =>
  !!version && DECIMAL_RESOURCE_VERSION.test(version);

/**
 * Orders two resource versions of the same resource type as documented by the
 * Kubernetes API: a longer decimal string is greater and equal lengths compare
 * lexically. Returns `undefined` when either version is not a well-formed
 * decimal, in which case the versions can only be checked for equality.
 */
const compareResourceVersions = (
  a: string | undefined,
  b: string | undefined,
): number | undefined => {
  if (!isDecimalResourceVersion(a) || !isDecimalResourceVersion(b)) {
    return undefined;
  }
  if (a.length !== b.length) {
    return a.length < b.length ? -1 : 1;
  }
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

// Versions that can't be ordered never block an update.
const isNotOlder = (version: string | undefined, reference: string | undefined): boolean =>
  (compareResourceVersions(version, reference) ?? 0) >= 0;

const getUserSettingsConfigMapName = (userUid: string): string => `user-settings-${userUid}`;

interface Waiter {
  resolve: VoidFunction;
  reject: (error: unknown) => void;
}

/** A value to PATCH, with the ConfigMap known when it was set. */
interface QueuedValue {
  value: string;
  configMap: K8sResourceKind | undefined;
}

/** Local write state for one key while it is pending or not yet seen by the watch. */
interface PendingKeyWrite {
  /** Newest local value, shown in the store until the backend catches up. */
  intent: string | undefined;
  inFlight: boolean;
  /** Newest value waiting for the in-flight PATCH. */
  queued?: QueuedValue;
  inFlightWaiters: Waiter[];
  queuedWaiters: Waiter[];
  /** Newest server value known for the key and the version it was learned at. */
  durable: string | undefined;
  durableVersion?: string;
  /** Version the watch must reach before its value replaces `intent`. */
  acknowledgedVersion?: string;
}

/** Write state for one user's settings ConfigMap; discarded when the user or backend changes. */
interface ConfigMapWriteSession {
  disposed: boolean;
  configMapName: string;
  /** Newest comparable resource version accepted from the watch. */
  acceptedVersion?: string;
  pending: Map<string, PendingKeyWrite>;
}

const isSessionConfigMap = (
  configMap: K8sResourceKind | undefined,
  session: ConfigMapWriteSession,
): boolean =>
  configMap?.metadata?.name === session.configMapName &&
  configMap.metadata.namespace === USER_SETTING_CONFIGMAP_NAMESPACE;

// Whether the watch has delivered this comparable version or a newer one.
const watchHasReached = (session: ConfigMapWriteSession, version: string | undefined): boolean =>
  (compareResourceVersions(session.acceptedVersion, version) ?? -1) >= 0;

/**
 * Creates the ConfigMap `updateKey` for one session. PATCHes are serialized per
 * key (only the newest queued value is sent next), and a failure reverts the
 * key to its latest durable value only when no newer value is queued.
 */
const createConfigMapWriter = (
  store: MutableUserSettingsStore,
  session: ConfigMapWriteSession,
  getConfigMap: () => K8sResourceKind | undefined,
): UserSettingsStore['updateKey'] => {
  function isActive(key: string, write: PendingKeyWrite): boolean {
    return !session.disposed && session.pending.get(key) === write;
  }

  function takeInFlightWaiters(write: PendingKeyWrite): Waiter[] {
    const waiters = write.inFlightWaiters;
    write.inFlightWaiters = [];
    return waiters;
  }

  function takeQueued(write: PendingKeyWrite): QueuedValue {
    const { queued } = write;
    write.queued = undefined;
    write.inFlightWaiters = write.queuedWaiters;
    write.queuedWaiters = [];
    return queued;
  }

  // Settles a successful PATCH and returns the queued value to send next, if any.
  function onAcknowledged(
    key: string,
    write: PendingKeyWrite,
    value: string,
    response: K8sResourceKind | undefined,
  ): QueuedValue | undefined {
    if (!isActive(key, write)) {
      return undefined;
    }
    const version = response?.metadata?.resourceVersion;
    // Never let an older response replace a value already seen from the watch.
    if (isNotOlder(version, write.durableVersion)) {
      write.durable = response?.data?.[key] ?? value;
      write.durableVersion = isDecimalResourceVersion(version) ? version : write.durableVersion;
    }
    takeInFlightWaiters(write).forEach(({ resolve }) => resolve());
    if (write.queued !== undefined) {
      return takeQueued(write);
    }
    write.inFlight = false;
    if (!isDecimalResourceVersion(version) || watchHasReached(session, version)) {
      session.pending.delete(key);
      setKey(store, key, write.durable);
    } else {
      write.acknowledgedVersion = version;
    }
    return undefined;
  }

  // Settles a failed PATCH and returns the queued value to send next, if any.
  function onFailed(key: string, write: PendingKeyWrite, error: unknown): QueuedValue | undefined {
    if (!isActive(key, write)) {
      return undefined;
    }
    if (write.queued !== undefined) {
      // The failed value was superseded; its callers settle with the newer write.
      write.queuedWaiters = [...takeInFlightWaiters(write), ...write.queuedWaiters];
      return takeQueued(write);
    }
    write.inFlight = false;
    write.intent = write.durable;
    if (
      isDecimalResourceVersion(write.durableVersion) &&
      !watchHasReached(session, write.durableVersion)
    ) {
      // Keep guarding a durable value the watch has not shown yet.
      write.acknowledgedVersion = write.durableVersion;
    } else {
      session.pending.delete(key);
    }
    const waiters = takeInFlightWaiters(write);
    try {
      setKey(store, key, write.durable);
    } finally {
      waiters.forEach(({ reject }) => reject(error));
    }
    return undefined;
  }

  async function patch(key: string, { value, configMap }: QueuedValue) {
    if (!isSessionConfigMap(configMap, session)) {
      throw new Error(`User settings ConfigMap ${session.configMapName} is not loaded`);
    }
    return updateConfigMap(configMap, key, value);
  }

  // Sends the value, then each newer queued value, one PATCH at a time.
  async function send(key: string, write: PendingKeyWrite, first: QueuedValue): Promise<void> {
    let next: QueuedValue | undefined = first;
    while (next) {
      const { value } = next;
      write.inFlight = true;
      write.acknowledgedVersion = undefined;
      let response: K8sResourceKind | undefined;
      let failure: { error: unknown } | undefined;
      try {
        // eslint-disable-next-line no-await-in-loop
        response = await patch(key, next);
      } catch (error) {
        failure = { error };
      }
      next = failure
        ? onFailed(key, write, failure.error)
        : onAcknowledged(key, write, value, response);
    }
  }

  return (key, value) => {
    if (session.disposed) {
      return Promise.resolve();
    }
    const write: PendingKeyWrite = session.pending.get(key) ?? {
      intent: value,
      inFlight: false,
      inFlightWaiters: [],
      queuedWaiters: [],
      durable: store.getSnapshot().data[key],
      durableVersion: session.acceptedVersion,
    };
    session.pending.set(key, write);
    write.intent = value;
    optimisticallySetKey(store, key, value);
    const configMap = getConfigMap();
    return new Promise<void>((resolve, reject) => {
      if (write.inFlight) {
        write.queued = { value, configMap };
        write.queuedWaiters.push({ resolve, reject });
      } else {
        write.inFlightWaiters.push({ resolve, reject });
        send(key, write, { value, configMap });
      }
    });
  };
};

// Mirror a watched ConfigMap over pending local values; `undefined` for an older replay.
const mergeWatchedConfigMap = (
  session: ConfigMapWriteSession,
  configMap: K8sResourceKind,
): UserSettingsSnapshot['data'] | undefined => {
  const version = configMap.metadata?.resourceVersion;
  if ((compareResourceVersions(version, session.acceptedVersion) ?? 0) < 0) {
    return undefined;
  }
  if (isDecimalResourceVersion(version)) {
    session.acceptedVersion = version;
  }
  if (session.pending.size === 0) {
    return configMap.data ?? {};
  }
  const data = { ...(configMap.data ?? {}) };
  session.pending.forEach((write, key) => {
    if (!write.inFlight && isNotOlder(version, write.acknowledgedVersion)) {
      session.pending.delete(key);
      return;
    }
    if (write.inFlight && isNotOlder(version, write.durableVersion)) {
      write.durable = configMap.data?.[key];
      write.durableVersion = isDecimalResourceVersion(version) ? version : write.durableVersion;
    }
    if (write.intent === undefined) {
      delete data[key];
    } else {
      data[key] = write.intent;
    }
  });
  return data;
};

/**
 * The user's identity and the resulting choice of storage backend.
 *
 * `isLocalStorage` is `true` when settings must be kept in browser storage
 * rather than a ConfigMap: when configured globally, while impersonating, or
 * after the ConfigMap backend has been found to be unavailable (via
 * `setFallbackLocalStorage`).
 */
interface UserSettingsIdentity {
  userUid: string;
  isLocalStorage: boolean;
  storage: Storage;
  storageKey: string;
  setFallbackLocalStorage: (fallback: boolean) => void;
}

const useUserSettingsIdentity = (): UserSettingsIdentity => {
  const userUid = useConsoleSelector((state) => {
    const impersonateName = getImpersonate(state)?.name;
    const { uid, username } = getUser(state) ?? {};
    const hashName = hashUsernameForSettings(username, uid);
    return impersonateName || hashName || '';
  });
  const impersonate: boolean = useConsoleSelector((state) => !!getImpersonate(state));

  // Set to `true` when the ConfigMap backend is unavailable and we need to fall
  // back to localStorage.
  const [fallbackLocalStorage, setFallbackLocalStorage] = useState<boolean>(false);

  const isLocalStorage = alwaysUseFallbackLocalStorage || impersonate || fallbackLocalStorage;
  const storageKey = getStorageKey(userUid, impersonate);
  const storage = impersonate ? window.sessionStorage : window.localStorage;

  return { userUid, isLocalStorage, storage, storageKey, setFallbackLocalStorage };
};

/**
 * localStorage/sessionStorage backend: populates the store, keeps it in sync
 * with cross-tab changes, and wires up writes. Only active while
 * `isLocalStorage` is `true`.
 */
const useLocalStorageBackend = (
  store: MutableUserSettingsStore,
  enabled: boolean,
  { isLocalStorage, storage, storageKey }: UserSettingsIdentity,
): void => {
  // Remembers the value of our most recent same-window synthetic storage event
  // so our own `onStorage` listener can ignore it: the write path already
  // updated the store optimistically, and reprocessing the echo would rebuild a
  // fresh (reference-unequal) data object and trigger a redundant store update.
  const lastSyntheticValueRef = useRef<string | typeof NO_PENDING_SYNTHETIC_STORAGE_EVENT>(
    NO_PENDING_SYNTHETIC_STORAGE_EVENT,
  );

  // Wire up writes to browser storage.
  useEffect(() => {
    if (!enabled || !isLocalStorage) {
      return;
    }
    store.setUpdateKey(async (sanitizedKey, serializedValue) => {
      const previousValue = store.getSnapshot().data[sanitizedKey];
      const current = deserializeData(storage.getItem(storageKey)) ?? {};
      const nativeValue = deserializeData(serializedValue);
      const updated = { ...current, [sanitizedKey]: nativeValue };
      const newValue = JSON.stringify(updated);
      const oldValue = storage.getItem(storageKey);

      // Optimistically update the shared store.
      optimisticallySetKey(store, sanitizedKey, serializedValue);

      try {
        storage.setItem(storageKey, newValue);
      } catch (err) {
        console.error(`Error while updating storage for key ${storageKey}`, err);
        // Roll back the optimistic update and surface the failure so the caller
        // can revert its local copy too.
        setKey(store, sanitizedKey, previousValue);
        throw err;
      }

      // Same-window updates do not fire the browser storage event, so
      // dispatch one manually for any external listeners. Record the value first
      // so our own listener can skip this echo (see `onStorage` below).
      lastSyntheticValueRef.current = newValue;
      window.dispatchEvent(
        new StorageEvent('storage', {
          storageArea: storage,
          key: storageKey,
          newValue,
          oldValue,
          url: window.location.toString(),
        }),
      );
    });
  }, [enabled, isLocalStorage, storage, storageKey, store]);

  // Populate the store and listen for cross-tab changes.
  useEffect(() => {
    if (!enabled || !isLocalStorage) {
      return undefined;
    }
    store.setSnapshot({
      data: localStorageObjectToData(deserializeData(storage.getItem(storageKey))),
      loaded: true,
      isLocalStorage: true,
    });

    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === storage && event.key === storageKey) {
        // Ignore the echo of our own same-window write (dispatched above); the
        // write path already updated the store optimistically. A genuine
        // cross-tab event carrying the same value is a no-op anyway.
        if (event.newValue === lastSyntheticValueRef.current) {
          lastSyntheticValueRef.current = NO_PENDING_SYNTHETIC_STORAGE_EVENT;
          return;
        }
        store.setSnapshot({
          data: localStorageObjectToData(deserializeData(event.newValue)),
          loaded: true,
          isLocalStorage: true,
        });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [enabled, isLocalStorage, storage, storageKey, store]);
};

/**
 * ConfigMap backend: watches the user's settings ConfigMap, mirrors it into the
 * store, creates it on first use, wires up writes, and falls back to
 * localStorage when the ConfigMap is unavailable. Only active while
 * `isLocalStorage` is `false`.
 */
const useConfigMapBackend = (
  store: MutableUserSettingsStore,
  enabled: boolean,
  { userUid, isLocalStorage, setFallbackLocalStorage }: UserSettingsIdentity,
): void => {
  const configMapResource = useMemo(
    () =>
      !enabled || !userUid || isLocalStorage
        ? null
        : {
            kind: ConfigMapModel.kind,
            namespace: USER_SETTING_CONFIGMAP_NAMESPACE,
            isList: false,
            name: getUserSettingsConfigMapName(userUid),
          },
    [enabled, userUid, isLocalStorage],
  );
  const [cfData, cfLoaded, cfLoadError] = useK8sWatchResource<K8sResourceKind>(configMapResource);

  // Fall back to localStorage on an unexpected watch error (anything other than
  // the expected 404/403 handled below).
  useEffect(() => {
    if (
      enabled &&
      !isLocalStorage &&
      userUid &&
      cfLoadError &&
      cfLoadError.response?.status !== 404 &&
      cfLoadError.response?.status !== 403
    ) {
      setFallbackLocalStorage(true);
    }
  }, [enabled, isLocalStorage, userUid, cfLoadError, setFallbackLocalStorage]);

  // Keep the latest ConfigMap available to the updateKey callback.
  const cfDataRef = useRef<K8sResourceKind>(cfData);
  useEffect(() => {
    cfDataRef.current = cfData;
  }, [cfData]);

  // Guard against firing a second ConfigMap creation while the first POST is
  // still in flight: the mirror effect can re-run (e.g. the watch re-delivers a
  // fresh 404 error reference) before the watch delivers the newly created
  // ConfigMap. A concurrent duplicate POST can 409, whose catch would wrongly
  // demote a user with a working ConfigMap to localStorage. Reset in `finally`
  // so a later userUid change can still create that user's ConfigMap.
  const creatingRef = useRef(false);

  // The user whose ConfigMap the snapshot currently mirrors.
  const mirroredUserUidRef = useRef<string | undefined>(undefined);

  // Reset to unloaded on entering ConfigMap mode or switching users, until the watch delivers data.
  useEffect(() => {
    if (!enabled || isLocalStorage) {
      return;
    }
    const mirroredUserUid = mirroredUserUidRef.current;
    if (
      store.getSnapshot().isLocalStorage ||
      (mirroredUserUid !== undefined && mirroredUserUid !== userUid)
    ) {
      mirroredUserUidRef.current = undefined;
      store.setSnapshot({ data: {}, loaded: false, isLocalStorage: false });
    }
  }, [enabled, isLocalStorage, userUid, store]);

  const sessionRef = useRef<ConfigMapWriteSession | null>(null);

  // Wire up writes scoped to the current user's ConfigMap session.
  useEffect(() => {
    if (!enabled || isLocalStorage || !userUid) {
      return undefined;
    }
    const session: ConfigMapWriteSession = {
      disposed: false,
      configMapName: getUserSettingsConfigMapName(userUid),
      pending: new Map(),
    };
    sessionRef.current = session;
    store.setUpdateKey(createConfigMapWriter(store, session, () => cfDataRef.current));
    return () => {
      session.disposed = true;
      session.pending.forEach((write) =>
        [...write.inFlightWaiters, ...write.queuedWaiters].forEach(({ resolve }) => resolve()),
      );
      session.pending.clear();
      if (sessionRef.current === session) {
        sessionRef.current = null;
      }
    };
  }, [enabled, isLocalStorage, userUid, store]);

  // Mirror the watched ConfigMap into the store and handle creation / fallback.
  useEffect(() => {
    if (!enabled || isLocalStorage || !userUid) {
      return;
    }
    if (
      // Expected load error (404 Not found) for kubeadmin or other admins,
      // who have access to the complete openshift-console-user-settings namespace.
      cfLoadError?.response?.status === 404 ||
      // Expected load error (403 Forbidden) for all other (restricted) users,
      // which have no access to non-existing ConfigMaps in
      // openshift-console-user-settings namespace.
      cfLoadError?.response?.status === 403 ||
      (!cfData && cfLoaded)
    ) {
      if (!creatingRef.current) {
        creatingRef.current = true;
        (async () => {
          try {
            await createConfigMap();
            // The watch will deliver the newly created (empty) ConfigMap.
          } catch (err) {
            console.error('Could not create ConfigMap for user settings:', err);
            setFallbackLocalStorage(true);
          } finally {
            creatingRef.current = false;
          }
        })();
      }
    } else if (cfData && cfLoaded) {
      // Set by the session effect above, which runs first.
      const session = sessionRef.current;
      if (!session || !isSessionConfigMap(cfData, session)) {
        return;
      }
      const data = mergeWatchedConfigMap(session, cfData);
      if (data) {
        mirroredUserUidRef.current = userUid;
        store.setSnapshot({ data, loaded: true, isLocalStorage: false });
      }
    }
  }, [
    enabled,
    isLocalStorage,
    userUid,
    cfData,
    cfLoaded,
    cfLoadError,
    store,
    setFallbackLocalStorage,
  ]);
};

/**
 * Runs a single watch (or localStorage sync) that feeds the given store.
 *
 * Used by {@link UserPreferenceProvider} to power the shared store consumed by
 * {@link useUserPreference}.
 *
 * Composes the user identity with the two mutually-exclusive storage backends;
 * only the backend matching `identity.isLocalStorage` does any work.
 */
const useUserSettingsSync = (store: MutableUserSettingsStore, enabled: boolean): void => {
  const identity = useUserSettingsIdentity();
  useLocalStorageBackend(store, enabled, identity);
  useConfigMapBackend(store, enabled, identity);
};

export const UserPreferenceProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const store = useMemo(() => createUserSettingsStore(), []);
  useUserSettingsSync(store, true);
  return <UserPreferenceContext.Provider value={store}>{children}</UserPreferenceContext.Provider>;
};
