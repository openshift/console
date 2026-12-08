import type { ComponentProps, FC } from 'react';
import {
  MachineDetailsPage as InternalMachineDetailsPage,
  MachinePage,
} from '@console/internal/components/machine';
import {
  MachineSetDetailsPage as InternalMachineSetDetailsPage,
  MachineSetPage,
} from '@console/internal/components/machine-set';
import { ClusterAPIMachineModel, ClusterAPIMachineSetModel } from '@console/internal/models';
import { referenceForModel } from '@console/internal/module/k8s';

const clusterAPIMachineReference = referenceForModel(ClusterAPIMachineModel);
const clusterAPIMachineSetReference = referenceForModel(ClusterAPIMachineSetModel);

/** Cluster API Machine list entry point (extension-registered). */
export const MachineListPage: FC<{ namespace?: string }> = ({ namespace }) => (
  <MachinePage namespace={namespace} />
);

/**
 * Cluster API Machine details entry point.
 * Always uses the CAPI GVK — never fall back to Machine API kind.
 */
export const MachineDetailsPage: FC<ComponentProps<typeof InternalMachineDetailsPage>> = (
  props,
) => <InternalMachineDetailsPage {...props} kind={clusterAPIMachineReference} />;

/** Cluster API MachineSet list entry point (extension-registered). */
export const MachineSetListPage: FC<{ namespace?: string }> = ({ namespace }) => (
  <MachineSetPage namespace={namespace} />
);

/**
 * Cluster API MachineSet details entry point.
 * Always uses the CAPI GVK — never fall back to Machine API kind.
 */
export const MachineSetDetailsPage: FC<ComponentProps<typeof InternalMachineSetDetailsPage>> = (
  props,
) => <InternalMachineSetDetailsPage {...props} kind={clusterAPIMachineSetReference} />;
