import {
  createBrowserRouter,
  Navigate,
  Outlet,
  useLocation,
  useParams,
} from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Box, Flex, Theme } from '@radix-ui/themes';

import App from '@/app/App';
import CodeEditorRouteGuard from '@/app/CodeEditorRouteGuard';
import Dialogs from '@/app/Dialogs';
import ComponentInstanceForm from '@/components/ComponentInstanceForm';
import { RouteErrorBoundary } from '@/components/error/ErrorBoundary';
import ExtensionPage from '@/components/extensions/ExtensionPage';
import PermissionCheck from '@/components/PermissionCheck';
import SideMenu from '@/components/sideMenu/SideMenu';
import PrimaryPanel from '@/components/sidePanel/PrimaryPanel';
import { brandKitTaskLocation } from '@/features/brandKit/useBrandKitTask';
import {
  CodeComponentCrumb,
  CodeComponentEditorActions,
  CodeComponentItemPage,
  COMPONENTS_PATH,
  getCodeComponentItemPath,
} from '@/features/build/sections/components';
import {
  CONTENT_TEMPLATES_PATH,
  ContentTemplateCrumb,
  ContentTemplateEditorActions,
  ContentTemplateItemPage,
  getContentTemplateOverviewPath,
} from '@/features/build/sections/contentTemplates';
import {
  getPageTemplateOverviewPath,
  PAGE_TEMPLATES_PATH,
  PageTemplateCrumb,
  PageTemplateEditorActions,
  PageTemplateItemPage,
} from '@/features/build/sections/pageTemplates';
import {
  getPatternItemPath,
  PatternCrumb,
  PatternEditorActions,
  PatternItemPage,
  PATTERNS_PATH,
} from '@/features/build/sections/patterns';
import { ExtensionCrumb } from '@/features/build/shell/BuildItemCrumbs';
import {
  BUILD_SECTION_PAGES,
  NoSectionAccess,
} from '@/features/build/shell/buildSectionPages';
import { BUILD_SECTIONS } from '@/features/build/shell/buildSections';
import BuildShell, {
  BuildIndexRedirect,
  BuildUnknownRedirect,
} from '@/features/build/shell/BuildShell';
import CodeEditorContainer from '@/features/code-editor/CodeEditorContainer';
import ConflictResolutionPage from '@/features/conflict/ConflictResolutionPage';
import EditorLayout from '@/features/editor/EditorLayout';
import TemplateRoot from '@/features/editor/TemplateRoot';
import PagePreview from '@/features/pagePreview/PagePreview';
import SegmentDashboard from '@/features/personalization/SegmentDashboard';
import SegmentPanel from '@/features/personalization/SegmentPanel';
import ReviewChangesPage from '@/features/review/ReviewChangesPage';
import { EditorFrameContext } from '@/features/ui/uiSlice';
import VersionPreview from '@/features/versionComparison/VersionPreview';
import Welcome from '@/features/welcome/Welcome';
import {
  BUILD_PATH,
  isBrandKitTask,
  isBuildLocation,
  useHomePath,
} from '@/hooks/useWorkspaceMode';

import type React from 'react';
import type {
  BuildRouteHandle,
  BuildRouteInfo,
} from '@/features/build/shell/buildRoute';

interface AppRoutesInterface {
  basePath: string;
}

/**
 * Edit's shell: the side menu, the side panel and the content.
 */
const EditShell = () => (
  <>
    <SideMenu />
    <PrimaryPanel />
    <Flex flexGrow="1" style={{ overflow: 'hidden', position: 'relative' }}>
      <Outlet />
    </Flex>
    <Dialogs />
  </>
);

/**
 * The layout route of both workspaces: Build's shell on Build routes, Edit's
 * on the others.
 *
 * A page template (/editor/page_variant/:id) shares the content entity
 * editor's route, and a page extension's route (/app/:id) is Build only for
 * extensions that appear in Build, so the shell follows the location rather
 * than the route tree. The brand kit task (?task=brand-kit) is now the brand
 * kit's Build section. Users who may not use the brand kit keep the page,
 * without the task.
 *
 * @see isBuildLocation()
 */
const WorkspaceShell = () => {
  const { pathname, search } = useLocation();
  if (isBrandKitTask(search)) {
    return <Navigate to={brandKitTaskLocation(pathname, search)} replace />;
  }
  return isBuildLocation(pathname, search) ? <BuildShell /> : <EditShell />;
};

const CodeEditorUi = (
  <PermissionCheck
    hasPermission="codeComponents"
    denied={
      // As Build's sections say it, on their background.
      <Theme asChild accentColor="violet">
        <Box
          width="100%"
          overflowY="auto"
          style={{ background: 'var(--gray-1)' }}
        >
          <NoSectionAccess section="components" what="the code editor" />
        </Box>
      </Theme>
    }
  >
    <CodeEditorContainer />
  </PermissionCheck>
);

const CodeEditorRoute = () => (
  <CodeEditorRouteGuard>{CodeEditorUi}</CodeEditorRouteGuard>
);

/**
 * The base path: builders who cannot create content start in Build.
 */
const IndexRoute: React.FC<AppRoutesInterface> = ({ basePath }) => {
  const homePath = useHomePath();
  if (basePath !== '/canvas') {
    return <Navigate to="/editor" replace />;
  }
  return homePath === BUILD_PATH ? (
    <Navigate to={BUILD_PATH} replace />
  ) : (
    <Welcome />
  );
};

const buildHandle = (build: BuildRouteInfo): BuildRouteHandle => ({ build });

// The routes of the editors of Build's items. The shell narrows the
// navigation to a rail on them.
const codeEditorHandle = buildHandle({
  section: 'components',
  editor: true,
  Item: CodeComponentCrumb,
  ItemActions: CodeComponentEditorActions,
  overview: ({ codeComponentId }) =>
    codeComponentId ? getCodeComponentItemPath(codeComponentId) : null,
});

const contentTemplateEditorHandle = buildHandle({
  section: 'content-templates',
  editor: true,
  Item: ContentTemplateCrumb,
  ItemActions: ContentTemplateEditorActions,
  overview: getContentTemplateOverviewPath,
});

const LegacyCodeEditorRedirect: React.FC = () => {
  const { codeComponentId } = useParams<{ codeComponentId: string }>();
  return <Navigate to={`/code-editor/component/${codeComponentId}`} replace />;
};

const AppRoutes: React.FC<AppRoutesInterface> = ({ basePath }) => {
  const router = createBrowserRouter(
    [
      {
        path: '',
        element: <App />,
        errorElement: <RouteErrorBoundary />,
        children: [
          {
            element: <WorkspaceShell />,
            children: [
              {
                index: true, // base path
                element: <IndexRoute basePath={basePath} />,
              },
              {
                path: BUILD_PATH,
                element: <BuildIndexRedirect />,
              },
              ...BUILD_SECTIONS.map((section) => ({
                // The brand kit previews a page under its own route.
                path:
                  section.id === 'brand-kit'
                    ? `${section.path}/*`
                    : section.path,
                element: BUILD_SECTION_PAGES[section.id],
                handle: buildHandle({ section: section.id }),
              })),
              {
                // Item pages.
                path: `${COMPONENTS_PATH}/:itemId`,
                element: <CodeComponentItemPage />,
                handle: buildHandle({
                  section: 'components',
                  Item: CodeComponentCrumb,
                }),
              },
              {
                path: `${PATTERNS_PATH}/:itemId`,
                element: <PatternItemPage />,
                handle: buildHandle({
                  section: 'patterns',
                  Item: PatternCrumb,
                }),
              },
              {
                path: `${CONTENT_TEMPLATES_PATH}/:itemId`,
                element: <ContentTemplateItemPage />,
                handle: buildHandle({
                  section: 'content-templates',
                  Item: ContentTemplateCrumb,
                }),
              },
              {
                path: `${PAGE_TEMPLATES_PATH}/:itemId`,
                element: <PageTemplateItemPage />,
                handle: buildHandle({
                  section: 'page-templates',
                  Item: PageTemplateCrumb,
                }),
              },
              {
                // Unknown Build routes go to a section, and say so.
                path: `${BUILD_PATH}/*`,
                element: <BuildUnknownRedirect />,
              },
              {
                path: '/editor/',
                element: <Welcome />,
              },
              {
                // Also page templates (/editor/page_variant/:entityId), which
                // are Build: the handle only applies in Build's shell.
                path: '/editor/:entityType/:entityId',
                element: <EditorLayout context={EditorFrameContext.ENTITY} />,
                handle: buildHandle({
                  section: 'page-templates',
                  editor: true,
                  Item: PageTemplateCrumb,
                  ItemActions: PageTemplateEditorActions,
                  overview: getPageTemplateOverviewPath,
                }),
                children: [
                  {
                    path: '/editor/:entityType/:entityId/component/:componentId',
                    element: <ComponentInstanceForm />,
                  },
                ],
              },
              {
                path: '/template/:entityType/:bundle/:viewMode',
                element: <TemplateRoot />,
                handle: contentTemplateEditorHandle,
              },
              {
                path: '/template/:entityType/:bundle/:viewMode/:previewEntityId',
                element: <EditorLayout context={EditorFrameContext.TEMPLATE} />,
                handle: contentTemplateEditorHandle,
                children: [
                  {
                    path: '/template/:entityType/:bundle/:viewMode/:previewEntityId/component/:componentId',
                    element: <ComponentInstanceForm />,
                  },
                ],
              },
              {
                path: '/pattern/:patternId',
                element: <EditorLayout context={EditorFrameContext.PATTERN} />,
                handle: buildHandle({
                  section: 'patterns',
                  editor: true,
                  Item: PatternCrumb,
                  ItemActions: PatternEditorActions,
                  overview: ({ patternId }) =>
                    patternId ? getPatternItemPath(patternId) : null,
                }),
                children: [
                  {
                    path: '/pattern/:patternId/component/:componentId',
                    element: <ComponentInstanceForm />,
                  },
                ],
              },
              {
                path: '/conflict',
                element: <ConflictResolutionPage />,
              },
              {
                path: '/conflict/:entityType/:entityId',
                element: <ConflictResolutionPage />,
              },
              {
                path: '/review',
                element: <ReviewChangesPage />,
              },
              {
                path: '/review/:entityType/:entityId',
                element: <ReviewChangesPage />,
              },
              {
                // belt and braces to catch navigation to /code-editor without component id rather than showing a 404
                path: '/code-editor/',
                element: <CodeEditorRoute />,
                handle: codeEditorHandle,
              },
              {
                path: '/code-editor/component',
                element: <CodeEditorRoute />,
                handle: codeEditorHandle,
              },
              {
                // Opens the code editor for an item under 'Components'.
                path: '/code-editor/component/:codeComponentId',
                element: <CodeEditorRoute />,
                handle: codeEditorHandle,
              },
              {
                // Page extensions. In Build's shell, those that appear in
                // Build. @see isBuildPath()
                path: '/app/:extensionId/*',
                element: <ExtensionPage />,
                handle: buildHandle({ Item: ExtensionCrumb }),
              },
            ],
          },
          {
            path: '/preview/:entityType/:entityId/',
            element: <PagePreview />,
          },
          {
            path: 'preview/:entityType/:entityId/:width',
            element: <PagePreview />,
          },
          {
            path: '/preview/template/:entityType/:bundle/:entityId/:viewMode',
            element: <PagePreview />,
          },
          {
            path: 'preview/template/:entityType/:bundle/:entityId/:viewMode/:width',
            element: <PagePreview />,
          },
          {
            path: '/version-preview/:entityType/:entityId',
            element: <VersionPreview />,
          },
          {
            path: '/version-preview/:entityType/:entityId/:width',
            element: <VersionPreview />,
          },
          {
            // Legacy route for backward compatibility.
            path: '/code-editor/code/:codeComponentId',
            element: <LegacyCodeEditorRedirect />,
          },
          {
            // Headless frontends are a Build section.
            path: '/headless/',
            element: <Navigate to={`${BUILD_PATH}/headless`} replace />,
          },
          {
            // Personalization
            path: '/segments/',
            element: (
              <SegmentPanel>
                <Outlet />
              </SegmentPanel>
            ),
            children: [
              {
                path: '/segments/',
                element: <SegmentDashboard />,
              },
              {
                path: '/segments/:segmentId',
                element: <h1>Segment Details</h1>,
              },
            ],
          },
        ],
      },
    ],
    {
      basename: `${basePath}`,
    },
  );

  return <RouterProvider router={router} />;
};

export default AppRoutes;
