/** Hosts the single TaskEditor and EventSheet driven by useEditors(). */
import { useEditors } from '../../state/editors';
import { TaskEditor } from '../todos/TaskEditor';
import { EventSheet } from '../calendar/EventSheet';

export function EditorHost() {
  const { taskEditor, closeTaskEditor, eventSheet, closeEventSheet } = useEditors();
  return (
    <>
      <TaskEditor opened={taskEditor != null} request={taskEditor} onClose={closeTaskEditor} />
      <EventSheet opened={eventSheet != null} request={eventSheet} onClose={closeEventSheet} />
    </>
  );
}
