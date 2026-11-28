/** State layer barrel (shared). UI imports hooks from here. */
export { BackendProvider, type BackendProviderProps } from './BackendProvider';
export { useBackend } from './useBackend';
export { useSession, type UseSession } from './useSession';
export { useProfiles, type UseProfiles } from './useProfiles';
export { useHousehold, type UseHousehold } from './useHousehold';
export { useCategories, type UseCategories } from './useCategories';
export { useTasks, useRecentlyDeleted, type UseTasks, type SaveResult } from './useTasks';
export { useDocuments, type UseDocuments } from './useDocuments';
export { useCalendar, calendarSources, type UseCalendar, type CalendarView, type CalendarStatus, type CalendarFailure, type CalendarSourceRef } from './useCalendar';
export { useStatus, countAlertsNotSet, type UseStatus, type StatusItem, type StatusKind } from './useStatus';
export { useGoogleConnect, type UseGoogleConnect, type ConnectError, type ConnectResult } from './useGoogleConnect';
export { requestGrant, startCalendarGestureIfNeeded } from './googleGrant';
export { useOnline } from './useOnline';
export { useToast, type UseToast } from './useToast';
export { useReconciler } from './useReconciler';
export { EditorsProvider, useEditors, useQuickAddHandler, type EditorsApi, type TaskEditorRequest, type TaskEditorDefaults, type EventSheetRequest, type QuickAddKind } from './editors';
export { googleSignals, healthSignals, useGoogleProblem, useHealthRedCount, type GoogleProblem } from './signals';
export type { Live, DataState, ReconcilerState } from './contexts';
