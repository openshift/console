import type { CSSProperties, FC, ReactNode } from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertActionCloseButton,
  AlertActionLink,
  AlertGroup,
  AlertVariant,
  Button,
} from '@patternfly/react-core';
import { RhUiMinusIcon } from '@patternfly/react-icons';
import { useTranslation } from 'react-i18next';
import type {
  ToastContextValues,
  ToastOptions,
} from '@console/dynamic-plugin-sdk/src/extensions/console-types';
import {
  getOverflowCount,
  getVisibleToasts,
  normalizeToastOptions,
} from '@console/shared/src/components/toast/toastDisplayUtils';
import type {
  ToastNotification,
  ToastRenderOptions,
} from '@console/shared/src/components/toast/types';
import {
  DEFAULT_MAX_DISPLAYED_TOASTS,
  DEFAULT_MAX_NOTIFICATION_HISTORY,
  DEFAULT_TOAST_DRAWER_GROUP,
} from '@console/shared/src/components/toast/types';
import { NotificationHistoryContext } from './NotificationHistoryContext';
import { ToastContext } from './ToastContext';

interface InternalToastProviderProps {
  children?: ReactNode;
  isNotificationDrawerExpanded?: boolean;
  maxDisplayed?: number;
  onNotificationDrawerOpen?: () => void;
}

/** Stable reference to append toast alerts to the document body */
const appendTo = () => document.body;

// PatternFly toasts default to z-index 2xl, above modal dialogs (xl) and their
// backdrops (lg). Keep them just above the masthead (md) so an open modal stays
// readable and clickable. https://issues.redhat.com/browse/OCPBUGS-139146
const toastAlertGroupStyle = {
  '--pf-v6-c-alert-group--m-toast--ZIndex': 'calc(var(--pf-t--global--z-index--md) + 1)',
} as CSSProperties;

const toToastNotification = (toast: ToastRenderOptions): ToastNotification => ({
  ...toast,
  timestamp: Date.now(),
  isRead: false,
  drawerGroup: toast.drawerGroup ?? DEFAULT_TOAST_DRAWER_GROUP,
});

/** Owns toast alerts and notification history, retaining minimization when persistent toasts update. */
export const InternalToastProvider: FC<InternalToastProviderProps> = ({
  children,
  isNotificationDrawerExpanded = false,
  maxDisplayed = DEFAULT_MAX_DISPLAYED_TOASTS,
  onNotificationDrawerOpen,
}) => {
  const { t } = useTranslation('console-app');
  const [toasts, setToasts] = useState<ToastRenderOptions[]>([]);
  const [notifications, setNotifications] = useState<ToastNotification[]>([]);
  const toastIdCounterRef = useRef(0);
  const minimizedToastIds = useRef(new Set<string>());

  /** Removes an alert and its minimization state while retaining notification history. */
  const removeToast = useCallback((id: string) => {
    minimizedToastIds.current.delete(id);
    setToasts((state) => {
      const index = state.findIndex((toast) => toast.id === id);
      if (index !== -1) {
        const toast = state[index];
        if (toast.onRemove) {
          toast.onRemove(toast.id);
        }
        return [...state.slice(0, index), ...state.slice(index + 1, state.length)];
      }
      return state;
    });
    setNotifications((state) => state.filter((notification) => notification.id !== id));
  }, []);

  const clearVisibleToasts = useCallback(() => {
    setToasts([]);
  }, []);

  /** Adds or updates an alert and history entry without restoring a minimized persistent alert. */
  const addToast = useCallback(
    (toast: ToastOptions) => {
      const clone: ToastRenderOptions = normalizeToastOptions({
        id: toast.id || `toast-${++toastIdCounterRef.current}`,
        ...toast,
      });

      setNotifications((state) => {
        if (clone.persistInDrawer !== true) {
          return state;
        }
        const notification = toToastNotification(clone);
        const next = [notification, ...state.filter((item) => item.id !== notification.id)];
        return next.slice(0, DEFAULT_MAX_NOTIFICATION_HISTORY);
      });

      if (!isNotificationDrawerExpanded && !minimizedToastIds.current.has(clone.id)) {
        setToasts((state) => {
          const index = state.findIndex((item) => item.id === clone.id);
          if (index !== -1) {
            return [clone, ...state.slice(0, index), ...state.slice(index + 1, state.length)];
          }
          return [clone, ...state];
        });
      }

      return clone.id;
    },
    [isNotificationDrawerExpanded],
  );

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((state) =>
      state.map((notification) =>
        notification.id === id ? { ...notification, isRead: true } : notification,
      ),
    );
  }, []);

  const markNotificationUnread = useCallback((id: string) => {
    setNotifications((state) =>
      state.map((notification) =>
        notification.id === id ? { ...notification, isRead: false } : notification,
      ),
    );
  }, []);

  /** Hides a persistent alert while keeping its notification history available. */
  const minimizeToast = useCallback((id: string) => {
    let canMinimize = false;
    setToasts((state) => {
      const toast = state.find((item) => item.id === id);
      canMinimize = toast?.persistInDrawer === true;
      if (canMinimize) minimizedToastIds.current.add(id);
      return canMinimize ? state.filter((item) => item.id !== id) : state;
    });
    if (canMinimize) {
      setNotifications((state) =>
        state.map((notification) =>
          notification.id === id ? { ...notification, isRead: false } : notification,
        ),
      );
    }
  }, []);

  const clearNotification = useCallback(
    (id: string) => {
      setNotifications((state) => {
        const notification = state.find((item) => item.id === id);
        notification?.onClose?.();
        return state.filter((item) => item.id !== id);
      });
      removeToast(id);
    },
    [removeToast],
  );

  /** Clears notification history and retained minimization state. */
  const clearAllNotifications = useCallback(() => {
    minimizedToastIds.current.clear();
    setNotifications((state) => {
      state.forEach((notification) => notification.onClose?.());
      return [];
    });
    clearVisibleToasts();
  }, [clearVisibleToasts]);

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((state) => state.map((notification) => ({ ...notification, isRead: true })));
  }, []);

  const unreadCount = useMemo(
    () => notifications.filter((notification) => !notification.isRead).length,
    [notifications],
  );

  const hasUnreadDangerNotifications = useMemo(
    () =>
      notifications.some(
        (notification) => !notification.isRead && notification.variant === AlertVariant.danger,
      ),
    [notifications],
  );

  const overflowMessage = useMemo(() => {
    const overflow = getOverflowCount(toasts, maxDisplayed);
    if (overflow > 0) {
      return t('View {{count}} more notification', { count: overflow });
    }
    return '';
  }, [maxDisplayed, t, toasts]);

  const onOverflowClick = useCallback(() => {
    clearVisibleToasts();
    onNotificationDrawerOpen?.();
  }, [clearVisibleToasts, onNotificationDrawerOpen]);

  const toastController = useMemo<ToastContextValues>(
    () => ({
      addToast,
      removeToast,
      minimizeToast,
    }),
    [addToast, removeToast, minimizeToast],
  );

  const notificationHistoryController = useMemo(
    () => ({
      notifications,
      unreadCount,
      hasUnreadDangerNotifications,
      markNotificationRead,
      markNotificationUnread,
      clearNotification,
      clearAllNotifications,
      markAllNotificationsRead,
    }),
    [
      clearAllNotifications,
      clearNotification,
      hasUnreadDangerNotifications,
      markAllNotificationsRead,
      markNotificationRead,
      markNotificationUnread,
      notifications,
      unreadCount,
    ],
  );

  const visibleToasts = useMemo(
    () => getVisibleToasts(toasts, maxDisplayed),
    [maxDisplayed, toasts],
  );

  return (
    <ToastContext.Provider value={toastController}>
      <NotificationHistoryContext.Provider value={notificationHistoryController}>
        {children}
        {!isNotificationDrawerExpanded && toasts.length > 0 ? (
          <AlertGroup
            data-test="toast-notifications"
            appendTo={appendTo}
            isToast
            isLiveRegion
            overflowMessage={overflowMessage}
            onOverflowClick={onOverflowClick}
            style={toastAlertGroupStyle}
          >
            {visibleToasts.map((toast) => {
              const minimizeAsIconButton =
                toast.minimizable && toast.persistInDrawer && !toast.dismissible;

              return (
                <Alert
                  key={toast.id}
                  title={toast.title}
                  variant={toast.variant}
                  timeout={toast.timeout}
                  onTimeout={() => removeToast(toast.id)}
                  data-test={toast.dataTest || `${toast.title} alert`}
                  actionClose={
                    toast.dismissible ? (
                      <AlertActionCloseButton
                        onClose={() => {
                          toast.onClose && toast.onClose();
                          removeToast(toast.id);
                        }}
                      />
                    ) : minimizeAsIconButton ? (
                      <Button
                        variant="plain"
                        aria-label={t('Minimize alert: {{title}}', { title: toast.title })}
                        icon={<RhUiMinusIcon />}
                        onClick={() => minimizeToast(toast.id)}
                        data-test={
                          toast.dataTest ? `${toast.dataTest}-minimize` : 'toast-minimize-action'
                        }
                      />
                    ) : undefined
                  }
                  actionLinks={
                    toast.actions?.length > 0 ? (
                      <>
                        {toast.actions.map((action) => (
                          <AlertActionLink
                            key={action.label}
                            onClick={() => {
                              if (action.minimize) {
                                minimizeToast(toast.id);
                              } else if (action.dismiss) {
                                removeToast(toast.id);
                              }
                              action.callback();
                            }}
                            component={action.component}
                            data-test={
                              action.dataTest ||
                              (action.minimize ? 'toast-minimize-action-link' : 'toast-action')
                            }
                          >
                            {action.label}
                          </AlertActionLink>
                        ))}
                      </>
                    ) : undefined
                  }
                >
                  {toast.content}
                </Alert>
              );
            })}
          </AlertGroup>
        ) : null}
      </NotificationHistoryContext.Provider>
    </ToastContext.Provider>
  );
};
