import { HttpError } from '@console/dynamic-plugin-sdk/src/utils/error/http-error';

jest.mock('@console/shared/src/utils/console-fetch', () => ({ coFetch: jest.fn() }));
jest.mock('@console/shared/src/utils/validate-status', () => ({
  setAuthHandlerProvider: jest.fn(),
}));
jest.mock('../../components/utils/link', () => ({ stripBasePath: (path: string) => path }));

describe('authSvc.logout', () => {
  const originalKubeAdminLogoutURL = window.SERVER_FLAGS.kubeAdminLogoutURL;
  const originalLoginSuccessURL = window.SERVER_FLAGS.loginSuccessURL;

  afterEach(() => {
    window.SERVER_FLAGS.kubeAdminLogoutURL = originalKubeAdminLogoutURL;
    window.SERVER_FLAGS.loginSuccessURL = originalLoginSuccessURL;
    jest.restoreAllMocks();
    document.querySelectorAll('form').forEach((form) => form.remove());
  });

  it.each([
    { name: 'kubeadmin on HTTP 500', isKubeAdmin: true, status: 500, oauthLogout: true },
    { name: 'other users on HTTP 500', isKubeAdmin: false, status: 500, oauthLogout: false },
    { name: 'kubeadmin on HTTP 403', isKubeAdmin: true, status: 403, oauthLogout: false },
    { name: 'kubeadmin on network failure', isKubeAdmin: true, status: 0, oauthLogout: false },
    { name: 'kubeadmin on success', isKubeAdmin: true, status: 204, oauthLogout: true },
  ])('preserves logout behavior for $name', async ({ isKubeAdmin, status, oauthLogout }) => {
    jest.resetModules();
    window.SERVER_FLAGS.kubeAdminLogoutURL = 'http://oauth.example.com/logout';
    window.SERVER_FLAGS.loginSuccessURL = 'http://localhost/';
    const { coFetch: fetchMock } = await import('@console/shared/src/utils/console-fetch');
    if (status === 204) {
      jest.mocked(fetchMock).mockResolvedValue(new Response(null, { status }));
    } else {
      jest
        .mocked(fetchMock)
        .mockRejectedValue(status ? HttpError.fromCode(status) : new Error('Network failure'));
    }
    const { authSvc } = await import('../auth');
    const submit = jest.spyOn(HTMLFormElement.prototype, 'submit');
    const redirect = jest.spyOn(authSvc, 'logoutRedirect');
    const completed = new Promise<void>((resolve) => {
      submit.mockImplementation(() => resolve());
      redirect.mockImplementation(() => resolve());
    });

    authSvc.logout('', isKubeAdmin);
    await completed;

    expect(fetchMock).toHaveBeenCalledWith(window.SERVER_FLAGS.logoutURL, { method: 'POST' });
    expect(submit).toHaveBeenCalledTimes(oauthLogout ? 1 : 0);
    expect(redirect.mock.calls).toEqual(oauthLogout ? [] : [['']]);
    const form = document.querySelector('form');
    expect(form?.action).toBe(oauthLogout ? window.SERVER_FLAGS.kubeAdminLogoutURL : undefined);
    expect(form?.method).toBe(oauthLogout ? 'post' : undefined);
    expect(form?.querySelector<HTMLInputElement>('input[name="then"]')?.value).toBe(
      oauthLogout ? window.SERVER_FLAGS.loginSuccessURL : undefined,
    );
  });
});
