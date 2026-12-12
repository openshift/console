import { initConsolePlugins } from '../plugin-init';
import { installReactCompatShim } from '../plugin-react-compat';
import { initSharedScope } from '../plugin-shared-modules';

jest.mock('../plugin-react-compat', () => ({
  installReactCompatShim: jest.fn(),
}));
jest.mock('../plugin-shared-modules', () => ({
  initSharedScope: jest.fn(() => Promise.resolve()),
  getSharedScope: jest.fn(() => ({})),
  monkeyPatchSharedScope: jest.fn(),
}));
jest.mock('@console/plugin-sdk/src/utils/allowed-plugins', () => ({
  dynamicPluginNames: ['test-plugin'],
}));

const callOrder: string[] = [];

describe('initConsolePlugins', () => {
  beforeEach(() => {
    callOrder.length = 0;
  });

  it('installs the React compat shim before loading dynamic plugins', async () => {
    (installReactCompatShim as jest.Mock).mockImplementation(() => callOrder.push('shim'));
    (initSharedScope as jest.Mock).mockImplementation(() => Promise.resolve());
    (window as { SERVER_FLAGS?: unknown }).SERVER_FLAGS = { basePath: '/' };
    const loadPlugin = jest.fn(() => {
      callOrder.push('loadPlugin');
      return Promise.resolve();
    });
    const pluginStore = {
      loadPlugin,
      getPluginInfo: () => [],
    } as never;

    initConsolePlugins(pluginStore as never);
    // Flush the initSharedScope promise chain
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    // If the shim were installed after plugin loading starts, remote plugin
    // scripts would push their chunks before the rewriter is in place
    expect(callOrder).toEqual(['shim', 'loadPlugin']);
  });
});
