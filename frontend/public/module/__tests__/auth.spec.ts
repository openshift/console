import type { authSvc as AuthSvcType } from '../auth';

const mockCoFetch = jest.fn();
jest.mock('@console/shared/src/utils/console-fetch', () => ({
  coFetch: (...args: unknown[]) => mockCoFetch(...args),
}));

jest.mock('@console/shared/src/utils/validate-status', () => ({
  setAuthHandlerProvider: jest.fn(),
}));

jest.mock('../../components/utils/link', () => ({
  stripBasePath: (path: string) => path,
}));

const OAUTH_LOGOUT_URL = 'https://oauth-openshift.apps.example.com/logout';

(window as unknown as Record<string, unknown>).SERVER_FLAGS = {
  kubeAdminLogoutURL: OAUTH_LOGOUT_URL,
  loginErrorURL: '/auth/error',
  loginSuccessURL: '/',
  loginURL: '/auth/login',
  logoutRedirect: '',
  logoutURL: '/api/console/logout',
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { authSvc } = require('../auth') as { authSvc: typeof AuthSvcType };

describe('authSvc.logoutKubeAdmin', () => {
  let mockSubmit: jest.Mock;
  let appendedForm: HTMLFormElement | null;

  beforeEach(() => {
    mockSubmit = jest.fn();
    appendedForm = null;

    jest.spyOn(document.body, 'appendChild').mockImplementation((node: Node) => {
      appendedForm = node as HTMLFormElement;
      return node;
    });

    jest.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (
      this: HTMLFormElement,
    ) {
      mockSubmit(this);
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should POST to the kubeAdminLogoutURL', () => {
    authSvc.logoutKubeAdmin();

    expect(appendedForm).not.toBeNull();
    expect(appendedForm?.action).toContain(OAUTH_LOGOUT_URL);
    expect(appendedForm?.method.toUpperCase()).toBe('POST');
  });

  it('should send an absolute URL in the then parameter, not a relative path', () => {
    authSvc.logoutKubeAdmin();

    const thenInput = appendedForm?.querySelector('input[name="then"]') as HTMLInputElement | null;
    expect(thenInput).not.toBeNull();
    // Must be absolute URL (with origin), not just "/"
    expect(thenInput?.value).toMatch(/^https?:\/\//);
    expect(thenInput?.value).toBe(`${window.location.origin}/auth/login`);
  });

  it('should not send a relative path as the then parameter', () => {
    authSvc.logoutKubeAdmin();

    const thenInput = appendedForm?.querySelector('input[name="then"]') as HTMLInputElement | null;
    expect(thenInput?.value).not.toBe('/auth/login');
  });

  it('should submit the form', () => {
    authSvc.logoutKubeAdmin();
    expect(mockSubmit).toHaveBeenCalled();
  });
});
