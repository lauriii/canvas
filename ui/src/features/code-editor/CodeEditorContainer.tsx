import { Navigate, useLocation, useParams } from 'react-router';

import { COMPONENTS_PATH } from '@/features/build/sections/components';
import {
  getEditReturnFrom,
  withFrom,
} from '@/features/build/shell/workspaceReturn';
import CodeEditorUi from '@/features/code-editor/CodeEditorUi';
import WelcomeCodeEditor from '@/features/welcome/WelcomeCodeEditor';
import { useGetCodeComponentsQuery } from '@/services/componentAndLayout';
import { hasPermission } from '@/utils/permissions';

const CodeEditorContainer = () => {
  const { codeComponentId } = useParams();
  const { search } = useLocation();
  // The list keeps the page Build was opened from.
  const listPath = withFrom(COMPONENTS_PATH, getEditReturnFrom(search));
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

  // Code components are picked in Build's list, its breadcrumb's item
  // switcher and its search (⌘K): the code editor has no list of its own.
  if (!codeComponentId) {
    return <Navigate to={listPath} replace />;
  }

  if (isLoading) {
    return null;
  }

  if (codeComponents?.[codeComponentId]?.type === 'external') {
    return <Navigate to={listPath} replace />;
  }

  return <CodeEditorUi />;
};

export default CodeEditorContainer;
