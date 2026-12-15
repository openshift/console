import { screen } from '@testing-library/react';
import type {
  ResourceDetailsPage as ResourceDetailsPageExt,
  ResourceListPage as ResourceListPageExt,
} from '@console/dynamic-plugin-sdk/src/extensions/pages';
import type { LoadedExtension } from '@console/dynamic-plugin-sdk/src/types';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import { ResourceDetailsPage, ResourceListPage } from '../resource-list';

const mockExtensionList: LoadedExtension<ResourceListPageExt | ResourceDetailsPageExt>[] = [];
jest.mock('@console/plugin-sdk/src/api/useExtensions', () => ({
  useExtensions: (predicate: (e: never) => boolean) => mockExtensionList.filter(predicate),
}));

jest.mock('@console/plugin-sdk/src/utils/allowed-plugins', () => ({
  dynamicPluginNames: ['remote-plugin'],
}));

// Captures the loader that resource-list hands to AsyncComponent so the spec
// can assert which loaders get wrapped in the default page fallback
const mockAsyncComponentProps: { loader: unknown }[] = [];
jest.mock('../utils/async', () => ({
  ...jest.requireActual('../utils/async'),
  AsyncComponent: (props: { loader: unknown }) => {
    mockAsyncComponentProps.push(props);
    return <div data-test="async-component" />;
  },
}));

// A model without a Console-bundled list page, so the plugin page wins the
// baseListPages lookup and exercises the dynamic-vs-bundled gate
const WidgetModel = {
  kind: 'Widget',
  apiGroup: 'console.example.com',
  apiVersion: 'v1',
  plural: 'widgets',
  namespaced: true,
  label: 'Widget',
  labelPlural: 'Widgets',
} as any;

const makeListPageExtension = (
  pluginName: string,
  loader: () => Promise<unknown>,
): LoadedExtension<ResourceListPageExt> =>
  ({
    type: 'console.page/resource/list',
    pluginName,
    uid: `ext-${pluginName}`,
    properties: {
      model: { group: 'console.example.com', version: 'v1', kind: 'Widget' },
      component: loader,
    },
  }) as LoadedExtension<ResourceListPageExt>;

const makeDetailsPageExtension = (
  pluginName: string,
  loader: () => Promise<unknown>,
): LoadedExtension<ResourceDetailsPageExt> =>
  ({
    type: 'console.page/resource/details',
    pluginName,
    uid: `ext-details-${pluginName}`,
    properties: {
      model: { group: 'console.example.com', version: 'v1', kind: 'Widget' },
      component: loader,
    },
  }) as LoadedExtension<ResourceDetailsPageExt>;

const widgetInitialState = {
  k8s: {
    RESOURCES: {
      models: { 'console.example.com~v1~Widget': WidgetModel },
      loaded: true,
      inFlight: false,
    },
  },
} as any;

const renderWidgetsListPage = () =>
  renderWithProviders(<ResourceListPage plural="console.example.com~v1~Widget" />, {
    initialState: widgetInitialState,
  });

const renderWidgetDetailsPage = () =>
  renderWithProviders(
    <ResourceDetailsPage plural="console.example.com~v1~Widget" name="my-widget" />,
    { initialState: widgetInitialState },
  );

const isFallbackWrapper = (loader: unknown): loader is { __wrappedLoader: unknown } =>
  !!loader && Object.prototype.hasOwnProperty.call(loader, '__wrappedLoader');

describe('resource-list page loader selection', () => {
  beforeEach(() => {
    mockExtensionList.length = 0;
    mockAsyncComponentProps.length = 0;
  });

  it('wraps remote plugin page loaders in the default page fallback', () => {
    const remoteLoader = () => Promise.reject(new Error('chunk failed'));
    mockExtensionList.push(makeListPageExtension('remote-plugin', remoteLoader));

    renderWidgetsListPage();

    expect(screen.getByTestId('async-component')).toBeInTheDocument();
    const { loader } = mockAsyncComponentProps[mockAsyncComponentProps.length - 1];
    // Only the fallback wrapper distinguishes dynamic plugin loaders: their
    // chunks may be permanently gone, so they must not retry with backoff
    expect(isFallbackWrapper(loader)).toBe(true);
    expect((loader as { __wrappedLoader: unknown }).__wrappedLoader).toBe(remoteLoader);
  });

  it('passes bundled page loaders to AsyncComponent unwrapped', () => {
    const bundledLoader = () => Promise.resolve(() => null);
    mockExtensionList.push(makeListPageExtension('@console/internal-plugin', bundledLoader));

    renderWidgetsListPage();

    expect(screen.getByTestId('async-component')).toBeInTheDocument();
    const { loader } = mockAsyncComponentProps[mockAsyncComponentProps.length - 1];
    // Console-bundled chunk failures are transient (e.g. stale chunk after an
    // upgrade) and must keep AsyncComponent's retry behavior
    expect(isFallbackWrapper(loader)).toBe(false);
    expect(loader).toBe(bundledLoader);
  });

  it('wraps remote plugin details page loaders in the default page fallback', () => {
    const remoteLoader = () => Promise.reject(new Error('chunk failed'));
    mockExtensionList.push(makeDetailsPageExtension('remote-plugin', remoteLoader));

    renderWidgetDetailsPage();

    expect(screen.getByTestId('async-component')).toBeInTheDocument();
    const { loader } = mockAsyncComponentProps[mockAsyncComponentProps.length - 1];
    expect(isFallbackWrapper(loader)).toBe(true);
    expect((loader as { __wrappedLoader: unknown }).__wrappedLoader).toBe(remoteLoader);
  });

  it('passes bundled details page loaders to AsyncComponent unwrapped', () => {
    const bundledLoader = () => Promise.resolve(() => null);
    mockExtensionList.push(makeDetailsPageExtension('@console/internal-plugin', bundledLoader));

    renderWidgetDetailsPage();

    expect(screen.getByTestId('async-component')).toBeInTheDocument();
    const { loader } = mockAsyncComponentProps[mockAsyncComponentProps.length - 1];
    expect(isFallbackWrapper(loader)).toBe(false);
    expect(loader).toBe(bundledLoader);
  });
});
