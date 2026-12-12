import type { V1Pod } from '@kubernetes/client-node';
import yaml from 'js-yaml';

import type KubernetesClient from '../../../clients/kubernetes-client';
import { test, expect } from '../../../fixtures';
import { DetailsPage } from '../../../pages/details-page';
import { ListPage } from '../../../pages/list-page';
import { YamlEditorPage } from '../../../pages/yaml-editor-page';
import { retryOnModelNotFound } from '../../../utils/retry-model-error';

const CONTAINER_NAME = 'container1';

type DebugPodInfo = {
  name: string;
  podIP: string;
};

interface DebugPodTestContext {
  k8sClient: KubernetesClient;
  detailsPage: DetailsPage;
  listPage: ListPage;
  namespace: string;
  podName: string;
}

const debugPodPrefix = (podName: string) => `${podName}-debug-`;

const crashingPod = (name: string): V1Pod => ({
  apiVersion: 'v1',
  kind: 'Pod',
  metadata: { name },
  spec: {
    securityContext: { runAsNonRoot: true, seccompProfile: { type: 'RuntimeDefault' } },
    containers: [
      {
        name: CONTAINER_NAME,
        image: 'quay.io/fedora/fedora',
        command: ['/bin/sh', '-c', 'exit 1'],
        securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
      },
    ],
    restartPolicy: 'Always',
  },
});

/** Waits for the namespace SCC UID range annotation and the default service account. */
async function waitForPodAdmission(
  k8sClient: KubernetesClient,
  namespace: string,
  timeoutMs = 30_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          const { metadata } = await k8sClient.coreV1Api.readNamespace({ name: namespace });
          if (!metadata?.annotations?.['openshift.io/sa.scc.uid-range']) {
            return 'namespace has no openshift.io/sa.scc.uid-range annotation';
          }
          await k8sClient.coreV1Api.readNamespacedServiceAccount({ name: 'default', namespace });
          return 'ready';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      { timeout: timeoutMs },
    )
    .toBe('ready');
}

async function createCrashingPod(
  k8sClient: KubernetesClient,
  namespace: string,
  podName: string,
): Promise<void> {
  const pod = crashingPod(podName);
  await k8sClient.createPod({ ...pod, metadata: { ...pod.metadata, namespace } });
}

async function waitForPodCrashLoopBackOff(
  k8sClient: KubernetesClient,
  namespace: string,
  podName: string,
  timeoutMs = 120_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          const pods = await k8sClient.getPods(namespace);
          const pod = pods.find((p) => p.metadata?.name === podName);
          return pod?.status?.containerStatuses?.find((c) => c.name === CONTAINER_NAME)?.state
            ?.waiting?.reason;
        } catch {
          return undefined;
        }
      },
      { timeout: timeoutMs },
    )
    .toBe('CrashLoopBackOff');
}

async function waitForDebugPodRunning(
  k8sClient: KubernetesClient,
  namespace: string,
  podName: string,
  timeoutMs = 120_000,
): Promise<DebugPodInfo> {
  let debugPodInfo: DebugPodInfo | undefined;

  await expect
    .poll(
      async () => {
        const pods = await k8sClient.getPods(namespace);
        const debugPod = pods.find(
          (p) =>
            p.metadata?.name?.startsWith(debugPodPrefix(podName)) &&
            !p.metadata.deletionTimestamp &&
            p.status?.phase === 'Running' &&
            p.status.podIP,
        );
        if (!debugPod?.metadata?.name || !debugPod.status?.podIP) {
          return false;
        }
        debugPodInfo = { name: debugPod.metadata.name, podIP: debugPod.status.podIP };
        return true;
      },
      { timeout: timeoutMs },
    )
    .toBe(true);

  if (!debugPodInfo) {
    throw new Error('Debug pod reached Running without a name or IP address');
  }
  return debugPodInfo;
}

async function waitForNoDebugPods(
  k8sClient: KubernetesClient,
  namespace: string,
  podName: string,
  timeoutMs = 60_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const pods = await k8sClient.getPods(namespace);
        return pods.filter((p) => p.metadata?.name?.startsWith(debugPodPrefix(podName))).length;
      },
      { timeout: timeoutMs },
    )
    .toBe(0);
}

/** Waits for the debug page, its Running debug pod and the terminal; returns the debug pod. */
async function waitForDebugTerminal({
  k8sClient,
  detailsPage,
  listPage,
  namespace,
  podName,
}: DebugPodTestContext): Promise<DebugPodInfo> {
  await expect(listPage.heading).toContainText(`Debug ${CONTAINER_NAME}`, { timeout: 30_000 });
  const debugPod = await waitForDebugPodRunning(k8sClient, namespace, podName);
  await detailsPage.waitForTerminalReady();
  return debugPod;
}

async function verifyDebugPodIpAndTermination(
  { k8sClient, detailsPage, listPage, namespace, podName }: DebugPodTestContext,
  debugPod: DebugPodInfo,
): Promise<void> {
  await test.step('Verify debug pod has a different IP than the source pod', async () => {
    const pods = await k8sClient.getPods(namespace);
    const sourcePod = pods.find((p) => p.metadata?.name === podName);
    expect(sourcePod?.status?.podIP).toBeTruthy();
    expect(debugPod.podIP).toBeTruthy();
    expect(sourcePod?.status?.podIP).not.toEqual(debugPod.podIP);
  });

  await test.step('Verify debug pod is terminated after leaving debug page', async () => {
    await detailsPage.getBreadcrumb(0).click();
    await expect(listPage.cell(podName)).toBeVisible({ timeout: 30_000 });
    await waitForNoDebugPods(k8sClient, namespace, podName);

    await listPage.navigateToListPage(`/k8s/ns/${namespace}/pods`);
    await expect(listPage.cell(podName)).toBeVisible({ timeout: 30_000 });
    await expect(listPage.cell(debugPod.name)).not.toBeAttached();
  });
}

test.describe('Debug pod', () => {
  // Image pull, CrashLoopBackOff and a debug pod round trip can exceed the default timeout in CI.
  test.describe.configure({ timeout: 480_000 });

  let ns: string;

  test.beforeAll(async ({ k8sClient }) => {
    ns = `test-debug-pod-${Date.now()}`;
    // Create namespace without openshift.io/run-level label so that SCC
    // injects the correct runAsUser for pods with runAsNonRoot: true.
    await k8sClient.coreV1Api.createNamespace({
      body: { metadata: { name: ns } },
    });
    await k8sClient.waitForNamespaceReady(ns);
    await waitForPodAdmission(k8sClient, ns);
  });

  test.afterAll(async ({ k8sClient }) => {
    await k8sClient.deleteNamespace(ns);
  });

  test('debug terminal is accessible from logs', async ({ page, k8sClient }) => {
    const podName = `crash-logs-${Date.now()}`;
    const detailsPage = new DetailsPage(page);
    const listPage = new ListPage(page);
    const yamlEditorPage = new YamlEditorPage(page);
    const ctx: DebugPodTestContext = { k8sClient, detailsPage, listPage, namespace: ns, podName };

    await test.step('Create pod via YAML import', async () => {
      await yamlEditorPage.navigateToImportYaml(ns);
      await yamlEditorPage.waitForEditorReady();
      await yamlEditorPage.setEditorContent(yaml.dump(crashingPod(podName)));
      await yamlEditorPage.clickSave();
      await expect(yamlEditorPage.getYamlError()).not.toBeAttached();
      await expect(page.getByTestId('section-heading-Pod details')).toBeVisible({
        timeout: 30_000,
      });
    });

    await test.step('Wait for pod to enter CrashLoopBackOff', async () => {
      await waitForPodCrashLoopBackOff(k8sClient, ns, podName);
    });

    const debugPod = await test.step('Open debug terminal from Logs tab', async () => {
      await listPage.navigateToListPage(`/k8s/ns/${ns}/pods`);
      await expect(listPage.cell(podName)).toBeVisible({ timeout: 30_000 });

      await detailsPage.navigateToDetailsPage(`/k8s/ns/${ns}/pods/${podName}`);
      await detailsPage.waitForPageLoad();
      await retryOnModelNotFound(page);
      await detailsPage.selectTab('Logs');

      await detailsPage.clickDebugContainerFromLogs();
      return waitForDebugTerminal(ctx);
    });

    await verifyDebugPodIpAndTermination(ctx, debugPod);
  });

  test('debug terminal is accessible from pod details status', async ({ page, k8sClient }) => {
    const podName = `crash-details-${Date.now()}`;
    const detailsPage = new DetailsPage(page);
    const listPage = new ListPage(page);
    const ctx: DebugPodTestContext = { k8sClient, detailsPage, listPage, namespace: ns, podName };

    await test.step('Create pod via API', async () => {
      await createCrashingPod(k8sClient, ns, podName);
    });

    await test.step('Wait for pod to enter CrashLoopBackOff', async () => {
      await waitForPodCrashLoopBackOff(k8sClient, ns, podName);
    });

    const debugPod =
      await test.step('Open debug terminal from Pod Details status popover', async () => {
        // The watch may not have delivered CrashLoopBackOff yet after navigation.
        const detailsDebugLink = page.getByTestId(`popup-debug-container-link-${CONTAINER_NAME}`);
        await expect(async () => {
          await detailsPage.navigateToDetailsPage(`/k8s/ns/${ns}/pods/${podName}`);
          await detailsPage.waitForPageLoad();
          await retryOnModelNotFound(page);
          await detailsPage.clickStatusButton();
          await expect(detailsDebugLink).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 120_000 });

        await detailsPage.clickDebugContainerLink(CONTAINER_NAME);
        return waitForDebugTerminal(ctx);
      });

    await verifyDebugPodIpAndTermination(ctx, debugPod);
  });

  test('debug terminal is accessible from pod list status', async ({ page, k8sClient }) => {
    const podName = `crash-list-${Date.now()}`;
    const detailsPage = new DetailsPage(page);
    const listPage = new ListPage(page);
    const ctx: DebugPodTestContext = { k8sClient, detailsPage, listPage, namespace: ns, podName };

    await test.step('Create pod via API', async () => {
      await createCrashingPod(k8sClient, ns, podName);
    });

    await test.step('Wait for pod to enter CrashLoopBackOff', async () => {
      await waitForPodCrashLoopBackOff(k8sClient, ns, podName);
    });

    const debugPod =
      await test.step('Open debug terminal from Pods list status popover', async () => {
        // The watch may not have delivered CrashLoopBackOff yet after navigation.
        const listDebugLink = page.getByTestId(`popup-debug-container-link-${CONTAINER_NAME}`);
        await expect(async () => {
          await listPage.navigateToListPage(`/k8s/ns/${ns}/pods`);
          await expect(listPage.cell(podName)).toBeVisible({ timeout: 10_000 });
          await listPage.clickStatusButton(podName);
          await expect(listDebugLink).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 60_000 });

        await listPage.clickDebugContainerLink(CONTAINER_NAME);
        return waitForDebugTerminal(ctx);
      });

    await verifyDebugPodIpAndTermination(ctx, debugPod);
  });
});
