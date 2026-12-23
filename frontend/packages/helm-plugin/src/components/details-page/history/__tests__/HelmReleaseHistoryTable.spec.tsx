import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Formik } from 'formik';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import type { HelmRelease } from '../../../../types/helm-types';
import HelmReleaseHistoryTable from '../HelmReleaseHistoryTable';
import {
  getHelmReleaseHistoryColumns,
  getHelmReleaseHistoryRows,
  getHistoryColumnIndexById,
} from '../HelmReleaseHistoryTableHelpers';

interface RevisionValues {
  lastDeployed: string;
  status: string;
  chartName: string;
  chartVersion: string;
  appVersion: string;
}

const createRevision = (version: number, values: RevisionValues): HelmRelease => ({
  name: 'my-release',
  namespace: 'test-ns',
  version,
  chart: {
    metadata: {
      name: values.chartName,
      version: values.chartVersion,
      appVersion: values.appVersion,
      apiVersion: 'v2',
    },
    files: [],
    templates: [],
    values: {},
  },
  info: {
    description: `Revision ${version} description`,
    deleted: '',
    first_deployed: '2024-01-01T00:00:00Z',
    last_deployed: values.lastDeployed,
    status: values.status,
    notes: '',
  },
});

// Every sortable column orders these revisions differently.
const revisions: HelmRelease[] = [
  createRevision(1, {
    lastDeployed: '2024-01-03T00:00:00Z',
    status: 'pending-rollback',
    chartName: 'chart-c',
    chartVersion: '0.2.0',
    appVersion: '1.0.0',
  }),
  createRevision(2, {
    lastDeployed: '2024-01-01T00:00:00Z',
    status: 'failed',
    chartName: 'chart-d',
    chartVersion: '0.4.0',
    appVersion: '1.2.0',
  }),
  createRevision(3, {
    lastDeployed: '2024-01-04T00:00:00Z',
    status: 'superseded',
    chartName: 'chart-a',
    chartVersion: '0.1.0',
    appVersion: '1.3.0',
  }),
  createRevision(4, {
    lastDeployed: '2024-01-02T00:00:00Z',
    status: 'deployed',
    chartName: 'chart-b',
    chartVersion: '0.3.0',
    appVersion: '1.1.0',
  }),
];

// Same sort functions HelmReleaseHistory passes to the table.
const historySortFunctions: Record<number, (release: HelmRelease) => number | string> = {
  0: (r) => r.version,
  1: (r) => new Date(r.info.last_deployed).getTime(),
  2: (r) => r.info.status,
  3: (r) => r.chart.metadata.name,
  4: (r) => r.chart.metadata.version,
  5: (r) => r.chart.metadata.appVersion || '',
};

// Rows use the full history's count and latest version, as in HelmReleaseHistory.
const createHistoryTable = (releaseHistory: HelmRelease[], isLoading: boolean) => {
  const latestVersion = Math.max(0, ...releaseHistory.map((r) => Number(r.version)));
  return (
    <HelmReleaseHistoryTable
      releaseHistory={releaseHistory}
      isLoading={isLoading}
      getCustomColumns={getHelmReleaseHistoryColumns}
      customRowRenderer={(page) =>
        getHelmReleaseHistoryRows(page, releaseHistory.length, latestVersion)
      }
      customGetColumnIndexById={getHistoryColumnIndexById}
      customSortFunctions={historySortFunctions}
    />
  );
};

const renderRollbackFormTable = () =>
  renderWithProviders(
    <Formik initialValues={{ revision: 4 }} onSubmit={jest.fn()}>
      <HelmReleaseHistoryTable releaseHistory={revisions} />
    </Formik>,
  );

const getDataRows = () => screen.getAllByRole('row').slice(1);

const getRevisionOrder = (revisionColumnIndex = 0) =>
  getDataRows().map((row) => within(row).getAllByRole('cell')[revisionColumnIndex].textContent);

const getRowForRevision = (revision: number) => {
  const row = getDataRows().find(
    (r) => within(r).getAllByRole('cell')[0].textContent === String(revision),
  );
  if (!row) {
    throw new Error(`No table row found for revision ${revision}`);
  }
  return row;
};

const historyColumnLabels = [
  'Revision',
  'Updated',
  'Status',
  'Chart name',
  'Chart version',
  'App version',
  'Description',
];

describe('HelmReleaseHistoryTable', () => {
  it('should replace the loading state with the history columns and rows once revisions load', () => {
    const { rerender } = renderWithProviders(createHistoryTable([], true));
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader')).not.toBeInTheDocument();

    rerender(createHistoryTable(revisions, false));

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(8);
    historyColumnLabels.forEach((label) => {
      expect(screen.getByRole('columnheader', { name: label })).toBeVisible();
    });
    expect(
      within(screen.getByRole('columnheader', { name: 'Description' })).queryByRole('button'),
    ).not.toBeInTheDocument();
    expect(getRevisionOrder()).toEqual(['4', '3', '2', '1']);
  });

  it.each([
    ['Revision', ['1', '2', '3', '4']],
    ['Updated', ['2', '4', '1', '3']],
    ['Status', ['4', '2', '1', '3']],
    ['Chart name', ['3', '4', '1', '2']],
    ['Chart version', ['3', '1', '4', '2']],
    ['App version', ['1', '4', '2', '3']],
  ])('should sort revisions ascending by %s when its header is clicked', async (label, order) => {
    const user = userEvent.setup();
    renderWithProviders(createHistoryTable(revisions, false));
    expect(getRevisionOrder()).toEqual(['4', '3', '2', '1']);

    const header = screen.getByRole('columnheader', { name: label });
    await user.click(within(header).getByRole('button'));

    expect(getRevisionOrder()).toEqual(order);
    expect(screen.getByRole('columnheader', { name: label })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('should reverse the sort direction when the sorted header is clicked again', async () => {
    const user = userEvent.setup();
    renderWithProviders(createHistoryTable(revisions, false));

    const header = screen.getByRole('columnheader', { name: 'Chart name' });
    await user.click(within(header).getByRole('button'));
    expect(getRevisionOrder()).toEqual(['3', '4', '1', '2']);

    await user.click(
      within(screen.getByRole('columnheader', { name: 'Chart name' })).getByRole('button'),
    );

    expect(getRevisionOrder()).toEqual(['2', '1', '4', '3']);
    expect(screen.getByRole('columnheader', { name: 'Chart name' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
  });

  it('should show 50 revisions per page and move the remaining revision to the next page', async () => {
    const user = userEvent.setup();
    const manyRevisions = Array.from({ length: 51 }, (_, i) =>
      createRevision(i + 1, {
        lastDeployed: '2024-01-01T00:00:00Z',
        status: 'superseded',
        chartName: 'chart',
        chartVersion: '1.0.0',
        appVersion: '1.0.0',
      }),
    );
    renderWithProviders(createHistoryTable(manyRevisions, false));

    const firstPage = getRevisionOrder();
    expect(firstPage).toHaveLength(50);
    expect(firstPage[0]).toBe('51');
    expect(firstPage[49]).toBe('2');
    expect(
      within(getRowForRevision(51)).queryByRole('button', { name: 'Actions' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go to next page' }));

    expect(getRevisionOrder()).toEqual(['1']);
    expect(within(getRowForRevision(1)).getByRole('button', { name: 'Actions' })).toBeVisible();
  });

  it('should offer rollback for earlier revisions but not for the latest revision', async () => {
    const user = userEvent.setup();
    renderWithProviders(createHistoryTable(revisions, false));

    expect(
      within(getRowForRevision(4)).queryByRole('button', { name: 'Actions' }),
    ).not.toBeInTheDocument();
    [1, 2, 3].forEach((revision) => {
      expect(
        within(getRowForRevision(revision)).getByRole('button', { name: 'Actions' }),
      ).toBeVisible();
    });

    await user.click(within(getRowForRevision(3)).getByRole('button', { name: 'Actions' }));

    expect(await screen.findByRole('menuitem', { name: 'Rollback to revision 3' })).toBeVisible();
  });

  it('should render the rollback form columns when no custom column builder is given', () => {
    renderRollbackFormTable();

    expect(screen.getByRole('columnheader', { name: 'Select' })).toBeInTheDocument();
    historyColumnLabels.forEach((label) => {
      expect(screen.getByRole('columnheader', { name: label })).toBeVisible();
    });
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Actions' })).not.toBeInTheDocument();
    expect(getRevisionOrder(1)).toEqual(['4', '3', '2', '1']);
  });

  it('should sort the rollback form revisions with the default sort functions', async () => {
    const user = userEvent.setup();
    renderRollbackFormTable();

    const header = screen.getByRole('columnheader', { name: 'Chart name' });
    await user.click(within(header).getByRole('button'));

    expect(getRevisionOrder(1)).toEqual(['3', '4', '1', '2']);
  });
});
