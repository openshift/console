import type { ComponentProps, MouseEvent, ComponentType, FC } from 'react';
import { useContext, useState, useCallback } from 'react';
import type { GraphElement } from '@patternfly/react-topology';
import { ElementContext, ContextMenu } from '@patternfly/react-topology';
import { observer } from 'mobx-react';
import { ActionServiceProvider } from '@console/shared/src/components/actions/ActionServiceProvider';
import type { ActionContext } from '@console/shared/src/components/actions/types';
import { createContextMenuItems } from '../../../actions/contextMenuActions';

type Reference = ComponentProps<typeof ContextMenu>['reference'];

interface WithContextMenuProps {
  onContextMenu: (e: MouseEvent) => void;
  contextMenuOpen: boolean;
}

const withContextMenu =
  <E extends GraphElement>(
    actionContext: (element: E) => ActionContext,
    container?: Element | null | undefined | (() => Element),
    className?: string,
    atPoint: boolean = true,
  ) =>
  <P extends WithContextMenuProps>(WrappedComponent: ComponentType<Partial<P>>) => {
    const Component: FC<Omit<P, keyof WithContextMenuProps>> = (props) => {
      const element = useContext(ElementContext);
      const [reference, setReference] = useState<Reference | null>(null);
      const onContextMenu = useCallback((e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setReference(
          atPoint
            ? {
                x: e.pageX,
                y: e.pageY,
              }
            : e.currentTarget,
        );
      }, []);

      // Recomputed every render while the menu is open: ActionServiceProvider
      // re-runs provider hooks only when the context prop identity changes
      const actionContextValue = reference ? actionContext(element as E) : null;

      return (
        <>
          <WrappedComponent
            {...(props as any)}
            onContextMenu={onContextMenu}
            contextMenuOpen={!!reference}
          />
          {actionContextValue ? (
            <ActionServiceProvider context={actionContextValue}>
              {({ options, loaded }) =>
                loaded ? (
                  <ContextMenu
                    reference={reference}
                    container={container}
                    className={className}
                    open
                    onRequestClose={() => setReference(null)}
                  >
                    {createContextMenuItems(options)}
                  </ContextMenu>
                ) : null
              }
            </ActionServiceProvider>
          ) : null}
        </>
      );
    };
    Component.displayName = `withContextMenu(${
      WrappedComponent.displayName || WrappedComponent.name
    })`;
    return observer(Component);
  };

export default withContextMenu;
