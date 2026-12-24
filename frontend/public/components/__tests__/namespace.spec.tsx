import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useOverlay } from '@console/dynamic-plugin-sdk/src/app/modal-support/useOverlay';
import { useK8sWatchResource } from '@console/internal/components/utils/k8s-watch-hook';
import {
  renderHookWithProviders,
  renderWithProviders,
} from '@console/shared/src/test-utils/unit-test-utils';
import { coFetchJSON } from '@console/shared/src/utils/console-fetch';
import {
  PullSecret,
  ProjectLink,
  TENANCY_METRICS_MAX_CONCURRENT_REQUESTS,
  fetchNamespaceTenancyMetrics,
  useNamespaceMetricsPoll,
} from '../namespace';
import { testNamespace } from './data/k8sResourcesMocks';

jest.mock('../graphs/consts', () => ({
  ...jest.requireActual('../graphs/consts'),
  PROMETHEUS_TENANCY_BASE_PATH: '/api/prometheus-tenancy',
}));

jest.mock('@console/shared/src/utils/console-fetch', () => ({
  ...jest.requireActual('@console/shared/src/utils/console-fetch'),
  coFetchJSON: jest.fn(),
}));

const coFetchJSONMock = jest.mocked(coFetchJSON);

const metricResponse = (value: string) => ({ data: { result: [{ value: [0, value] }] } });

// Resolves when the test calls the returned resolver, rejects when the request is aborted.
const deferredFetch = () => {
  const pending: (() => void)[] = [];
  coFetchJSONMock.mockImplementation(
    (_url, _method, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
        pending.push(() => resolve(metricResponse('1')));
      }),
  );
  return pending;
};

jest.mock('@console/internal/components/utils/k8s-watch-hook', () => ({
  useK8sWatchResource: jest.fn(),
}));

const mockSetActiveNamespace = jest.fn();
jest.mock('@console/shared/src/hooks/useActiveNamespace', () => ({
  ...jest.requireActual('@console/shared/src/hooks/useActiveNamespace'),
  useActiveNamespace: jest.fn(() => ['default', mockSetActiveNamespace]),
}));

jest.mock('@console/dynamic-plugin-sdk/src/app/modal-support/useOverlay', () => ({
  useOverlay: jest.fn(),
}));

const useK8sWatchResourceMock = useK8sWatchResource as jest.Mock;
const launchModalMock = jest.fn();
const useOverlayMock = useOverlay as jest.Mock;

describe('PullSecret', () => {
  beforeEach(() => {
    useOverlayMock.mockReturnValue(launchModalMock);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows loading until the service account is available', () => {
    useK8sWatchResourceMock.mockReturnValue([undefined, false, undefined]);
    const { rerender } = renderWithProviders(<PullSecret namespace={testNamespace} />);

    expect(screen.getByRole('progressbar', { name: /contents/i })).toBeVisible();

    useK8sWatchResourceMock.mockReturnValue([{ imagePullSecrets: [] }, true, undefined]);
    rerender(<PullSecret namespace={testNamespace} />);

    expect(screen.getByRole('button', { name: 'Not configured' })).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('opens configuration when the service account has no pull secrets', async () => {
    useK8sWatchResourceMock.mockReturnValue([{}, true, undefined]);
    const user = userEvent.setup();
    renderWithProviders(<PullSecret namespace={testNamespace} />);

    await user.click(screen.getByRole('button', { name: 'Not configured' }));

    expect(launchModalMock).toHaveBeenCalledTimes(1);
  });

  it('keeps displayed pull secrets in sync with service account updates', () => {
    useK8sWatchResourceMock.mockReturnValue([{}, true, undefined]);
    const { rerender } = renderWithProviders(
      <PullSecret namespace={testNamespace} canViewSecrets />,
    );

    expect(screen.getByRole('button', { name: 'Not configured' })).toBeVisible();

    useK8sWatchResourceMock.mockReturnValue([
      { imagePullSecrets: [{ name: 'registry-secret' }] },
      true,
      undefined,
    ]);
    rerender(<PullSecret namespace={testNamespace} canViewSecrets />);

    expect(screen.getByRole('link', { name: 'registry-secret' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Not configured' })).not.toBeInTheDocument();

    useK8sWatchResourceMock.mockReturnValue([{ imagePullSecrets: [] }, true, undefined]);
    rerender(<PullSecret namespace={testNamespace} canViewSecrets />);

    expect(screen.queryByRole('link', { name: 'registry-secret' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not configured' })).toBeVisible();
  });

  it('shows an error when the service account watch fails', () => {
    useK8sWatchResourceMock.mockReturnValue([undefined, false, new Error('Forbidden')]);
    renderWithProviders(<PullSecret namespace={testNamespace} />);

    expect(screen.getByText('Error loading default pull Secrets')).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not configured' })).not.toBeInTheDocument();
  });
});

describe('fetchNamespaceTenancyMetrics', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns memory and cpu per namespace', async () => {
    coFetchJSONMock.mockImplementation((url: string) =>
      Promise.resolve(metricResponse(url.includes('memory') ? '100' : '0.5')),
    );

    const result = await fetchNamespaceTenancyMetrics(
      ['ns-a', 'ns-b'],
      new AbortController().signal,
    );

    expect(result).toEqual({
      memory: { 'ns-a': 100, 'ns-b': 100 },
      cpu: { 'ns-a': 0.5, 'ns-b': 0.5 },
    });
  });

  it('never has more than the max number of requests in flight', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    coFetchJSONMock.mockImplementation(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      inFlight--;
      return metricResponse('1');
    });
    const namespaces = Array.from({ length: 50 }, (_v, i) => `ns-${i}`);

    const result = await fetchNamespaceTenancyMetrics(namespaces, new AbortController().signal);

    expect(coFetchJSONMock).toHaveBeenCalledTimes(100);
    expect(maxInFlight).toBe(TENANCY_METRICS_MAX_CONCURRENT_REQUESTS);
    expect(Object.keys(result.memory)).toHaveLength(50);
  });

  it('passes the abort signal and stops issuing requests once aborted', async () => {
    const pending = deferredFetch();
    const controller = new AbortController();
    const namespaces = Array.from({ length: 50 }, (_v, i) => `ns-${i}`);

    const promise = fetchNamespaceTenancyMetrics(namespaces, controller.signal);
    controller.abort();
    await promise;

    expect(pending).toHaveLength(TENANCY_METRICS_MAX_CONCURRENT_REQUESTS);
    expect(coFetchJSONMock).toHaveBeenCalledTimes(TENANCY_METRICS_MAX_CONCURRENT_REQUESTS);
    expect(coFetchJSONMock.mock.calls[0][2].signal).toBe(controller.signal);
  });
});

describe('useNamespaceMetricsPoll', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('aborts in-flight tenancy requests on unmount', () => {
    deferredFetch();
    const { unmount } = renderHookWithProviders(() =>
      useNamespaceMetricsPoll(true, false, ['ns-a', 'ns-b']),
    );
    const { signal } = coFetchJSONMock.mock.calls[0][2];

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it('does not refetch when a watch update keeps the same namespaces in any order', async () => {
    deferredFetch();
    const { rerender } = renderHookWithProviders(
      ({ namespaces }) => useNamespaceMetricsPoll(true, false, namespaces),
      { initialProps: { namespaces: ['ns-a', 'ns-b'] } },
    );
    await waitFor(() => expect(coFetchJSONMock).toHaveBeenCalledTimes(4));

    rerender({ namespaces: ['ns-b', 'ns-a'] });

    expect(coFetchJSONMock).toHaveBeenCalledTimes(4);
    expect(coFetchJSONMock.mock.calls[0][2].signal.aborted).toBe(false);
  });

  it('restarts and aborts the previous batch when namespaces change', async () => {
    deferredFetch();
    const { rerender } = renderHookWithProviders(
      ({ namespaces }) => useNamespaceMetricsPoll(true, false, namespaces),
      { initialProps: { namespaces: ['ns-a'] } },
    );
    const firstSignal = coFetchJSONMock.mock.calls[0][2].signal;

    rerender({ namespaces: ['ns-a', 'ns-b'] });

    expect(firstSignal.aborted).toBe(true);
    await waitFor(() => expect(coFetchJSONMock).toHaveBeenCalledTimes(6));
  });
});

// Regression test: ProjectLink must update the active namespace via useActiveNamespace
// so that pages like API Explorer (which read activeNamespace from Redux) reflect the
// namespace selected on the Projects list page.
describe('ProjectLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls setActiveNamespace when a project link is clicked', async () => {
    const project = {
      metadata: { name: 'my-project', uid: 'test-uid' },
    };
    const user = userEvent.setup();

    renderWithProviders(<ProjectLink project={project} />);

    const link = screen.getByRole('link', { name: 'my-project' });
    await user.click(link);

    expect(mockSetActiveNamespace).toHaveBeenCalledWith('my-project');
  });

  it('does not call setActiveNamespace on modified click (Ctrl+Click)', async () => {
    const project = {
      metadata: { name: 'my-project', uid: 'test-uid' },
    };
    const user = userEvent.setup();

    renderWithProviders(<ProjectLink project={project} />);

    const link = screen.getByRole('link', { name: 'my-project' });
    await user.keyboard('{Control>}');
    await user.click(link);
    await user.keyboard('{/Control}');

    expect(mockSetActiveNamespace).not.toHaveBeenCalled();
  });
});
