import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { withDefaultPageFallback } from '../resource-list';
import { AsyncComponent, type LazyLoader } from '../utils/async';

const JobPage = () => <div data-test="job-page">job</div>;
const CronJobPage = () => <div data-test="cronjob-page">cronjob</div>;
const FallbackPage = () => <div data-test="fallback-page">fallback</div>;

const jobLoader: LazyLoader<typeof JobPage> = () => Promise.resolve(JobPage);
const cronJobLoader: LazyLoader<typeof CronJobPage> = () => Promise.resolve(CronJobPage);

describe('AsyncComponent loader switching', () => {
  it('switches components when a fallback-wrapped loader changes', async () => {
    const { rerender } = render(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(jobLoader, FallbackPage as any, 'jobs') as any}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();

    // Both wrappers share their source code; only identity distinguishes them.
    rerender(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(cronJobLoader, FallbackPage as any, 'cronjobs') as any}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('cronjob-page')).toBeInTheDocument();
  });

  it('does not remount when passed the same fallback-wrapped loader', async () => {
    let loaderCalls = 0;
    const loader: LazyLoader<typeof JobPage> = () => {
      loaderCalls += 1;
      return Promise.resolve(JobPage);
    };
    const wrapped = withDefaultPageFallback(loader, FallbackPage as any, 'jobs');
    const { rerender } = render(
      <MemoryRouter>
        <AsyncComponent loader={wrapped as any} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    expect(loaderCalls).toBe(1);

    rerender(
      <MemoryRouter>
        <AsyncComponent loader={wrapped as any} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    // A remount would create a new lazy() instance and call the loader again
    expect(loaderCalls).toBe(1);
  });

  it('does not remount when passed distinct inline loaders with identical source', async () => {
    // resource-list recreates its default page loader inline on every render;
    // only the identical source code tells AsyncComponent they are the same
    let loaderCalls = 0;
    const makeInlineLoader = (): LazyLoader<typeof JobPage> => () => {
      loaderCalls += 1;
      return Promise.resolve(JobPage);
    };
    const { rerender } = render(
      <MemoryRouter>
        <AsyncComponent loader={makeInlineLoader() as any} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    expect(loaderCalls).toBe(1);

    rerender(
      <MemoryRouter>
        <AsyncComponent loader={makeInlineLoader() as any} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    // An identity-only comparison would recreate lazy() and call the loader again
    expect(loaderCalls).toBe(1);
  });

  it('does not remount when a new wrapper wraps the same underlying loader', async () => {
    // resource-list recreates the fallback wrapper whenever the extensions
    // array changes identity (e.g. i18n events); the underlying plugin loader
    // is unchanged, so the page must not remount
    let loaderCalls = 0;
    const loader: LazyLoader<typeof JobPage> = () => {
      loaderCalls += 1;
      return Promise.resolve(JobPage);
    };
    const { rerender } = render(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(loader, FallbackPage as any, 'jobs') as any}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    expect(loaderCalls).toBe(1);

    rerender(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(loader, FallbackPage as any, 'jobs') as any}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('job-page')).toBeInTheDocument();
    expect(loaderCalls).toBe(1);
  });

  it('derives the blame label from the wrapped loader', async () => {
    // The fallback wrapper's own source would produce a garbage blame label
    const neverResolving: LazyLoader<typeof JobPage> = () => new Promise(() => {});
    const BlameProbe = ({ blame }: { blame?: string }) => (
      <div data-test="blame-probe">{blame}</div>
    );
    render(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(neverResolving, FallbackPage as any, 'jobs') as any}
          LoadingComponent={BlameProbe as any}
        />
      </MemoryRouter>,
    );
    const blame = screen.getByTestId('blame-probe').textContent;
    expect(blame).toBe(String(neverResolving).split('.').pop().replaceAll(')', ''));
  });

  it('falls back when the wrapped loader rejects', async () => {
    const failingLoader: LazyLoader<any> = () => Promise.reject(new Error('chunk failed'));
    render(
      <MemoryRouter>
        <AsyncComponent
          loader={withDefaultPageFallback(failingLoader, FallbackPage as any, 'jobs') as any}
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('fallback-page')).toBeInTheDocument();
  });
});
