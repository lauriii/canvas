import ExtensionDialog from '@/components/extensions/ExtensionDialog';
import DeleteColorDialog from '@/features/brandKit/components/DeleteColorDialog';
import CodeComponentDialogs from '@/features/code-editor/dialogs/CodeComponentDialogs';
import ExposeSlotDialogs from '@/features/layout/exposeSlot/ExposeSlotDialogs';
import PatternDialogs from '@/features/pattern/PatternDialogs';

/**
 * The dialogs that both workspaces' shells can open.
 *
 * @see BuildShell
 */
const Dialogs = () => (
  <div style={{ position: 'absolute' }}>
    <PatternDialogs />
    <CodeComponentDialogs />
    <ExtensionDialog />
    <ExposeSlotDialogs />
    <DeleteColorDialog />
  </div>
);

export default Dialogs;
