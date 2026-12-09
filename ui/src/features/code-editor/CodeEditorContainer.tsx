import { useEffect, useRef } from 'react';
import { Navigate, useLocation, useParams } from 'react-router';

import { useAppDispatch } from '@/app/hooks';
import CodeEditorUi from '@/features/code-editor/CodeEditorUi';
import {
  keepsActivePanel,
  setActivePanel,
} from '@/features/ui/primaryPanelSlice';
import WelcomeCodeEditor from '@/features/welcome/WelcomeCodeEditor';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

const CodeEditorContainer = () => {
  const { codeComponentId } = useParams();
  const dispatch = useAppDispatch();
  const canEditCodeComponents = hasPermission('codeComponents');
  const { data: codeComponents, isLoading } = useGetCodeComponentsQuery(
    undefined,
    {
      skip: !codeComponentId || !canEditCodeComponents,
    },
  );

  // Read once: the panel is chosen when the code editor loads.
  const keepPanel = useRef(keepsActivePanel(useLocation().state));

  /**
   * Set the active panel to "code" when the code editor loads, unless the
   * navigation keeps the open panel, such as the Library.
   *
   * @see keepsActivePanel()
   */
  useEffect(() => {
    if (!keepPanel.current) {
      dispatch(setActivePanel('code'));
    }
  }, [dispatch]);

  if (!codeComponentId || !canEditCodeComponents) {
    return <WelcomeCodeEditor />;
  }

  if (isLoading) {
    return null;
  }

  if (codeComponents?.[codeComponentId]?.type === 'external') {
    return <Navigate to="/code-editor/" replace />;
  }

  return <CodeEditorUi />;
};

export default CodeEditorContainer;
