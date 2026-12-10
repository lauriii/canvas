import { useNavigate, useParams } from 'react-router';
import { InfoCircledIcon } from '@radix-ui/react-icons';
import { Button, Callout, Flex } from '@radix-ui/themes';

import ChangeForAllPages from '@/components/ChangeForAllPages';
import useEditorNavigation from '@/hooks/useEditorNavigation';
import useOpenSharedPart from '@/hooks/useOpenSharedPart';
import usePreviewAsEditor from '@/hooks/usePreviewAsEditor';
import {
  useGetContentTemplatesQuery,
  useGetPreviewContentEntitiesQuery,
} from '@/services/componentAndLayout';

import type React from 'react';

/**
 * The Layout API's 403 reason when an entity has no editable component tree.
 *
 * @see \Drupal\canvas\Access\ComponentTreeEditAccessCheck::NO_EDITABLE_TREE_REASON
 */
export const NO_EDITABLE_TREE_REASON =
  'This entity has no editable component tree.';

/**
 * Whether a request failed because the entity has no editable component
 * tree, as ContentNotEditable says.
 */
export const isNoEditableTreeError = (error: unknown): boolean =>
  !!error &&
  typeof error === 'object' &&
  'status' in error &&
  String(error.status) === '403' &&
  JSON.stringify(('data' in error && error.data) || '').includes(
    NO_EDITABLE_TREE_REASON,
  );

interface TemplateLinkProps {
  entityType: string;
  bundle: string;
  bundleName: string;
  entityId: string;
}

/**
 * "Edit <Bundle> template", previewing this entity, if it is of that bundle.
 *
 * The 403 doesn't say the entity's bundle: an entity is of a bundle when it
 * is among the bundle's preview content.
 */
const TemplateLink = ({
  entityType,
  bundle,
  bundleName,
  entityId,
}: TemplateLinkProps) => {
  const openSharedPart = useOpenSharedPart();
  const { urlForTemplateEditor } = useEditorNavigation();
  const { data: entities } = useGetPreviewContentEntitiesQuery({
    entityTypeId: entityType,
    bundle,
  });
  if (!entities?.[entityId]) {
    return null;
  }
  return (
    <ChangeForAllPages
      actionLabel={`Edit ${bundleName} template`}
      onAction={() =>
        openSharedPart(
          urlForTemplateEditor({
            entityType,
            bundle,
            viewMode: 'full',
            suggestedPreviewEntityId: entityId,
          }),
        )
      }
    />
  );
};

/**
 * Per-content editing: shown when the template of the open entity stopped
 * exposing slots, so the Layout API returns a 403.
 *
 * Users who may change content templates get "Edit <Bundle> template", as
 * Layers offers while the template exposes slots. Previewing Edit as an
 * editor hides it.
 */
const ContentNotEditable: React.FC = () => {
  const navigate = useNavigate();
  const { entityType = '', entityId = '' } = useParams();
  const { hasPermission } = usePreviewAsEditor();
  const mayEditTemplates = hasPermission('contentTemplates');
  const { data: templates } = useGetContentTemplatesQuery(undefined, {
    skip: !mayEditTemplates || !entityType,
  });
  // The bundles with a full content template: the entity's is one of them.
  const bundles = mayEditTemplates
    ? Object.entries(templates?.[entityType]?.bundles ?? {}).filter(
        ([, bundle]) => !!bundle.viewModes.full,
      )
    : [];

  return (
    <Flex align="center" justify="center" width="100%">
      <Flex maxWidth="400px">
        <Callout.Root color="gray">
          <Callout.Icon>
            <InfoCircledIcon />
          </Callout.Icon>
          <Callout.Text>
            This content can no longer be edited in Canvas because its template
            no longer exposes any editable areas. Any content already entered is
            preserved and reappears if a slot is exposed again.
          </Callout.Text>
          <Flex direction="column" align="start" gap="3" mt="1">
            {bundles.map(([bundle, { label }]) => (
              <TemplateLink
                key={bundle}
                entityType={entityType}
                bundle={bundle}
                bundleName={label}
                entityId={entityId}
              />
            ))}
            {/* Surface, not soft: a soft gray button would vanish into the
                gray callout. Size 1, as the template link above it. */}
            <Button
              size="1"
              variant="surface"
              color="gray"
              onClick={() => navigate('/editor')}
            >
              Back to content
            </Button>
          </Flex>
        </Callout.Root>
      </Flex>
    </Flex>
  );
};

export default ContentNotEditable;
