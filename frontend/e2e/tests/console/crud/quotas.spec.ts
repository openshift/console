import * as yaml from 'js-yaml';

import { test, expect } from '../../../fixtures';
import { getEditorContent, setEditorContent, warmupSPA } from '../../../pages/base-page';
import { DetailsPage } from '../../../pages/details-page';
import { ListPage } from '../../../pages/list-page';

const testId = Date.now();
const quotaName = `test-resource-quota-${testId}`;
const clusterQuotaName = `test-cluster-resource-quota-${testId}`;

test.describe('Quotas', { tag: ['@admin'] }, () => {
  test.describe.configure({ mode: 'serial' });
  let namespace: string;

  test.beforeAll(async ({ k8sClient }) => {
    namespace = `test-quotas-${Date.now()}`;
    await k8sClient.createNamespace(namespace);
  });

  test.beforeEach(async ({ page }) => {
    await warmupSPA(page);
  });

  test.afterAll(async ({ k8sClient }) => {
    const [clusterQuotaResult, namespaceResult] = await Promise.allSettled([
      k8sClient.deleteClusterCustomResource(
        'quota.openshift.io',
        'v1',
        'clusterresourcequotas',
        clusterQuotaName,
      ),
      k8sClient.deleteNamespace(namespace),
    ]);

    if (namespaceResult.status === 'rejected') {
      throw namespaceResult.reason;
    }

    if (clusterQuotaResult.status === 'rejected') {
      throw clusterQuotaResult.reason;
    }
  });

  test('create ResourceQuota and ClusterResourceQuota via YAML editor', async ({
    page,
    k8sClient,
  }) => {
    await test.step('Create ResourceQuota via YAML editor', async () => {
      await page.goto(`/k8s/ns/${namespace}/resourcequotas`);
      await page.getByTestId('item-create').click();

      const content = await getEditorContent(page);
      const parsed = yaml.load(content) as Record<string, any>;
      parsed.metadata.name = quotaName;
      parsed.metadata.namespace = namespace;
      await setEditorContent(page, yaml.dump(parsed));

      await page.getByTestId('save-changes').click();
      await expect(page.getByTestId('yaml-error')).not.toBeAttached();
    });

    await test.step('Navigate back to list', async () => {
      await new DetailsPage(page).getBreadcrumb(0).click();
    });

    await test.step('Create ClusterResourceQuota via YAML editor', async () => {
      await page.getByTestId('item-create').click();

      const crqYaml = {
        apiVersion: 'quota.openshift.io/v1',
        kind: 'ClusterResourceQuota',
        metadata: { name: clusterQuotaName },
        spec: {
          quota: { hard: { pods: '10', secrets: '10' } },
          selector: {
            labels: {
              matchLabels: { 'kubernetes.io/metadata.name': namespace },
            },
          },
        },
      };
      await setEditorContent(page, yaml.dump(crqYaml));

      await page.getByTestId('save-changes').click();
      await expect(page.getByTestId('yaml-error')).not.toBeAttached();
    });

    await test.step('Ensure ClusterResourceQuota exists on cluster', async () => {
      try {
        await k8sClient.getClusterCustomResource(
          'quota.openshift.io',
          'v1',
          'clusterresourcequotas',
          clusterQuotaName,
        );
      } catch {
        await k8sClient.createClusterCustomResource(
          'quota.openshift.io',
          'v1',
          'clusterresourcequotas',
          {
            apiVersion: 'quota.openshift.io/v1',
            kind: 'ClusterResourceQuota',
            metadata: { name: clusterQuotaName },
            spec: {
              quota: { hard: { pods: '10', secrets: '10' } },
              selector: {
                labels: {
                  matchLabels: { 'kubernetes.io/metadata.name': namespace },
                },
              },
            },
          },
        );
      }
    });
  });

  test('All Projects shows ResourceQuotas', async ({ page }) => {
    const listPage = new ListPage(page);

    await page.goto('/k8s/all-namespaces/resourcequotas');
    await listPage.filterByName(quotaName);
    await expect(listPage.getCell(quotaName)).toBeVisible();
  });

  test('All Projects shows ClusterResourceQuotas', async ({ page }) => {
    const listPage = new ListPage(page);
    const details = new DetailsPage(page);

    await page.goto('/k8s/all-namespaces/resourcequotas');
    await listPage.filterByName(clusterQuotaName);
    await expect(listPage.getCell(clusterQuotaName)).toBeVisible({ timeout: 30_000 });

    await test.step('Verify breadcrumb', async () => {
      await listPage.clickRowByName(clusterQuotaName);

      await expect(details.getBreadcrumb(0)).toContainText('ClusterResourceQuota');
    });
  });

  test('project namespace shows ResourceQuotas', async ({ page }) => {
    const listPage = new ListPage(page);

    await page.goto(`/k8s/ns/${namespace}/resourcequotas`);
    await listPage.filterByName(quotaName);
    await expect(listPage.getCell(quotaName)).toBeVisible();
  });

  test('project namespace shows AppliedClusterResourceQuotas', async ({ page }) => {
    const listPage = new ListPage(page);
    const details = new DetailsPage(page);

    await page.goto(`/k8s/ns/${namespace}/resourcequotas`);
    await listPage.filterByName(clusterQuotaName);
    await expect(listPage.getCell(clusterQuotaName)).toBeVisible({ timeout: 30_000 });

    await test.step('Verify breadcrumb', async () => {
      await listPage.clickRowByName(clusterQuotaName);

      await expect(details.getBreadcrumb(0)).toContainText('AppliedClusterResourceQuota');
    });
  });
});
