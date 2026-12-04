export { presentFailure, type FailurePresenter, type FailurePresenters } from './failure.ts';
export { sameValue } from './same-value.ts';
export {
  COLOR_TOKENS,
  DARK_SCHEMES,
  DEFAULT_APPEARANCE,
  DENSITY_TOKENS,
  LIGHT_SCHEMES,
  applyAppearance,
  isDarkScheme,
  resolveScheme,
  type Appearance,
  type ColorMode,
  type DarkScheme,
  type Density,
  type LightScheme,
  type Scheme,
} from './theme/appearance.ts';
export {
  createStore,
  shallow,
  useStore,
  type ReadonlyStore,
  type Store,
  type StoreOptions,
} from './store.ts';
export { Banner, type BannerProps } from './components/Banner.tsx';
export {
  Button,
  ButtonLink,
  type ButtonLinkProps,
  type ButtonProps,
  type ButtonVariant,
} from './components/Button.tsx';
export { Card, type CardProps } from './components/Card.tsx';
export { ConfirmButton, type ConfirmButtonProps } from './components/ConfirmButton.tsx';
export type { ButtonFeedback } from './components/feedback.ts';
export {
  ConfirmDialog,
  Dialog,
  type ConfirmDialogProps,
  type DialogProps,
} from './components/Dialog.tsx';
export { EmptyState, type EmptyStateProps } from './components/EmptyState.tsx';
export {
  CopyValue,
  SecretValue,
  SettingValue,
  type CopyValueProps,
  type SecretValueProps,
  type SettingValueProps,
  type StringSettingKey,
  type UserSecretName,
} from './components/CredentialRows.tsx';
export {
  EditPopover,
  type EditPopoverProps,
  type EditPopoverWatch,
} from './components/EditPopover.tsx';
export {
  ValueEditPopover,
  type ValueEditPopoverProps,
  type ValueEditType,
} from './components/ValueEditPopover.tsx';
export { Field, useFieldControl, type FieldProps } from './components/Field.tsx';
export { IconButton, type IconButtonProps } from './components/IconButton.tsx';
export { ListDetail, type ListDetailProps } from './components/ListDetail.tsx';
export { ResetToDefault, type ResetToDefaultProps } from './components/ResetToDefault.tsx';
export type { IconComponent } from './components/icon.ts';
export * as icons from './icons/icons.generated.ts';
export {
  Checkbox,
  Input,
  Select,
  SelectButton,
  Textarea,
  type CheckboxProps,
  type InputProps,
  type SelectOption,
  type SelectProps,
} from './components/Input.tsx';
export { Menu, type MenuItem, type MenuProps } from './components/Menu.tsx';
export { ExpandChevron } from './components/ExpandChevron.tsx';
export { MoreOptions, type MoreOptionsProps } from './components/MoreOptions.tsx';
export { Numeric } from './components/Numeric.tsx';
export {
  Popover,
  makeRoomBelow,
  type PopoverAnchor,
  type PopoverProps,
} from './components/Popover.tsx';
export {
  SelectionList,
  type SelectionGroup,
  type SelectionItem,
  type SelectionLinkProps,
  type SelectionListProps,
} from './components/SelectionList.tsx';
export { Spinner, type SpinnerProps } from './components/Spinner.tsx';
export {
  PillField,
  TEMPLATE_PREVIEWS,
  type PillFieldProps,
  type TemplatePreview,
} from './components/PillField.tsx';
export { PillText, type PillTextProps } from './components/PillText.tsx';
export { useChoiceLabel } from './components/choice-label.ts';
export {
  ValuePopover,
  type MissingChoices,
  type ValuePopoverProps,
} from './components/ValuePopover.tsx';
export {
  SearchMenu,
  type SearchMenuEntry,
  type SearchMenuGroup,
  type SearchMenuProps,
} from './components/SearchMenu.tsx';
export {
  ValuePicker,
  type PickedFormat,
  type ValuePickerProps,
} from './components/ValuePicker.tsx';
export {
  FUNCTION_VALUES,
  filterTree,
  findNode,
  fitsType,
  nodeLabel,
  typeLabel,
  unknownValues,
  type Fits,
  type ValueGroup,
  type ValueInput,
  type ValueNode,
} from './values/values.ts';
export {
  breadcrumb,
  matchesQuery,
  moveHighlight,
  searchValues,
  visibleRows,
  type PickerRow,
  type PlacedNode,
} from './values/search.ts';
export { onlyValue, textRanges, valueRanges, type TextRange } from './values/pill-text.ts';
export {
  FORMAT_LABELS,
  baseExpr,
  pillLabel,
  pillNotes,
  pillPlainText,
  type ChoiceLabel,
  typeExample,
  valueSample,
  type PillLabel,
} from './values/pill-label.ts';
export { includeNumber } from './values/format-chain.ts';
export { StatusDot, type StatusDotProps } from './components/StatusDot.tsx';
export { Status, type StatusTone } from './components/Status.tsx';
export { Tag } from './components/Tag.tsx';
export { Switch, type SwitchProps } from './components/Switch.tsx';
export {
  SaveFooter,
  Surface,
  SurfaceSection,
  type SaveFooterProps,
  type SaveState,
  type SurfaceProps,
  type SurfaceSectionProps,
} from './components/Surface.tsx';
export { LoadFailed, type LoadFailedProps } from './components/LoadFailed.tsx';
export { Notification, type NotificationProps } from './components/Notification.tsx';
export { PageActions } from './components/PageActions.tsx';
export { ListEditor, type ListEditorProps } from './components/ListEditor.tsx';
export { TagInput, type TagInputProps } from './components/TagInput.tsx';
export { NumberInput, parseNumber, type NumberInputProps } from './components/NumberInput.tsx';
export { FilterInput, type FilterInputProps } from './components/FilterInput.tsx';
export { SegmentedControl, type SegmentedControlProps } from './components/SegmentedControl.tsx';
export { SortHeader, type SortHeaderProps } from './components/SortHeader.tsx';
export { sortRows, useSort, type SortDirection, type SortState } from './sort.ts';
export { Table, type TableProps } from './components/Table.tsx';
export { Tabs, type TabsProps } from './components/Tabs.tsx';
export { Time, type TimeProps } from './components/Time.tsx';
export {
  formatDiagnostic,
  formatExact,
  formatWhen,
  type RelativeTimeOptions,
  type TimeOptions,
} from './time.ts';
export { Toggletip, type ToggletipProps } from './components/Toggletip.tsx';
export {
  UnsavedChangesProvider,
  useLeave,
  useUnsavedChanges,
  type LeaveOutcome,
} from './components/UnsavedChanges.tsx';
export { Toaster, toast, useToast, type ToastInput } from './components/Toaster.tsx';
export {
  PetalConnection,
  type ConnectionOptions,
  type ConnectionState,
  type ConnectionStatus,
  type SocketLike,
} from './client/connection.ts';
export { ApiError, ClientError, type ApiIssue } from './client/errors.ts';
export { createApi, type Api, type ApiOptions } from './client/http.ts';
export type {
  DiscoveryProblem,
  FlowRunSummary,
  FlowsMessage,
  Identity,
  LogEntry,
  LogLevel,
  Me,
  OverlayBundleInfo,
  OverlaySession,
  PanelBundleInfo,
  PluginInfo,
  PluginList,
  PluginState,
} from './client/types.ts';
export {
  ConnectionProvider,
  PetalProvider,
  currentConnection,
  registerConnection,
  useApi,
  useConnection,
  useConnectionStatus,
  usePetal,
  usePlugin,
  usePlugins,
  usePluginsLoaded,
  usePluginsFailed,
  useUser,
  type PetalContextValue,
} from './client/context.tsx';
export { usePermission, usePermissionGrants, usePermissionsLoaded } from './client/permissions.ts';
export {
  createOverlayClient,
  createPluginClient,
  rpcQueryKey,
  type ClientApi,
  type EventHandle,
  type EventPayload,
  type MutationDefinitions,
  type MutationHandle,
  type OverlayMutationHandle,
  type MutationOptions,
  type MutationRpcName,
  type PanelEventName,
  type PanelRpcName,
  type QueryDefinition,
  type QueryDefinitions,
  type QueryHandle,
  type QueryRpcName,
  type QueryUseOptions,
  type RpcInput,
  type RpcOutput,
} from './client/plugin-client.ts';
export type { PendingCall, PendingStatus } from './client/pending.ts';
export {
  PAGE_GROUPS,
  checkPanelDefinition,
  definePanel,
  type PageGroup,
  type PanelDefinition,
  type PanelOptions,
  type PanelOverlay,
  type PanelPage,
  type PanelTab,
  type PanelWidget,
  type PanelWidgetOptions,
  type RuntimeConfigureProps,
  type RuntimeOverlayConfigureProps,
  type RuntimeSettingsProps,
  type RuntimeWidgetProps,
  type SettingsFormProps,
  type WidgetConfig,
  type WidgetConfigInput,
  type WidgetConfigureProps,
  type WidgetId,
  type WidgetProps,
} from './panel.ts';
export {
  checkOverlayDefinition,
  defineOverlay,
  type OverlayConfig,
  type OverlayConfigureProps,
  type OverlayDefinition,
  type OverlayEvents,
  type OverlayName,
  type OverlayOptions,
  type OverlayProps,
  type OverlayRpcs,
  type OverlayEventName,
  type OverlayRpcName,
  type OverlayScope,
} from './overlay.ts';
