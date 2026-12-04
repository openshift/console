import type { FC } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useResolvedExtensions } from '@console/dynamic-plugin-sdk/src/api/useResolvedExtensions';
import type {
  Action,
  ActionFilter,
  ActionGroup,
  BulkResourceActionContext,
  ResourceActionProvider,
} from '@console/dynamic-plugin-sdk/src/extensions/actions';
import {
  isActionFilter,
  isActionGroup,
  isResourceActionProvider,
} from '@console/dynamic-plugin-sdk/src/extensions/actions';
import type { Extension } from '@console/dynamic-plugin-sdk/src/types';
import { referenceForExtensionModel } from '@console/internal/module/k8s';
import ActionsHookResolver from '@console/shared/src/components/actions/loader/ActionsHookResolver';
import ActionMenuContent from '@console/shared/src/components/actions/menu/ActionMenuContent';
import { createMenuOptions } from '@console/shared/src/components/actions/utils';
import { ResponsiveActionDropdown } from '@console/shared/src/components/dropdown/ResponsiveActionDropdown';

type ResourceBulkActionMenuProps = BulkResourceActionContext & {
  reference?: string;
  localActions?: Action[];
  selectedCount: number;
  selectionKey: string;
};

const noop = () => {};

/** Combines table actions with bulk providers for a single resource model. */
export const ResourceBulkActionMenu: FC<ResourceBulkActionMenuProps> = ({
  reference,
  matchingSelectedResources,
  getResourceId,
  clearSelection,
  deselect,
  localActions,
  selectedCount,
  selectionKey,
}) => {
  const { t } = useTranslation('console-app');
  const [providerActions, setProviderActions] = useState<{
    selectionKey: string;
    actionsByProvider: Record<string, Action[]>;
  }>({ selectionKey: '', actionsByProvider: {} });
  const providerGuard = useCallback(
    (extension): extension is ResourceActionProvider =>
      Boolean(reference) &&
      isResourceActionProvider(extension) &&
      Boolean(extension.properties.bulkProvider) &&
      referenceForExtensionModel({
        ...extension.properties.model,
        group: extension.properties.model.group ?? 'core',
      }) === reference,
    [reference],
  );
  const [resolvedExtensions] = useResolvedExtensions<ResourceActionProvider>(providerGuard);
  const filterGuard = useCallback(
    (extension: Extension): extension is ActionFilter =>
      Boolean(reference) &&
      isActionFilter(extension) &&
      extension.properties.contextId === reference,
    [reference],
  );
  const [filters, filtersResolved] = useResolvedExtensions(filterGuard);
  const [groups, groupsResolved] = useResolvedExtensions<ActionGroup>(isActionGroup);
  const providers = useMemo(
    () =>
      resolvedExtensions
        .filter(providerGuard)
        .sort((a, b) => a.pluginName.localeCompare(b.pluginName) || a.uid.localeCompare(b.uid)),
    [resolvedExtensions, providerGuard],
  );
  const scope = useMemo<BulkResourceActionContext>(
    () => ({ matchingSelectedResources, getResourceId, clearSelection, deselect }),
    [matchingSelectedResources, getResourceId, clearSelection, deselect],
  );
  const onActionsResolved = useCallback(
    (uid: string, actions: Action[]) => {
      setProviderActions((current) => {
        const actionsByProvider =
          current.selectionKey === selectionKey ? current.actionsByProvider : {};
        return {
          selectionKey,
          actionsByProvider: { ...actionsByProvider, [uid]: actions },
        };
      });
    },
    [selectionKey],
  );
  // Cache per-provider resolved callbacks so the resolvers receive stable props
  // and are not re-rendered (re-running their provider hooks) when this menu
  // re-renders due to its own state updates. Keyed with selectionKey because
  // the callbacks close over the current selection's onActionsResolved.
  const resolverCallbacksRef = useRef(new Map<string, (value: Action[]) => void>());
  // Drop cached callbacks of previous selections; they are stale and would
  // otherwise accumulate for the lifetime of the data view
  const prevSelectionKeyRef = useRef(selectionKey);
  // eslint-disable-next-line react-hooks-js/refs -- render-phase cache invalidation for the current selection, mirroring the loaderRef pattern in AsyncComponent
  if (prevSelectionKeyRef.current !== selectionKey) {
    // eslint-disable-next-line react-hooks-js/refs -- tracks the selection whose callbacks are cached
    prevSelectionKeyRef.current = selectionKey;
    // eslint-disable-next-line react-hooks-js/refs -- synchronously drops stale callbacks so new ones are created for the current selection and the cache stays bounded
    resolverCallbacksRef.current.clear();
  }
  const getOnValueResolved = useCallback(
    (uid: string) => {
      const cacheKey = `${uid}:${selectionKey}`;
      let cb = resolverCallbacksRef.current.get(cacheKey);
      if (!cb) {
        cb = (value: Action[]) => onActionsResolved(uid, value);
        resolverCallbacksRef.current.set(cacheKey, cb);
      }
      return cb;
    },
    [onActionsResolved, selectionKey],
  );
  const onValueError = useCallback((error: unknown) => {
    console.warn('Could not load bulk resource actions', error);
  }, []);
  const actions = useMemo(() => {
    const seen = new Set<string>();
    const actionsByProvider =
      providerActions.selectionKey === selectionKey ? providerActions.actionsByProvider : {};
    return [
      ...(localActions ?? []),
      ...providers.flatMap(({ uid }) => actionsByProvider[uid] ?? []),
    ].filter((action) => {
      const { id } = action;
      if (seen.has(id)) return false;
      seen.add(id);
      return (
        filtersResolved &&
        (filters.length === 0 ||
          matchingSelectedResources.every((resource) =>
            filters.some(({ properties }) => properties.filter(resource, action)),
          ))
      );
    });
  }, [
    localActions,
    providers,
    providerActions,
    selectionKey,
    filters,
    filtersResolved,
    matchingSelectedResources,
  ]);
  const options = useMemo(
    () => (groupsResolved ? createMenuOptions(actions, groups) : []),
    [actions, groups, groupsResolved],
  );

  return (
    <>
      {selectedCount > 0 &&
        // eslint-disable-next-line react-hooks-js/refs -- reads the cached stable callback for this uid; the cache is append-only and does not affect rendering
        providers.map(({ uid, properties }) => (
          <ActionsHookResolver
            key={`${uid}:${selectionKey}`}
            scope={scope}
            useValue={properties.bulkProvider}
            onValueResolved={getOnValueResolved(uid)}
            onValueError={onValueError}
            onContextChange={noop}
          />
        ))}
      {(Boolean(localActions?.length) || providers.length > 0) && (
        <ResponsiveActionDropdown
          label={t('Actions')}
          variant="default"
          containsFlyout
          data-test="data-view-bulk-actions-menu-button"
          isDisabled={
            selectedCount === 0 || !groupsResolved || actions.every(({ disabled }) => disabled)
          }
        >
          {(closeDropdown) => <ActionMenuContent options={options} onClick={closeDropdown} />}
        </ResponsiveActionDropdown>
      )}
    </>
  );
};
