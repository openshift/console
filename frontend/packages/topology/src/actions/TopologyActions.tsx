import type { FC } from 'react';
import type { GraphElement } from '@patternfly/react-topology';
import { observer } from '@patternfly/react-topology';
import { referenceFor } from '@console/internal/module/k8s';
import { ActionServiceProvider } from '@console/shared/src/components/actions/ActionServiceProvider';
import { ActionMenu } from '@console/shared/src/components/actions/menu/ActionMenu';
import { ActionMenuVariant } from '@console/shared/src/components/actions/types';
import { getResource } from '../utils/topology-utils';

type TopologyActionsProps = {
  element: GraphElement;
};

const TopologyActions: FC<TopologyActionsProps> = ({ element }) => {
  const resource = getResource(element);
  // Recomputed every render: ActionServiceProvider re-runs provider hooks
  // only when the context prop identity changes
  const { csvName } = element.getData()?.data ?? {};
  const context = {
    'topology-actions': element,
    'topology-context-actions': { element },
    ...(resource ? { [referenceFor(resource)]: resource } : {}),
    ...(csvName ? { 'operand-actions': { csvName, resource } } : {}),
  };
  return (
    <ActionServiceProvider key={element.getId()} context={context}>
      {({ actions, options, loaded }) =>
        loaded && (
          <ActionMenu actions={actions} options={options} variant={ActionMenuVariant.DROPDOWN} />
        )
      }
    </ActionServiceProvider>
  );
};

export default observer(TopologyActions);
