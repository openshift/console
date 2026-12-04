import type { FC, PropsWithChildren } from 'react';
import { act, screen } from '@testing-library/react';
import type { Action } from '@console/dynamic-plugin-sdk';
import { checkAccess } from '@console/internal/components/utils/rbac';
import { renderWithProviders } from '@console/shared/src/test-utils/unit-test-utils';
import { ActionMenuVariant } from '../../types';
import { ActionMenu } from '../ActionMenu';

jest.mock('@console/internal/components/utils/rbac', () => ({
  checkAccess: jest.fn(),
}));

const makeAction = (id: string): Action =>
  ({
    id,
    label: id,
    cta: jest.fn(),
    accessReview: { verb: 'get', resource: 'pods' },
  }) as Action;

const defer = () => {
  let resolve: ((value: { status: { allowed: boolean } }) => void) | undefined;
  const promise = new Promise<{ status: { allowed: boolean } }>((r) => {
    resolve = r;
  });
  return { promise, resolve: resolve as (value: { status: { allowed: boolean } }) => void };
};

const Harness: FC<PropsWithChildren<{ actions: Action[] }>> = ({ actions }) => (
  <ActionMenu actions={actions} variant={ActionMenuVariant.DROPDOWN} label="Actions" />
);

describe('ActionMenu access review', () => {
  it('ignores stale access review results when the actions change', async () => {
    const firstBatch = defer();
    const secondBatch = defer();
    (checkAccess as jest.Mock)
      .mockReturnValueOnce(firstBatch.promise)
      .mockReturnValueOnce(secondBatch.promise);

    const { rerender } = renderWithProviders(<Harness actions={[makeAction('first')]} />);

    // The actions change while the first access review batch is in flight
    rerender(<Harness actions={[makeAction('second')]} />);

    // The latest batch decides visibility
    await act(async () => secondBatch.resolve({ status: { allowed: true } }));
    expect(await screen.findByRole('button', { name: 'Actions' })).toBeInTheDocument();

    // A late resolution of the stale batch must not hide the menu again
    await act(async () => firstBatch.resolve({ status: { allowed: false } }));
    expect(screen.getByRole('button', { name: 'Actions' })).toBeInTheDocument();
  });
});
