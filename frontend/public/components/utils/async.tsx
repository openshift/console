import type { ComponentType, ComponentProps, FC } from 'react';
import { lazy, Suspense, useRef } from 'react';
import { ErrorBoundaryPage } from '@console/shared/src/components/error/fallbacks/ErrorBoundaryPage';
import { LoadingBox } from './status-box';

/** A function that lazily loads a component. */
export type LazyLoader<C extends ComponentType> = () => Promise<C>;

export type AsyncComponentProps<C extends ComponentType> = Pick<
  ComponentProps<typeof LoadingBox>,
  'blame'
> & {
  /** The lazy loader function to load the component. Note that this is only called once on mount. */
  loader: LazyLoader<C>;
  /** Optional loading component to show while the component is being loaded. */
  LoadingComponent?: ComponentType<Partial<Pick<ComponentProps<typeof LoadingBox>, 'blame'>>>;
} & ComponentProps<C>;

/** A loader function that wraps another loader, attaching the wrapped loader
 * as the non-enumerable `__wrappedLoader` property. */
type FallbackWrapperLoader = LazyLoader<ComponentType<unknown>> & {
  __wrappedLoader: LazyLoader<ComponentType<unknown>>;
};

/** Fallback wrappers around other loaders share their source code, so two
 * wrappers can only be distinguished by identity. */
const isFallbackWrapperLoader = (loader?: LazyLoader<ComponentType<unknown>>): boolean =>
  !!loader && Object.prototype.hasOwnProperty.call(loader, '__wrappedLoader');

/** Comparing two loader functions by identity or (as a fallback for inline
 * closures recreated each render) by name and source code. */
const sameLoader = (
  a?: LazyLoader<ComponentType<unknown>>,
  b?: LazyLoader<ComponentType<unknown>>,
) =>
  a === b ||
  // Fallback wrappers of the same underlying loader are interchangeable
  (isFallbackWrapperLoader(a) &&
    isFallbackWrapperLoader(b) &&
    (a as FallbackWrapperLoader).__wrappedLoader ===
      (b as FallbackWrapperLoader).__wrappedLoader) ||
  (a?.name === b?.name &&
    (a || 'a').toString() === (b || 'b').toString() &&
    // A closure's source does not capture its bound values, so identical source
    // is only conclusive when neither loader wraps another loader.
    !isFallbackWrapperLoader(a) &&
    !isFallbackWrapperLoader(b));

/** Maximum number of retries for loading a component. */
const MAX_RETRIES = 25;

/**
 * Wraps a loader function with retry logic using exponential backoff.
 *
 * If the loader fails, it will retry up to {@link MAX_RETRIES} times with
 * increasing delays.
 */
const withRetry =
  <C extends ComponentType>(loader: LazyLoader<C>): LazyLoader<C> =>
  async () => {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        // eslint-disable-next-line no-await-in-loop
        return await loader(); // Attempt to load component
      } catch (error) {
        lastError = error;

        // Wait with exponential backoff before retrying (capped at 30s)
        if (attempt < MAX_RETRIES) {
          const delay = Math.min(100 * 2 ** attempt, 30000);
          // eslint-disable-next-line no-await-in-loop
          await new Promise((resolve) => {
            setTimeout(resolve, delay);
          });
        }
      }
    }
    throw lastError;
  };

/**
 * Load a component asynchronously with a loading state.
 */
export const AsyncComponent = <C extends ComponentType>({
  loader,
  LoadingComponent = LoadingBox,
  blame,
  ...props
}: AsyncComponentProps<C>): ReturnType<FC> => {
  // Typically import loader strings are of the form "() => import('./path/to/Component').then(c => c.Component)"
  // So we extract "Component" from the end of the string for easier identification.
  // Fallback wrappers hide the wrapped loader's source, so unwrap first.
  const blameSource = isFallbackWrapperLoader(loader)
    ? (loader as unknown as FallbackWrapperLoader).__wrappedLoader
    : loader;
  const resolvedBlame =
    blame ?? String(blameSource).split('.').pop().replaceAll(')', '') ?? 'AsyncComponent';
  /**
   * Use refs to make the loader referentially stable. Only rerender
   * when the loader actually changes according to {@link sameLoader}.
   *
   * This prevents infinite rerenders when inline loader functions are used.
   */
  const loaderRef = useRef<LazyLoader<C> | null>(null);
  const lazyComponentRef = useRef<ReturnType<typeof lazy> | null>(null);

  // eslint-disable-next-line react-hooks-js/refs -- Synchronous lazy component initialization requires render-time ref access for custom loader comparison
  if (!sameLoader(loaderRef.current, loader)) {
    loaderRef.current = loader; // eslint-disable-line react-hooks-js/refs -- tracks current loader for comparison on next render
    // eslint-disable-next-line react-hooks-js/refs -- creates the lazy component synchronously when the loader changes, matching the loaderRef write above
    lazyComponentRef.current = lazy(() =>
      withRetry(loader)().then((module) => ({ default: module })),
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion, react-hooks-js/refs -- reads synchronously initialized lazy component
  const LazyComponent = lazyComponentRef.current!;

  /*
   * It's a bit tricky to get TypeScript to understand that props is compatible, while
   * retaining type checking for the rest of AsyncComponentProps.
   *
   * Thus, we keep full type checking for AsyncComponentProps at the cost of this any cast.
   */
  return (
    <ErrorBoundaryPage>
      <Suspense fallback={<LoadingComponent blame={resolvedBlame} />}>
        <LazyComponent {...(props as any)} />
      </Suspense>
    </ErrorBoundaryPage>
  );
};
