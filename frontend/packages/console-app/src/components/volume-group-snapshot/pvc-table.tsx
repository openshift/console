import type { FC } from 'react';
import { EmptyState, EmptyStateBody, FormGroup } from '@patternfly/react-core';
import { RhStandardAlertIcon, RhStandardBoxIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useTranslation } from 'react-i18next';
import { ResourceIcon } from '@console/internal/components/utils/resource-icon';
import { SelectorInput } from '@console/internal/components/utils/selector-input';
import { PersistentVolumeClaimModel, StorageClassModel } from '@console/internal/models';
import type { PersistentVolumeClaimKind } from '@console/internal/module/k8s';

type PVCTableProps = {
  pvcObjs: PersistentVolumeClaimKind[];
  selectorTags: string[];
  setSelectorTags: (tags: string[]) => void;
  loaded: boolean;
  loadError?: unknown;
};

export const PVCTable: FC<PVCTableProps> = ({
  pvcObjs,
  selectorTags,
  setSelectorTags,
  loaded,
  loadError,
}) => {
  const { t } = useTranslation('console-app');

  const loadErrorMessage = loadError instanceof Error ? loadError.message : (loadError as string);

  return (
    <>
      <FormGroup label={t('Label selector')} fieldId="volume-group-snapshot-labels">
        <SelectorInput onChange={setSelectorTags} tags={selectorTags} options={{ basic: true }} />
      </FormGroup>
      {loadError ? (
        <EmptyState
          titleText={t('Error loading PVCs')}
          headingLevel="h4"
          icon={RhStandardAlertIcon}
        >
          <EmptyStateBody>
            {loadErrorMessage ||
              t(
                'Could not load PersistentVolumeClaims. Check your permissions and network connection, or contact your cluster administrator.',
              )}
          </EmptyStateBody>
        </EmptyState>
      ) : (
        loaded && (
          <>
            <div className="co-table-container">
              <Table aria-label={t('PVCs table')} variant="compact" gridBreakPoint="">
                <Thead>
                  <Tr>
                    <Th>{t('PVC name')}</Th>
                    <Th>{t('Status')}</Th>
                    <Th>{t('StorageClass')}</Th>
                    <Th>{t('Volume mode')}</Th>
                    <Th>{t('Requested capacity')}</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {pvcObjs.length > 0 ? (
                    pvcObjs.map((pvc) => (
                      <Tr key={pvc.metadata?.uid}>
                        <Td dataLabel={t('PVC name')}>
                          <ResourceIcon kind={PersistentVolumeClaimModel.kind} />
                          {pvc.metadata?.name}
                        </Td>
                        <Td dataLabel={t('Status')}>{pvc.status?.phase || '-'}</Td>
                        <Td dataLabel={t('StorageClass')}>
                          <ResourceIcon kind={StorageClassModel.kind} />
                          {pvc.spec?.storageClassName || '-'}
                        </Td>
                        <Td dataLabel={t('Volume mode')}>{pvc.spec?.volumeMode || '-'}</Td>
                        <Td dataLabel={t('Requested capacity')}>
                          {pvc.spec?.resources?.requests?.storage || '-'}
                        </Td>
                      </Tr>
                    ))
                  ) : (
                    <Tr>
                      <Td colSpan={5}>
                        <EmptyState
                          titleText={t('No matching PVCs')}
                          headingLevel="h4"
                          icon={RhStandardBoxIcon}
                        >
                          <EmptyStateBody>
                            {t('Use the label selector to find PVCs for the volume group.')}
                          </EmptyStateBody>
                        </EmptyState>
                      </Td>
                    </Tr>
                  )}
                </Tbody>
              </Table>
            </div>
            {pvcObjs.length > 0 && (
              <p className="pf-v6-u-mt-md">
                {t('{{count}} PVCs in volume group.', {
                  count: pvcObjs.length,
                })}
              </p>
            )}
          </>
        )
      )}
    </>
  );
};
