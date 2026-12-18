import type {
  ComponentType,
  ReactNode,
  SetStateAction,
  Dispatch,
  ElementType,
  ReactElement,
} from 'react';
import type { K8sResourceCommon, ObjectMetadata } from '@openshift/api-types';
import type {
  Extension,
  ExtensionPredicate,
  LoadedAndResolvedExtension,
} from '@openshift/dynamic-plugin-sdk';
import type { QuickStartContextValues } from '@patternfly/quickstarts';
import type { CodeEditorProps as PfCodeEditorProps } from '@patternfly/react-code-editor';
import type { ResponsiveActionProps } from '@patternfly/react-component-groups';
import type { AlertVariant, ButtonProps } from '@patternfly/react-core';
import type { DataViewTh } from '@patternfly/react-data-view/dist/esm/DataViewTable/DataViewTable';
import type {
  ICell,
  OnSelect,
  SortByDirection,
  TableGridBreakpoint,
  ThProps,
  TdProps,
} from '@patternfly/react-table';
import type { TFunction } from 'i18next';
import type * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import type { To } from 'react-router';
import type {
  ExtensionK8sGroupKindModel,
  K8sModel,
  K8sVerb,
  MatchLabels,
  PrometheusEndpoint,
  PrometheusLabels,
  PrometheusValue,
  Selector,
} from '../api/common-types';
import type { Action } from './actions';
import type { CustomDataSource } from './dashboard-data-source';

export type {
  ManagedFieldsEntry,
  OwnerReference,
  ObjectMetadata,
  K8sResourceCommon,
} from '@openshift/api-types';

export type ObjectReference = {
  kind?: string;
  namespace?: string;
  name?: string;
  uid?: string;
  apiVersion?: string;
  resourceVersion?: string;
  fieldPath?: string;
};

export type K8sResourceKind = K8sResourceCommon & {
  spec?: {
    selector?: Selector | MatchLabels;
    [key: string]: any;
  };
  status?: { [key: string]: any };
  data?: { [key: string]: any };
};

export type AccessReviewResourceAttributes = {
  group?: string;
  resource?: string;
  subresource?: string;
  verb?: K8sVerb;
  name?: string;
  namespace?: string;
};

/**
 * @deprecated Use K8sGroupVersionKind type instead. Support for type K8sResourceKindReference will be removed in a future release.
 * @see K8sGroupVersionKind
 * GroupVersionKind unambiguously identifies a kind.
 * https://godoc.org/k8s.io/apimachinery/pkg/runtime/schema#GroupVersionKind
 * TODO: Change this to a regex-type if it ever becomes a thing (https://github.com/Microsoft/TypeScript/issues/6579)
 */
export type GroupVersionKind = string;

/**
 * The canonical, unique identifier for a Kubernetes resource type.
 * Maintains backwards-compatibility with references using the `kind` string field.
 */
export type K8sResourceKindReference = string;

export type K8sGroupVersionKind = { group?: string; version: string; kind: string };

/** Inventory counts grouped by severity, with optional filters for resource list links. */
export interface StatusGroup {
  [key: string]: {
    filterType?: string;
    statusIDs: string[];
    count: number;
  };
}

export type StatusGroupMapper<
  T extends K8sResourceCommon = K8sResourceCommon,
  R extends { [key: string]: K8sResourceCommon[] } = { [key: string]: K8sResourceCommon[] },
> = (resources: T[], additionalResources?: R) => StatusGroup;

export enum HealthState {
  OK = 'OK',
  ERROR = 'ERROR',
  WARNING = 'WARNING',
  LOADING = 'LOADING',
  UNKNOWN = 'UNKNOWN',
  UPDATING = 'UPDATING',
  PROGRESS = 'PROGRESS',
  UPGRADABLE = 'UPGRADABLE',
  NOT_AVAILABLE = 'NOT_AVAILABLE',
}

// Only covers range and instant vector responses for now.
export type PrometheusResult = {
  metric: PrometheusLabels;
  values?: PrometheusValue[];
  value?: PrometheusValue;
};

export type PrometheusData = {
  resultType: 'matrix' | 'vector' | 'scalar' | 'string';
  result: PrometheusResult[];
};

export type PrometheusResponse = {
  status: string;
  data: PrometheusData;
  errorType?: string;
  error?: string;
  warnings?: string[];
};

export type PrometheusPollProps = {
  /** Delay between polling requests */
  delay?: number;
  /** One of the well-defined Prometheus API endpoints */
  endpoint: PrometheusEndpoint;
  namespace?: string;
  /** Prometheus query, polling is skipped when empty or undefined */
  query?: string;
  /**
   * Allow sending the query as a form-encoded POST body when it does not fit in a URL.
   * Use only on admin-only dashboards: the monitoring API's RBAC proxy maps POST to the
   * "create" verb, which view-only users are not granted.
   */
  usePost?: boolean;
  /** A search parameter */
  timeout?: string;
  /** A vector-query search parameter */
  endTime?: number;
  /** A vector-query search parameter */
  samples?: number;
  /** A vector-query search parameter */
  timespan?: number;
  /** An object used to facilitate fetching from different data sources. */
  customDataSource?: CustomDataSource;
};

export type UsePrometheusPoll = (
  props: PrometheusPollProps,
) => [PrometheusResponse | undefined, boolean, unknown];

export type WatchK8sResource = {
  /** @deprecated Use groupVersionKind instead. The kind property will be removed in a future release. */
  kind?: K8sResourceKindReference;
  groupVersionKind?: K8sGroupVersionKind;
  name?: string;
  namespace?: string;
  isList?: boolean;
  selector?: Selector;
  namespaced?: boolean;
  limit?: number;
  fieldSelector?: string;
  optional?: boolean;
  partialMetadata?: boolean;
};

export type ResourcesObject = { [key: string]: K8sResourceCommon | K8sResourceCommon[] };

export type WatchK8sResultsObject<R extends K8sResourceCommon | K8sResourceCommon[]> = {
  data: R;
  loaded: boolean;
  loadError: any;
};

export type WatchK8sResults<R extends ResourcesObject> = {
  [k in keyof R]: WatchK8sResultsObject<R[k]>;
};

export type WatchK8sResources<R extends ResourcesObject> = {
  [k in keyof R]: WatchK8sResource;
};

export type WatchK8sResourcesGeneric = {
  [key: string]: {
    model?: ExtensionK8sGroupKindModel;
    opts?: Partial<WatchK8sResource>;
  };
};

/**
 * WatchK8sResource with a `prop` field that serves as a key to identify
 * this resource in multi-resource watch results. Used by dashboard extensions
 * and legacy components that watch multiple K8s resources simultaneously.
 */
export type WatchK8sResourceWithProp = WatchK8sResource & {
  prop: string;
};

export type WatchK8sResult<R extends K8sResourceCommon | K8sResourceCommon[]> = [R, boolean, any];

/**
 * @deprecated Use WatchK8sResource with useK8sWatchResource hook instead.
 * FirehoseResource will be removed in a future release.
 * @see WatchK8sResource
 */
export type FirehoseResource = {
  kind: K8sResourceKindReference;
  name?: string;
  namespace?: string;
  isList?: boolean;
  selector?: Selector;
  prop: string;
  namespaced?: boolean;
  optional?: boolean;
  limit?: number;
  fieldSelector?: string;
};

/**
 * @deprecated Use WatchK8sResultsObject instead. FirehoseResult will be removed in a future release.
 * @see WatchK8sResultsObject
 */
export type FirehoseResult<
  R extends K8sResourceCommon | K8sResourceCommon[] = K8sResourceCommon[],
> = {
  loaded: boolean;
  loadError: string;
  optional?: boolean;
  data: R;
  kind?: string;
};

/**
 * @deprecated Use WatchK8sResults instead. FirehoseResourcesResult will be removed in a future release.
 * @see WatchK8sResults
 */
export type FirehoseResourcesResult = {
  [key: string]: FirehoseResult<K8sResourceCommon | K8sResourceCommon[]>;
};

export type UseK8sWatchResource = <R extends K8sResourceCommon | K8sResourceCommon[]>(
  initResource: WatchK8sResource | null,
) => WatchK8sResult<R>;

export type UseK8sWatchResources = <R extends ResourcesObject>(
  initResources: WatchK8sResources<R>,
) => WatchK8sResults<R>;

export type UseResolvedExtensions = <E extends Extension>(
  ...predicates: ExtensionPredicate<E>[]
) => [LoadedAndResolvedExtension<E>[], boolean, any[]];

export type GetSegmentAnalytics = () => {
  // TODO: use proper Segment Analytics API type
  analytics: Record<string, (...args: any) => any>;
  analyticsEnabled: boolean;
};

/**
 * A custom wrapper around `fetch` that adds console-specific headers and allows for retries and timeouts.
 * It also validates the response status code and throws an appropriate error or logs out the user if required.
 * @param url - The URL to fetch
 * @param options - The options to pass to fetch
 * @param timeout - The timeout in milliseconds
 * @returns A promise that resolves to the response.
 */
export type ConsoleFetch = (
  url: string,
  options?: RequestInit,
  timeout?: number,
) => Promise<Response>;

export type ConsoleFetchJSON<T = any> = {
  /**
   * A custom wrapper around `fetch` that adds console-specific headers and allows for retries and timeouts.
   * It also validates the response status code and throws an appropriate error or logs out the user if required.
   * It returns the response as a JSON object.
   * Uses consoleFetch internally.
   * @param url The URL to fetch
   * @param method  The HTTP method to use. Defaults to GET
   * @param options The options to pass to fetch
   * @param timeout The timeout in milliseconds
   * @returns A promise that resolves to the response as text or JSON object.
   */
  (url: string, method?: string, options?: RequestInit, timeout?: number): Promise<T>;
  /**
   * A custom DELETE method of consoleFetchJSON.
   * It sends an optional JSON object as the body of the request and adds extra headers for patch request.
   * @param url The URL to delete the object
   * @param json The JSON to delete the object
   * @param options The options to pass to fetch
   * @param timeout The timeout in milliseconds
   */
  delete(url: string, json?: any, options?: RequestInit, timeout?: number): Promise<T>;
  /**
   * A custom POST method of consoleFetchJSON.
   * It sends the JSON object as the body of the request.
   * @param url The URL to post the object
   * @param json The JSON to POST the object
   * @param options The options to pass to fetch
   * @param timeout The timeout in milliseconds
   */
  post(url: string, json: any, options?: RequestInit, timeout?: number): Promise<T>;
  /**
   * A custom PUT method of consoleFetchJSON.
   * It sends the JSON object as the body of the request.
   * @param url The URL to put the object
   * @param json The JSON to PUT the object
   * @param options The options to pass to fetch
   * @param timeout The timeout in milliseconds
   */
  put(url: string, json: any, options?: RequestInit, timeout?: number): Promise<T>;
  /**
   * A custom PATCH method of consoleFetchJSON.
   * It sends the JSON object as the body of the request.
   * @param url The URL to patch the object
   * @param json The JSON to PATCH the object
   * @param options The options to pass to fetch
   * @param timeout The timeout in milliseconds
   */
  patch(url: string, json: any, options?: RequestInit, timeout?: number): Promise<T>;
};

/**
 * A custom wrapper around `fetch` that adds console-specific headers and allows for retries and timeouts.
 * It also validates the response status code and throws an appropriate error or logs out the user if required.
 * It returns the response as a text.
 * Uses `consoleFetch` internally.
 * @param url The URL to fetch
 * @param options The options to pass to fetch
 * @param timeout The timeout in milliseconds
 * @returns A promise that resolves to the response as text or JSON object.
 */
export type ConsoleFetchText<T = any> = (...args: Parameters<ConsoleFetch>) => Promise<T>;

/**
 * Headers that are added to all requests made by consoleFetch and consoleFetchJSON.
 *
 * These headers are used for impersonation and CSRF protection.
 */
export type ConsoleRequestHeaders = {
  'Impersonate-Group'?: string | string[];
  'Impersonate-User'?: string;
  'X-CSRFToken'?: string;
};

/**
 * A function that creates impersonation headers for API requests using current redux state.
 * @returns an object containing the appropriate impersonation requst headers, based on redux state
 */
export type GetConsoleRequestHeaders = () => ConsoleRequestHeaders;

/**
 * Normalizes console headers to be compatible with fetch API's HeadersInit.
 * Converts array values (like Impersonate-Group) to a format that fetch() accepts.
 * @param headers - Headers object that may contain array values
 * @returns Normalized headers object with only string values
 */
export type NormalizeConsoleHeaders = (
  headers: Record<string, string | string[] | undefined>,
) => Record<string, string>;

export type ConsoleTFunction = TFunction | ((key: string, options?: any) => string);

/* Horizontal Nav Types */
export type NavPage = {
  href?: string;
  path?: string;
  name: string;
  component: ComponentType;
};

export type HorizontalNavProps = {
  resource?: K8sResourceCommon;
  pages: NavPage[];
  customData?: object;
  contextId?: string;
};

export type TableColumn<D> = ICell & {
  title: string;
  id: string;
  additional?: boolean;
  sort?: ((data: D[], sortDirection: SortByDirection) => D[]) | string;
};

export type RowProps<D, R extends any = {}> = {
  obj: D;
  rowData: R;
  activeColumnIDs: Set<string>;
  index: number;
  onSelect?: OnSelect;
};

/**
 * @deprecated Used only by the deprecated `VirtualizedTable` component. Will be removed in a future release.
 * @see VirtualizedTableProps
 */
export type OnRowsRendered = (params: any) => void;

/**
 * @deprecated Use `ConsoleDataViewProps` with `ConsoleDataView` instead. `VirtualizedTableProps` will be
 * removed in a future release.
 * @see ConsoleDataViewProps
 */
export type VirtualizedTableProps<D, R extends any = {}> = {
  data: D[];
  unfilteredData: D[];
  loaded: boolean;
  loadError: any;
  columns: TableColumn<D>[];
  Row: ComponentType<RowProps<D, R>>;
  NoDataEmptyMsg?: ComponentType<{}>;
  EmptyMsg?: ComponentType<{}>;
  scrollNode?: () => HTMLElement;
  onSelect?: OnSelect;
  allRowsSelected?: boolean;
  canSelectAll?: boolean;
  label?: string;
  'aria-label'?: string;
  gridBreakPoint?: TableGridBreakpoint;
  rowData?: R;
  mock?: boolean;
  sortColumnIndex?: number;
  sortDirection?: SortByDirection;
  csvData?: string;
  onRowsRendered?: OnRowsRendered;
};

/**
 * @deprecated Use `ConsoleDataViewFC` with `ConsoleDataView` instead. `VirtualizedTableFC` will be removed
 * in a future release.
 * @see ConsoleDataViewFC
 */
export type VirtualizedTableFC = <D, R extends any = {}>(
  props: VirtualizedTableProps<D, R>,
) => ReactNode;

/**
 * @deprecated Used only by the deprecated `TableData` component, for rendering cells within the deprecated
 * `VirtualizedTable`. Will be removed in a future release.
 */
export type TableDataProps = {
  id: string;
  activeColumnIDs: Set<string>;
  className?: string;
  children?: ReactNode;
};

export type UseActiveColumns = <D = any>({
  columns,
  showNamespaceOverride,
  columnManagementID,
}: {
  columns: TableColumn<D>[];
  showNamespaceOverride: boolean;
  columnManagementID: string;
}) => [TableColumn<D>[], boolean];

/**
 * Base filter state used by `ConsoleDataView` for its built-in name and label filters.
 * Extend this type with `TFilters` to add custom filter fields for use with
 * `additionalFilterNodes` and `matchesAdditionalFilters`. Both fields are optional since a
 * `TFilters` that hides the built-in filters with `hideNameLabelFilters` has no need for them.
 * @example
 * ```ts
 * interface PodFilters extends ResourceFilters {
 *   status: string;
 * }
 * ```
 */
export interface ResourceFilters {
  /**
   * (optional) The current value of the name filter text input. Matched against the name
   * returned by `getObjectMetadata` as well as, for Kubernetes resources, the
   * `openshift.io/display-name` annotation.
   */
  name?: string;
  /** (optional) The current value of the label filter text input, as a comma-separated list of `key=value` pairs, all of which must match. */
  label?: string;
}

/**
 * Metadata extracted from a data item, used by `ConsoleDataView`'s built-in name and label
 * filters. Returned by the `getObjectMetadata` callback in `ConsoleDataViewProps`.
 * @example
 * ```ts
 * const getObjectMetadata = (pdb: PodDisruptionBudgetKind): ResourceMetadata => ({
 *   name: pdb.metadata.name,
 *   labels: pdb.metadata.labels,
 * });
 * ```
 */
export interface ResourceMetadata {
  /** The name to match against the name filter. */
  name: string;
  /** (optional) The labels to match against the label filter. */
  labels?: { [key: string]: string };
}

/**
 * Header props a `ConsoleDataViewColumn` may customize. Console owns the header content,
 * sorting, selection, and responsive label. Use the column's `tooltip` for help content;
 * `info` can customize its presentation. Explicit styling props override role defaults.
 */
export type ConsoleDataViewHeaderProps = Omit<
  ThProps,
  'children' | 'sort' | 'select' | 'dataLabel' | 'info'
> & {
  /** Presentation options for the help tooltip supplied by the column's `tooltip`. */
  info?: Omit<NonNullable<ThProps['info']>, 'tooltip'>;
};

/** Column header options excluding the content and behaviors managed by Console. */
export type ConsoleDataViewTh = Omit<
  Partial<Extract<DataViewTh, { cell: ReactNode }>>,
  'cell' | 'props'
> & {
  /** Header props. Row cell props are supplied separately by the cell renderer. */
  props?: ConsoleDataViewHeaderProps;
};

/**
 * Defines a single column for `ConsoleDataView`.
 * @example
 * ```ts
 * const columns: ConsoleDataViewColumn<PodDisruptionBudgetKind>[] = [
 *   {
 *     id: 'name',
 *     type: 'name',
 *   },
 * ];
 * ```
 */
export interface ConsoleDataViewColumn<TData = unknown> extends ConsoleDataViewTh {
  /** Unique identifier for the column, used to match up cells returned by `getDataViewRows`. */
  id: string;
  /** Applies built-in column behavior and header and row cell props. Name and namespace headers and row cells default to `modifier: 'nowrap'`. Explicit header props and row cell props override their respective defaults independently. An `actions` column uses resource action providers for a Kubernetes resource row when its row cell is omitted or has no `cell`; `cell: null` suppresses the default. A namespace column is hidden in a single project unless `showNamespaceOverride` is set, regardless of its ID. A name column is untoggleable through column management regardless of its ID, gets its `data-test` from the row name, and is offset automatically when a selection column is present. */
  type?: 'name' | 'namespace' | 'actions' | 'selection' | 'sticky';
  /** The column header text. Defaults to translated `Name` or `Namespace` for those column types, and an empty string for other types. Explicit titles, including an empty string, take precedence. An empty title does not affect visibility or imply an actions column; supply an accessible header label through `props['aria-label']` or `props.screenReaderText`. */
  title?: string;
  /** (optional) Content shown in a help tooltip beside the column header. */
  tooltip?: ReactNode;
  /** (optional) A dot-delimited property path to sort by, or a function that sorts the filtered data for this column. Defaults to `metadata.name` for `name` columns and `metadata.namespace` for `namespace` columns. Other column types are unsortable by default. Set `false` to disable sorting; custom row shapes can supply a different path or function. */
  sort?: false | string | ((filteredData: TData[], sortDirection: SortByDirection) => TData[]);
  /** (optional) Whether the column is initially visible before the user saves column preferences. Defaults to `true` for built-in columns and `false` for extension columns. Actions and selection columns always remain visible. */
  defaultVisible?: boolean;
}

/** A cell matched to a `ConsoleDataViewColumn` by its ID, independently of array order. */
export interface ConsoleDataViewCell {
  /** The ID of the column this cell belongs to. */
  id: string;
  /** Cell content. Omit it for an `actions` column to use resource action providers; `null` suppresses the default. Other omitted content renders empty. */
  cell?: ReactNode;
  /** PatternFly row cell props */
  props?: TdProps & { 'data-test'?: string };
}

/**
 * A row of cells for `ConsoleDataView`, as returned by `GetDataViewRows`. Cells may be
 * returned in any order; Console matches their IDs to the active columns. Return at most
 * one cell per column ID. Unknown IDs are ignored and omitted cells render empty, except
 * that an omitted `actions` cell uses resource action providers for Kubernetes resources.
 */
export type ConsoleDataViewRow = ConsoleDataViewCell[];

/**
 * Transforms a page of row data into `ConsoleDataView` table rows.
 * @param data - The current page of row data, each entry wrapping a data item along with row-level metadata.
 * @param columns - The active built-in columns to render. Console supplies selection and extension cells separately.
 * @returns An array of rows, one per entry in `data`, each an array of cells matched to `columns` by ID. Cell order does not affect placement.
 * @example
 * ```tsx
 * const getDataViewRows: GetDataViewRows<PodDisruptionBudgetKind> = (data, columns) =>
 *   data.map(({ obj: pdb }) => {
 *     const resourceKind = referenceForModel(PodDisruptionBudgetModel);
 *     return columns.map(({ id }) => ({
 *       id,
 *       cell:
 *         id === 'name' ? (
 *           <ResourceLink kind={resourceKind} name={pdb.metadata.name} namespace={pdb.metadata.namespace} />
 *         ) : (
 *           DASH
 *         ),
 *     }));
 *   });
 * ```
 */
export type GetDataViewRows<TData, TCustomRowData = unknown> = (
  data: RowProps<TData, TCustomRowData>[],
  columns: ConsoleDataViewColumn<TData>[],
) => ConsoleDataViewRow[];

/** Selection state and operations supplied to a `ConsoleDataView` bulk action. */
export interface ConsoleDataViewSelectionActions<TData> {
  /** Selected items matching the table's current filters. */
  matchingSelectedItems: TData[];
  /** Clears every selection, including items hidden by the current filters. */
  clearSelection: () => void;
  /** Deselects the given item IDs, for example after a partially successful bulk action. */
  deselect: (itemIds: string[]) => void;
}

/**
 * Props for the `ConsoleDataView` component: a table for displaying, filtering, sorting, and
 * paginating a list of resources, based on PatternFly's
 * [Data view](https://www.patternfly.org/extensions/data-view/overview).
 * @example
 * ```tsx
 * <ConsoleDataView<PodDisruptionBudgetKind>
 *   id={PodDisruptionBudgetModel}
 *   label={PodDisruptionBudgetModel.labelPlural}
 *   data={data}
 *   loaded={loaded}
 *   columns={columns}
 *   getDataViewRows={getDataViewRows}
 * />
 * ```
 */
export interface ConsoleDataViewProps<
  TData,
  TCustomRowData = unknown,
  TFilters extends ResourceFilters = ResourceFilters,
> {
  /** A model, group/version/kind, or string ID used for column management, matching `console.dataview/table-column` extensions, and saving resizable column widths. */
  id: K8sModel | K8sGroupVersionKind | string;
  /** (optional) A label describing the type of resource displayed. Used in empty state messages and the table's `aria-label`. */
  label?: string;
  /** The array of data items to display in the table. */
  data: TData[];
  /** Flag indicating whether `data` has finished loading. */
  loaded: boolean;
  /** (optional) An error encountered while loading `data`. */
  loadError?: unknown;
  /** The column definitions for the table. */
  columns: ConsoleDataViewColumn<TData>[];
  /** (optional) Initial values for custom string or string-array fields added via `TFilters`, and/or the built-in name and label filters. Declare every custom key here, using `''` or `[]` for inactive filters, so it participates in URL synchronization and clearing. Strings use one URL parameter and arrays use repeated parameters. The name and label filters otherwise default to empty. */
  initialFilters?: Partial<TFilters>;
  /** (optional) Additional filter elements to render alongside the built-in name and label filters. */
  additionalFilterNodes?: ReactNode[];
  /** (optional) Extracts the name and labels used by the built-in filters from a data item. Defaults to reading `metadata.name` and `metadata.labels` from a Kubernetes resource. The name filter additionally matches the `openshift.io/display-name` annotation, if present, regardless of this callback. */
  getObjectMetadata?: (obj: TData) => ResourceMetadata;
  /** (optional) Determines whether a data item matches any custom filters beyond the built-in name and label filters. */
  matchesAdditionalFilters?: (obj: TData, filters: TFilters) => boolean;
  /** Transforms the filtered, sorted, and paginated data into table rows. Selection and extension cells are added automatically and their columns are not passed to this callback. See `GetDataViewRows`. */
  getDataViewRows: GetDataViewRows<TData, TCustomRowData>;
  /** (optional) Additional data made available to each row via `RowProps.rowData`. */
  customRowData?: TCustomRowData;
  /** (optional) The `id` of the column to sort by before the user picks one. Defaults to the first column, or the first sortable column when a checkbox column is present, and is ignored if no column has this id. A `sortBy` URL parameter takes precedence; checkbox tables accept only sortable URL targets. Note that `sortBy` names its column by translated title, not by id. */
  defaultSortColumnId?: string;
  /** (optional) The direction to sort by before the user picks one. Defaults to ascending. An `orderBy` URL parameter takes precedence. */
  defaultSortDirection?: SortByDirection;
  /** (optional) If true, columns with `type: 'namespace'` are kept active regardless of column management selections or the active namespace, instead of being hidden. Has no effect unless a namespace column is included in `columns`. */
  showNamespaceOverride?: boolean;
  /** (optional) Hides both the name and label filters. */
  hideNameLabelFilters?: boolean;
  /** (optional) Hides only the label filter, keeping the name filter. The label filter is also omitted while `loaded` is `false`. */
  hideLabelFilter?: boolean;
  /** (optional) Rendered in place of the table when `data` is empty, letting a consumer explain what is missing and how to create the first resource. Defaults to a generic "No {{label}} found" message. Note that this does not apply when the data is non-empty but the active filters match nothing; that case always renders the built-in in-table empty message. */
  EmptyMsg?: ComponentType<unknown>;
  /** (optional) Renders an empty placeholder instead of the table. */
  mock?: boolean;
  /** (optional) Enables resizing and saved widths for columns with a title, and shows a reset action. Defaults to `true`. */
  isResizable?: boolean;
  /** Additional ResponsiveAction props to render inside ResponsiveActions, alongside the built-in column management and reset-column-widths actions. */
  additionalResponsiveActions?: (ResponsiveActionProps & { key: string })[];
  /** Additional content to display in the actions toolbar outside ResponsiveActions. */
  additionalToolbarContent?: ReactNode;
  /** Enables row selection. Console adds the checkbox column and manages selected IDs. Reserve the column ID `select` for this column. Selections persist across the table's filters and pages, but are removed when their items leave `data`. When the selected items are Kubernetes resources of one model, Console includes actions from that model's `console.action/resource-provider` bulk providers. */
  selection?: {
    /** Function to extract unique ID from an item for selection tracking. */
    getItemId: (item: TData) => string;
    /** (optional) Excludes items from row and select-all checkboxes. Defaults to all items. */
    isSelectable?: (item: TData) => boolean;
    /** (optional) Returns table-specific bulk actions for `matchingSelectedItems`, the selected items matching the current filters. These are shown before contributed resource bulk actions. The menu is disabled when no items are selected and hidden if neither this callback nor a matching bulk provider supplies actions. */
    getBulkActions?: (selection: ConsoleDataViewSelectionActions<TData>) => Action[];
  };
}

/**
 * The type of the `ConsoleDataView` component.
 * @param props - See `ConsoleDataViewProps`.
 */
export type ConsoleDataViewFC = <
  TData,
  TCustomRowData = any,
  TFilters extends ResourceFilters = ResourceFilters,
>(
  props: ConsoleDataViewProps<TData, TCustomRowData, TFilters>,
) => ReactElement;

// Swagger types
// Note: These types are duplicated from @console/internal/module/k8s/swagger
// to avoid circular dependency issues with the SDK package

/**
 * A single definition from a Kubernetes OpenAPI (Swagger) v2 schema document, describing the
 * shape of a resource or one of its nested properties.
 */
export interface SwaggerDefinition {
  /** (optional) All definitions in the document (including this one), present on the root definition returned by `definitionFor` so `$ref` values can be resolved. */
  definitions?: SwaggerDefinitions;
  /** (optional) Human-readable description of the resource or property, sourced from the Kubernetes API docs. */
  description?: string;
  /** (optional) The JSON schema type(s) of the property. */
  type?: string[] | string;
  /** (optional) The allowed string values, when the property is an enum. */
  enum?: string[];
  /** (optional) A JSON pointer, for example `#/definitions/io.k8s.api.core.v1.PodSpec`, to another definition. */
  $ref?: string;
  /** (optional) The definition for array items, when `type` is `array`. */
  items?: SwaggerDefinition;
  /** (optional) The names of required properties. */
  required?: string[];
  /** (optional) Definitions for each named property of the resource. */
  properties?: {
    [prop: string]: SwaggerDefinition;
  };
}

/**
 * A map of Kubernetes OpenAPI (Swagger) v2 definitions, keyed by fully-qualified definition
 * name (for example `io.k8s.api.core.v1.Pod`).
 */
export interface SwaggerDefinitions {
  [name: string]: SwaggerDefinition;
}

/**
 * Looks up the OpenAPI (Swagger) schema definition for a given Kubernetes model.
 *
 * Results are memoized per model and never invalidated, so a call made before the OpenAPI
 * schema has finished loading permanently caches a `null`/empty result for that model, even
 * after the schema becomes available. Prefer calling this after data consumed via
 * `useK8sModels` or a resource watch confirms the API is reachable, or in response to the
 * `console_swagger_refresh` window event.
 * @param model - The Kubernetes model to look up.
 * @returns The `SwaggerDefinition` for the model, with its `definitions` property populated
 * with every definition in the document so that `$ref` values can be resolved. Returns `null`
 * if the OpenAPI schema has not been fetched yet, or an object with a populated `definitions`
 * property but no other fields if the model's definition could not be found.
 * @example
 * ```ts
 * const definition = definitionFor(PodModel);
 * const specDescription = definition?.properties?.spec?.description;
 * ```
 */
export type DefinitionFor = (model: K8sModel) => SwaggerDefinition | null;

export type ListPageHeaderProps = {
  /** A badge that is displayed next to the title of the heading */
  badge?: ReactNode;
  /** A primary action that is always rendered. */
  children?: ReactNode;
  /** An alert placed below the heading in the same PageSection. */
  helpAlert?: ReactNode;
  /** A subtitle placed below the title. */
  helpText?: ReactNode;
  /**
   * The "Add to favourites" button is shown by default while in the admin perspective.
   * This prop allows you to hide the button. It should be hidden when `ListPageHeader`
   * is not the primary page header to avoid having multiple favourites buttons.
   */
  hideFavoriteButton?: boolean;
  /** The heading title. If no title is set, only the `children`, `badge`, and `helpAlert` props will be rendered */
  title: string;
};

export type CreateWithPermissionsProps = {
  createAccessReview?: {
    groupVersionKind: K8sResourceKindReference | K8sGroupVersionKind;
    namespace?: string;
  };
  children?: ReactNode;
};

export type ListPageCreateProps = CreateWithPermissionsProps & {
  groupVersionKind: K8sResourceKindReference | K8sGroupVersionKind;
  children?: ReactNode;
};

export type ListPageCreateLinkProps = CreateWithPermissionsProps & {
  to: string;
  children?: ReactNode;
};

export type ListPageCreateButtonProps = CreateWithPermissionsProps & ButtonProps;

export type ListPageCreateDropdownProps = CreateWithPermissionsProps & {
  items: {
    [key: string]: ReactNode;
  };
  onClick: (item: string) => void;
  children?: ReactNode;
};

export type RowFilterItem = {
  id: string;
  title: string;
  hideIfEmpty?: string;
};

export type FilterValue = {
  selected?: string[];
  all?: string[];
};

type RowFilterBase<R> = {
  filterGroupName: string;
  type: string;
  items: RowFilterItem[];
  filter: (input: FilterValue, obj: R) => boolean;
  defaultSelected?: string[];
};

export type RowMatchFilter<R = any> = RowFilterBase<R> & {
  isMatch: (obj: R, id: string) => boolean;
};

export type RowReducerFilter<R = any> = RowFilterBase<R> & {
  reducer: (obj: R) => number | string;
};

export type RowFilter<R = any> = RowMatchFilter<R> | RowReducerFilter<R>;

export type RowSearchFilter<R = any> = Omit<RowFilterBase<R>, 'items' | 'defaultSelected'> & {
  placeholder?: string;
};

export type AnyRowFilter<R = any> = RowFilter<R> | RowSearchFilter<R>;

export type ColumnLayout = {
  id: string;
  columns: ManagedColumn[];
  selectedColumns: Set<string>;
  showNamespaceOverride?: boolean;
  type: string;
};

export type ManagedColumn = {
  id: string;
  title: string;
  additional?: boolean;
};

export type OnFilterChange = (type: string, value: FilterValue) => void;

export type ListPageFilterProps<D = any> = {
  data: D;
  loaded: boolean;
  rowFilters?: RowFilter<D>[];
  labelFilter?: string;
  labelPath?: string;
  nameFilterTitle?: string;
  nameFilterPlaceholder?: string;
  labelFilterPlaceholder?: string;
  hideNameLabelFilters?: boolean;
  hideLabelFilter?: boolean;
  columnLayout?: ColumnLayout;
  onFilterChange: OnFilterChange;
  hideColumnManagement?: boolean;
  nameFilter?: string;
  rowSearchFilters?: RowSearchFilter<D>[];
};

export type UseListPageFilter = <D, R>(
  data: D[],
  rowFilters?: AnyRowFilter<R>[],
  staticFilters?: { [key: string]: FilterValue },
) => [D[], D[], OnFilterChange];

export type ResourceLinkProps = {
  /** @deprecated Use groupVersionKind instead. The kind property will be removed in a future release. */
  kind?: K8sResourceKindReference;
  groupVersionKind?: K8sGroupVersionKind;
  className?: string;
  displayName?: string;
  inline?: boolean;
  linkTo?: boolean;
  name?: string;
  namespace?: string;
  hideIcon?: boolean;
  title?: string;
  dataTest?: string;
  onClick?: () => void;
  truncate?: boolean;
  nameSuffix?: ReactNode;
  children?: ReactNode;
};

export type ResourceIconProps = {
  className?: string;
  /** @deprecated Use groupVersionKind instead. The kind property will be removed in a future release. */
  kind?: K8sResourceKindReference;
  groupVersionKind?: K8sGroupVersionKind;
};

export type UseK8sModel = (
  // Use K8sGroupVersionKind type instead of K8sResourceKindReference. Support for type K8sResourceKindReference will be removed in a future release.
  groupVersionKind?: K8sResourceKindReference | K8sGroupVersionKind,
) => [K8sModel, boolean];
export type UseK8sModels = () => [{ [key: string]: K8sModel }, boolean];

export type PerspectiveType = string;

export type UseActivePerspective = () => [
  PerspectiveType,
  (perspective: string, next?: string) => void,
];

export type ToastOptions = {
  /** Optional ID identifying this toast. If not provided, one will be generated. */
  id?: string;
  /** The toast title. */
  title: string;
  /** The toast variant, one of: success, danger, warning, info, default */
  variant: AlertVariant;
  /** The toast content. */
  content: ReactNode;
  /** Optional actions to display in the toast. */
  actions?: {
    /** The action label. */
    label: string;
    /** The action callback. */
    callback: () => void;
    /** If `true`, executing this action will dismiss the toast. */
    dismiss?: boolean;
    /**
     * If `true`, executing this action minimizes the toast: hides it from the on-screen alert group
     * while keeping it unread in the notification drawer, without invoking `onClose` or canceling the
     * underlying operation. Has no effect when the toast isn't persisted in the drawer
     * (`persistInDrawer: true`). Takes precedence over `dismiss` when both are `true`.
     */
    minimize?: boolean;
    /** Sets the base component to render. defaults to button */
    component?: ElementType<any> | ComponentType<any>;
    /** The data test id */
    dataTest?: string;
  }[];
  /** The data test id */
  dataTest?: string;
  /** If `true`, displays a close button. */
  dismissible?: boolean;
  /**
   * If set to true, the time out is 8000 milliseconds.
   * If a number is provided, alert will be dismissed after that amount of time in milliseconds.
   */
  timeout?: number | boolean;
  /** Callback when the toast is removed. */
  onRemove?: (id: string) => void;
  /** Callback to run when toast is dismissed with close button */
  onClose?: () => void;
  /** Optional group name for the notification drawer section. Omit to use the built-in default group (displayed as "Other Alerts"). Custom values are shown as-is and are not translated by Console. */
  drawerGroup?: string;
  /**
   * When `true`, the toast is excluded from the visible toast cap and overflow link.
   * Defaults to `true`.
   * When `persistInDrawer` is `true` and `skipOverflow` is not explicitly set, defaults to `false`.
   * Set `persistInDrawer: true` with `skipOverflow: true` for always-visible drawer-persisted toasts.
   */
  skipOverflow?: boolean;
  /**
   * When `true`, the toast is persisted in the notification drawer with read/unread state.
   * Defaults `skipOverflow` to `false` so drawer-persisted toasts participate in the overflow cap,
   * but an explicit `skipOverflow: true` is respected for always-visible toasts.
   * Defaults to `false`.
   */
  persistInDrawer?: boolean;
  /**
   * When `true` and `dismissible` is `false`, shows a Minimize icon button in the close button's slot.
   * Minimizing hides the toast on-screen while keeping it unread in the drawer, without invoking
   * `onClose`. No-op when `persistInDrawer` isn't `true`. Defaults to `false`.
   */
  minimizable?: boolean;
};

export type ToastContextValues = {
  /** Add a toast alert. Returns the toast ID. */
  addToast: (options: ToastOptions) => string;
  /** Remove a toast alert. */
  removeToast: (id: string) => void;
  /**
   * Minimize a toast: hide it from the on-screen alert group while keeping it unread in the
   * notification drawer history. Does not invoke `onClose`. No-op if the toast is not persisted
   * in the drawer (`persistInDrawer: true`).
   */
  minimizeToast: (id: string) => void;
};

export type UseToast = () => ToastContextValues;

export type QueryParams = {
  watch?: string;
  labelSelector?: string;
  fieldSelector?: string;
  resourceVersion?: string;
  [key: string]: string;
};

export type Patch = {
  op: string;
  path: string;
  value?: any;
};

export type Cause = {
  field: string;
  message: string;
  reason: string;
};

export type Status = {
  apiVersion: 'v1';
  kind: 'Status';
  details: {
    causes: Cause[];
    group: string;
    kind: string;
  };
  message: string;
  metadata: any;
  reason: string;
  status: string;
};

export type StatusComponentProps = {
  title?: string;
  iconOnly?: boolean;
  noTooltip?: boolean;
  className?: string;
  popoverTitle?: string;
  children?: ReactNode;
};

export type OverviewProps = {
  className?: string;
  children?: ReactNode;
};

export enum GridPosition {
  MAIN = 'MAIN',
  LEFT = 'LEFT',
  RIGHT = 'RIGHT',
}

export type OverviewCardSpan = 4 | 6 | 12;

export type OverviewGridCard = {
  Card: ComponentType<any>;
  span?: OverviewCardSpan;
};

export type OverviewGridProps = {
  mainCards: OverviewGridCard[];
  leftCards?: OverviewGridCard[];
  rightCards?: OverviewGridCard[];
};

export type InventoryItemProps = {
  children: ReactNode;
};

export type InventoryItemTitleProps = {
  children: ReactNode;
};

export type InventoryItemBodyProps = {
  error?: any;
  children?: ReactNode;
};

export type InventoryItemStatusProps = {
  count: number;
  icon: ReactNode;
  linkTo?: string;
};

export type HumanizeResult = {
  string: string;
  value: number;
  unit: string;
};

export type Humanize = (
  value: string | number,
  initialUnit?: string,
  preferredUnit?: string,
) => HumanizeResult;

export enum LIMIT_STATE {
  ERROR = 'ERROR',
  WARN = 'WARN',
  OK = 'OK',
}

export type TopConsumerPopoverProps = {
  current: string;
  total?: string;
  available?: string;
  limit?: string;
  limitState?: LIMIT_STATE;
  requested?: string;
  requestedState?: LIMIT_STATE;
};

export type QueryWithDescription = {
  query: string;
  desc: string;
};

export type SelfSubjectAccessReviewKind = {
  apiVersion: string;
  kind: string;
  metadata?: ObjectMetadata;
  spec: {
    resourceAttributes?: AccessReviewResourceAttributes;
  };
  status?: {
    allowed: boolean;
    denied?: boolean;
    reason?: string;
    evaluationError?: string;
  };
};

// per https://kubernetes.io/docs/reference/generated/kubernetes-api/v1.29/#selfsubjectreview-v1-authentication-k8s-io
export type SelfSubjectReviewKind = {
  apiVersion: string;
  kind: string;
  metadata?: ObjectMetadata;
  status?: {
    userInfo?: UserInfo;
  };
};

// per https://kubernetes.io/docs/reference/generated/kubernetes-api/v1.29/#userinfo-v1-authentication-k8s-io
export type UserInfo = {
  uid?: string;
  username?: string;
  groups?: string[];
  extra?: object;
};

export type CodeEditorToolbarProps = {
  /** Whether to show a toolbar with shortcuts on top of the editor. */
  showShortcuts?: boolean;
  /** Toolbar links section on the left side of the editor */
  toolbarLinks?: readonly ReactNode[];
};

// Omit the ref as we have our own ref type, which is completely different
export type BasicCodeEditorProps = Partial<Omit<PfCodeEditorProps, 'ref'>>;

export type CodeEditorProps = Omit<BasicCodeEditorProps, 'code' | 'shortcutsPopoverProps'> &
  CodeEditorToolbarProps & {
    /** Additional props to override the default popover properties */
    shortcutsPopoverProps?: Partial<PfCodeEditorProps['shortcutsPopoverProps']>;
    /** Code displayed in code editor. */
    value?: string;
    /** Minimum editor height in valid CSS height values. */
    minHeight?: CSSStyleDeclaration['minHeight'];
    /** Callback that is run when CTRL / CMD + S is pressed */
    onSave?: () => void;
  };

export type CodeEditorRef = {
  editor: monaco.editor.IStandaloneCodeEditor;
  monaco: typeof monaco;
};

export type ResourceYAMLEditorProps = {
  initialResource: K8sResourceKind;
  header?: string;
  onSave?: (content: string) => void;
  onCancel?: () => void;
  readOnly?: boolean;
  create?: boolean;
  onChange?: (content: string) => void;
  hideHeader?: boolean;
};

export type ResourceEventStreamProps = {
  resource: K8sResourceCommon;
};

export type TimestampProps = {
  timestamp: string | undefined;
  simple?: boolean;
  omitSuffix?: boolean;
  className?: string;
};

export type NamespaceBarProps = {
  onNamespaceChange?: (namespace: string) => void;
  isDisabled?: boolean;
  children?: ReactNode;
};

export type ErrorBoundaryFallbackProps = {
  errorMessage: string;
  componentStack: string;
  stack: string;
  title: string;
  children?: ReactNode;
};

export type FormatSeriesTitle = (labels: PrometheusLabels, i?: number) => string;

export type QueryBrowserProps = {
  customDataSource?: CustomDataSource;
  defaultSamples?: number;
  defaultTimespan?: number;
  disabledSeries?: PrometheusLabels[][];
  disableZoom?: boolean;
  filterLabels?: PrometheusLabels;
  fixedEndTime?: number;
  formatSeriesTitle?: FormatSeriesTitle;
  GraphLink?: ComponentType<{}>;
  hideControls?: boolean;
  isStack?: boolean;
  namespace?: string;
  onZoom?: (from: number, to: number) => void;
  pollInterval?: number;
  queries: string[];
  showLegend?: boolean;
  showStackedControl?: boolean;
  timespan?: number;
  units?: string;
};

export type StorageClass = K8sResourceCommon & {
  provisioner: string;
  parameters: object;
  reclaimPolicy?: string;
  volumeBindingMode?: string;
  allowVolumeExpansion?: boolean;
};

export type UseAnnotationsModal = (resource: K8sResourceCommon) => () => void;

export type UseDeleteModal = (
  resource: K8sResourceCommon,
  redirectTo?: To,
  message?: ReactNode,
  btnText?: ReactNode,
  deleteAllResources?: () => Promise<K8sResourceKind[]>,
) => () => void;

/**
 * Callback for custom label submission in the labels modal.
 *
 * **Contract:**
 * - Must return a `Promise` that resolves with the updated resource on success.
 * - Must return a rejected `Promise` on failure so the modal can display the error.
 * - Must not throw synchronously; all errors should be expressed as rejected promises.
 * - Receives the current resource and the full set of edited labels (not a diff).
 */
export type LabelsModalOnSubmit = (
  resource: K8sResourceCommon,
  labels: { [key: string]: string },
) => Promise<K8sResourceCommon>;

export type UseLabelsModal = (
  resource: K8sResourceCommon,
  onSubmit?: LabelsModalOnSubmit,
) => () => void;

export type UseValuesForNamespaceContext = () => {
  namespace: string;
  setNamespace: (ns: string) => void;
  loaded: boolean;
};

export type UseActiveNamespace = () => [string, (ns: string) => void];

export type UseUserPreference = <T>(
  key: string,
  defaultValue?: T,
  sync?: boolean,
) => [T, Dispatch<SetStateAction<T>>, boolean];

export type UseQuickStartContext = () => QuickStartContextValues;

export interface UseAppDrawerResult {
  /** Closes the drawer. */
  close: () => void;
  /** Whether the drawer is open and shown, rather than in a background tab. */
  isActive: boolean;
  /** Whether the drawer is open, either shown or in a background tab. */
  isOpen: boolean;
  /** Opens the drawer, or shows it if it is open in a background tab. */
  open: () => void;
  /** Closes the drawer if it is shown, otherwise opens or shows it. */
  toggle: () => void;
}

export type UseAppDrawer = (id: string) => UseAppDrawerResult;

export type TaintEffect = '' | 'NoSchedule' | 'PreferNoSchedule' | 'NoExecute';

export type Taint = {
  key: string;
  value: string;
  effect: TaintEffect;
};

export enum K8sResourceConditionStatus {
  True = 'True',
  False = 'False',
  Unknown = 'Unknown',
}

export type K8sResourceCondition = {
  type: string;
  status: keyof typeof K8sResourceConditionStatus;
  lastTransitionTime?: string;
  reason?: string;
  message?: string;
};

export type NodeCondition = {
  lastHeartbeatTime?: string;
} & K8sResourceCondition;

export type NodeAddress = {
  type: string;
  address: string;
};

export type NodeKind = {
  spec: {
    taints?: Taint[];
    unschedulable?: boolean;
    providerID?: string;
  };
  status?: {
    capacity?: {
      [key: string]: string;
    };
    allocatable?: {
      [key: string]: string;
    };
    conditions?: NodeCondition[];
    images?: {
      names: string[];
      sizeBytes?: number;
    }[];
    phase?: string;
    nodeInfo?: {
      operatingSystem: string;
      architecture: string;
    };
    addresses?: NodeAddress[];
  };
} & K8sResourceCommon;

export type CertificateSigningRequestKind = {
  spec: {
    groups: string[];
    request: string;
    usages: string[];
    username: string;
    uid: string;
  };
  status?: {
    conditions: {
      type: string;
      [key: string]: string;
    }[];
  };
} & K8sResourceCommon;

export type NodeCertificateSigningRequestKind = CertificateSigningRequestKind & {
  metadata: K8sResourceCommon['metadata'] & { originalName: string };
};

export type MetricValuesByName = {
  [name: string]: number;
};

export type NamespaceMetrics = {
  cpu: MetricValuesByName;
  memory: MetricValuesByName;
};

export type OverviewItemAlerts = {
  [key: string]: {
    message: string;
    severity: string;
  };
};

export type PodReadiness = string;
export type PodPhase = string;

export enum AllPodStatus {
  Running = 'Running',
  NotReady = 'Not Ready',
  Warning = 'Warning',
  Empty = 'Empty',
  Failed = 'Failed',
  Pending = 'Pending',
  Succeeded = 'Succeeded',
  Terminating = 'Terminating',
  Unknown = 'Unknown',
  ScaledTo0 = 'Scaled to 0',
  Idle = 'Idle',
  AutoScaledTo0 = 'Autoscaled to 0',
  ScalingUp = 'Scaling Up',
  CrashLoopBackOff = 'CrashLoopBackOff',
}

export type ExtPodPhase =
  | AllPodStatus.Empty
  | AllPodStatus.Warning
  | AllPodStatus.Idle
  | AllPodStatus.NotReady
  | AllPodStatus.ScaledTo0
  | AllPodStatus.AutoScaledTo0
  | AllPodStatus.Terminating
  | AllPodStatus.ScalingUp;

export type ExtPodStatus = {
  phase: ExtPodPhase | PodPhase;
};

export type ExtPodKind = {
  status?: ExtPodStatus;
} & K8sResourceKind;

/** Describes `user.openshift.io~v1~User` */
export type UserKind = {
  fullName?: string;
  identities: string[];
} & K8sResourceCommon;

export type PodControllerOverviewItem = {
  alerts: OverviewItemAlerts;
  revision: number;
  obj: K8sResourceKind;
  phase?: string;
  pods: ExtPodKind[];
};

export interface PodRCData {
  current: PodControllerOverviewItem;
  previous: PodControllerOverviewItem;
  obj?: K8sResourceKind;
  isRollingOut: boolean;
  pods: ExtPodKind[];
}

export type DocumentTitleProps = {
  /** The title to display */
  children: string;
};
