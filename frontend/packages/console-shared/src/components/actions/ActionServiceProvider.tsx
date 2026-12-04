import type { FC } from 'react';
import { useState, useCallback, useMemo } from 'react';
import * as _ from 'lodash';
import type {
  Action,
  ActionGroup,
  ActionService,
  ActionServiceProviderProps,
  MenuOption,
} from '@console/dynamic-plugin-sdk';
import { isActionGroup } from '@console/dynamic-plugin-sdk';
import { useExtensions } from '@console/plugin-sdk/src/api/useExtensions';
import { useDeepCompareMemoize } from '../../hooks/useDeepCompareMemoize';
import ActionsLoader from './loader/ActionsLoader';
import type { ActionContext } from './types';
import { createMenuOptions } from './utils';

export const ActionServiceProvider: FC<ActionServiceProviderProps> = ({ context, children }) => {
  const [contextMap, setContextMap] = useState<ActionContext>(context);
  const [actionsMap, setActionsMap] = useState<{ [uid: string]: Action[] }>({});
  const [loadError, setLoadError] = useState<any>();
  const [contextRevision, setContextRevision] = useState(0);

  const memoizedContext = useDeepCompareMemoize(context);

  const onContextChange = useCallback((newContexId: string, newScope: any) => {
    setContextMap((prevContext) => ({ ...prevContext, [newContexId]: newScope }));
  }, []);

  const onActionsLoaded = useCallback((actions: Action[], uid: string) => {
    setActionsMap((prev) => ({ ...prev, [uid]: actions }));
  }, []);

  const actions: Action[] = useMemo(() => _.flatten(Object.values(actionsMap)), [actionsMap]);

  const groupExtensions = useExtensions<ActionGroup>(isActionGroup);

  const options: MenuOption[] = useMemo(
    () => createMenuOptions(actions, groupExtensions),
    [actions, groupExtensions],
  );

  const actionsLoaded = Object.keys(contextMap).every((contextId) => actionsMap[contextId]);

  const service: ActionService = useMemo(
    () => ({
      actions,
      options,
      loaded: actionsLoaded,
      error: loadError,
    }),
    [actions, actionsLoaded, loadError, options],
  );

  // Update the state whenever the context from props changes. Merging keeps
  // scopes previously added via onContextChange.
  const [prevMemoizedContext, setPrevMemoizedContext] = useState(memoizedContext);
  if (memoizedContext !== prevMemoizedContext) {
    setPrevMemoizedContext(memoizedContext);
    setContextMap((prevContext) => ({ ...prevContext, ...memoizedContext }));
  }
  // Scopes may be mutated in place (e.g. topology graph elements); deep compare
  // cannot see that, so bump the revision on any context prop identity change
  // to re-run the provider hooks even when a scope keeps its identity
  const [prevContextProp, setPrevContextProp] = useState(context);
  if (context !== prevContextProp) {
    setPrevContextProp(context);
    setContextRevision((revision) => revision + 1);
  }

  return (
    <>
      {Object.keys(contextMap).map((contextId) => (
        <ActionsLoader
          key={contextId}
          contextId={contextId}
          scope={contextMap[contextId]}
          contextRevision={contextRevision}
          onActionsLoaded={onActionsLoaded}
          onContextChange={onContextChange}
          onLoadError={setLoadError}
        />
      ))}
      {children(service)}
    </>
  );
};
