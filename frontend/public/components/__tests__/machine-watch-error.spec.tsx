import { screen } from '@testing-library/react';
import { NoModelError } from '@console/dynamic-plugin-sdk/src/utils/k8s/hooks/k8s-watcher';
import { ALL_NAMESPACES_KEY } from '@console/shared/src/constants/common';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import {
  ClusterAPIWatchAlert,
  getClusterAPIWatchError,
  getCombinedMachineListState,
  getMachineCreateNamespace,
  getMachinePageWatchState,
  isClusterAPIForbiddenError,
  isClusterAPINotInstalledError,
  MACHINE_API_DEFAULT_NAMESPACE,
  PartialMachineWatchAlertBanner,
} from '../machine';

const httpError = (status: number, message = `HTTP ${status}`) =>
  Object.assign(new Error(message), { response: { status } });

describe('Cluster API watch error helpers', () => {
  describe('isClusterAPINotInstalledError', () => {
    it('is true for NoModelError and 404', () => {
      expect(isClusterAPINotInstalledError(new NoModelError())).toBe(true);
      expect(isClusterAPINotInstalledError(httpError(404))).toBe(true);
    });

    it('is false for 403, other errors, and empty', () => {
      expect(isClusterAPINotInstalledError(httpError(403))).toBe(false);
      expect(isClusterAPINotInstalledError(httpError(500))).toBe(false);
      expect(isClusterAPINotInstalledError(undefined)).toBe(false);
    });
  });

  describe('isClusterAPIForbiddenError', () => {
    it('is true only for 403', () => {
      expect(isClusterAPIForbiddenError(httpError(403))).toBe(true);
      expect(isClusterAPIForbiddenError(httpError(404))).toBe(false);
      expect(isClusterAPIForbiddenError(new NoModelError())).toBe(false);
      expect(isClusterAPIForbiddenError(undefined)).toBe(false);
    });
  });

  describe('getClusterAPIWatchError', () => {
    it('suppresses missing-model, 404, and 403 so StatusBox will not AccessDenied-hide MAPI', () => {
      expect(getClusterAPIWatchError(undefined)).toBeUndefined();
      expect(getClusterAPIWatchError(new NoModelError())).toBeUndefined();
      expect(getClusterAPIWatchError(httpError(404))).toBeUndefined();
      expect(getClusterAPIWatchError(httpError(403))).toBeUndefined();
    });

    it('passes through other Cluster API errors', () => {
      const err = httpError(500, 'boom');
      expect(getClusterAPIWatchError(err)).toBe(err);
    });
  });

  describe('getMachineCreateNamespace', () => {
    it('uses openshift-machine-api for All namespaces / empty', () => {
      expect(getMachineCreateNamespace(undefined)).toBe(MACHINE_API_DEFAULT_NAMESPACE);
      expect(getMachineCreateNamespace('')).toBe(MACHINE_API_DEFAULT_NAMESPACE);
      expect(getMachineCreateNamespace(ALL_NAMESPACES_KEY)).toBe(MACHINE_API_DEFAULT_NAMESPACE);
    });

    it('preserves an explicit namespace', () => {
      expect(getMachineCreateNamespace('openshift-machine-api')).toBe('openshift-machine-api');
      expect(getMachineCreateNamespace('my-project')).toBe('my-project');
    });
  });

  describe('getCombinedMachineListState', () => {
    const pending = { loaded: false };
    const ok = { loaded: true };
    const forbidden = { loaded: false, loadError: httpError(403) };
    const failed = { loaded: false, loadError: httpError(500, 'boom') };
    const absent = { loaded: false, loadError: new NoModelError() };

    it('keeps Machine API rows and warns when Cluster API is forbidden', () => {
      expect(getCombinedMachineListState(ok, forbidden)).toEqual({
        loaded: true,
        loadError: undefined,
        alert: { failedAPI: 'cluster', kind: 'forbidden', error: forbidden.loadError },
      });
    });

    it('keeps Cluster API rows and warns when Machine API is forbidden', () => {
      expect(getCombinedMachineListState(forbidden, ok)).toEqual({
        loaded: true,
        loadError: undefined,
        alert: { failedAPI: 'machine', kind: 'forbidden', error: forbidden.loadError },
      });
    });

    it('does not wait on Machine API success when Cluster API already loaded', () => {
      expect(getCombinedMachineListState(pending, ok)).toEqual({
        loaded: true,
        loadError: undefined,
        alert: undefined,
      });
    });

    it('stays silent when Cluster API is not installed', () => {
      expect(getCombinedMachineListState(ok, absent)).toEqual({
        loaded: true,
        loadError: undefined,
        alert: undefined,
      });
    });

    it('uses a page-level error when neither API can supply data', () => {
      expect(getCombinedMachineListState(forbidden, failed)).toEqual({
        loaded: true,
        loadError: forbidden.loadError,
        alert: undefined,
      });
      expect(getCombinedMachineListState(forbidden, absent)).toEqual({
        loaded: true,
        loadError: forbidden.loadError,
        alert: undefined,
      });
    });
  });

  describe('getMachinePageWatchState', () => {
    const pending = { loaded: false };
    const ok = { loaded: true };
    const forbidden = { loaded: false, loadError: httpError(403) };
    const failed = { loaded: false, loadError: httpError(500, 'boom') };

    it('scopes CAPI Machines tab to CAPI watch only (403 is not suppressed)', () => {
      expect(getMachinePageWatchState(true, pending, ok)).toEqual({
        loaded: true,
        loadError: undefined,
      });
      expect(getMachinePageWatchState(true, pending, forbidden)).toEqual({
        loaded: true,
        loadError: forbidden.loadError,
      });
      expect(getMachinePageWatchState(true, failed, ok)).toEqual({
        loaded: true,
        loadError: undefined,
      });
    });

    it('scopes Machine API Machines tab to Machine API watch only', () => {
      expect(getMachinePageWatchState(false, ok, pending)).toEqual({
        loaded: true,
        loadError: undefined,
      });
      expect(getMachinePageWatchState(false, ok, forbidden)).toEqual({
        loaded: true,
        loadError: undefined,
      });
      expect(getMachinePageWatchState(false, forbidden, ok)).toEqual({
        loaded: false,
        loadError: forbidden.loadError,
      });
    });

    it('uses symmetric combined rules when matchClusterAPI is unset', () => {
      expect(getMachinePageWatchState(undefined, ok, forbidden).alert?.failedAPI).toBe('cluster');
      expect(getMachinePageWatchState(undefined, forbidden, ok).alert?.failedAPI).toBe('machine');
      expect(getMachinePageWatchState(undefined, pending, ok)).toEqual({
        loaded: true,
        loadError: undefined,
        alert: undefined,
      });
    });
  });
});

describe('partial watch alert banners', () => {
  it('renders nothing when Cluster API is not installed', () => {
    const { container } = renderWithProviders(<ClusterAPIWatchAlert error={new NoModelError()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a warning when Cluster API list is forbidden', () => {
    renderWithProviders(
      <PartialMachineWatchAlertBanner
        alert={{ failedAPI: 'cluster', kind: 'forbidden', error: httpError(403) }}
      />,
    );
    expect(screen.getByText('Cluster API resources could not be listed')).toBeVisible();
    expect(
      screen.getByText(
        'You do not have permission to list Cluster API resources. Machine API resources are still shown.',
      ),
    ).toBeVisible();
  });

  it('shows a warning when Machine API list is forbidden', () => {
    renderWithProviders(
      <PartialMachineWatchAlertBanner
        alert={{ failedAPI: 'machine', kind: 'forbidden', error: httpError(403) }}
      />,
    );
    expect(screen.getByText('Machine API resources could not be listed')).toBeVisible();
    expect(
      screen.getByText(
        'You do not have permission to list Machine API resources. Cluster API resources are still shown.',
      ),
    ).toBeVisible();
  });

  it('shows a danger alert for other Cluster API failures', () => {
    renderWithProviders(
      <PartialMachineWatchAlertBanner
        alert={{ failedAPI: 'cluster', kind: 'error', error: httpError(500, 'watch failed') }}
      />,
    );
    expect(screen.getByText('Cluster API resources could not be loaded')).toBeVisible();
    expect(screen.getByText('watch failed')).toBeVisible();
  });
});
