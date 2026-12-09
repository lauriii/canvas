import { Navigate, useParams } from 'react-router';

import { COMPONENTS_PATH } from '@/features/build/sections/components';
import CodeEditorUi from '@/features/code-editor/CodeEditorUi';
import WelcomeCodeEditor from '@/features/welcome/WelcomeCodeEditor';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

const CodeEditorContainer = () => {
  const { codeComponentId } = useParams();
  const canEditCodeComponents = hasPermission('codeComponents');
  const { data: codeComponents, isLoading } = useGetCodeComponentsQuery(
    undefined,
    {
      skip: !codeComponentId || !canEditCodeComponents,
    },
  );

  if (!canEditCodeComponents) {
    return <WelcomeCodeEditor />;
  }

  // Code components are picked in Build's list, its breadcrumb's item menu
  // and its search (⌘K): the code editor has no list of its own.
  if (!codeComponentId) {
    return <Navigate to={COMPONENTS_PATH} replace />;
  }

  if (isLoading) {
    return null;
  }

  if (codeComponents?.[codeComponentId]?.type === 'external') {
    return <Navigate to={COMPONENTS_PATH} replace />;
  }

  return <CodeEditorUi />;
};

export default CodeEditorContainer;
