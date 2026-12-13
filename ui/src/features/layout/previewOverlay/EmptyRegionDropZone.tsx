import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { kebabCase } from 'lodash';
import TemplateIcon from '@assets/icons/template.svg?react';
import { useDroppable } from '@dnd-kit/core';
import { BoxModelIcon, FileTextIcon } from '@radix-ui/react-icons';
import { Text } from '@radix-ui/themes';

import { useAppSelector } from '@/app/hooks';
import {
  selectLayout,
  selectRegionSlotAnchor,
  selectRegionStructure,
} from '@/features/layout/layoutModelSlice';
import { selectEditorFrameContext } from '@/features/ui/uiSlice';
import { useTemplateCaption } from '@/hooks/useTemplateCaption';

import type React from 'react';
import type { RegionNode } from '@/features/layout/layoutModelSlice';

import styles from '@/features/layout/previewOverlay/PreviewOverlay.module.css';

export interface EmptyRegionDropZoneProps {
  region: RegionNode;
}
const EmptyRegionDropZone: React.FC<EmptyRegionDropZoneProps> = (props) => {
  const { region } = props;
  const layout = useAppSelector(selectLayout);
  const [activeName, setActiveName] = useState('');
  const [activeOrigin, setActiveOrigin] = useState('');
  const isTemplateRoute =
    useAppSelector(selectEditorFrameContext) === 'template';
  // A region anchored by a slot (an exposed slot in per-content editing, or a
  // page template slot in the template editor) has a drop zone captioned with
  // the slot's label, not the page caption.
  const isSlotRegion = !!useAppSelector((state) =>
    selectRegionSlotAnchor(state, region.id),
  );

  const regionIndex = layout.findIndex((r) => r.id === region.id);
  const regionPath = [regionIndex, 0];
  const accepts = ['overlay', 'library'];
  // Nothing may be dropped into a region whose structure the server locks.
  const canChangeStructure = useAppSelector((state) =>
    selectRegionStructure(state, region.id),
  );

  const {
    setNodeRef: setDropRef,
    isOver,
    active,
  } = useDroppable({
    id: region.id,
    disabled: !accepts.includes(activeOrigin) || !canChangeStructure,
    data: {
      region: region,
      path: regionPath,
      accepts,
    },
  });

  const templateCaption = useTemplateCaption();

  useEffect(() => {
    if (isOver && active) {
      setActiveName(active.data?.current?.name);
    } else {
      setActiveName('');
    }
  }, [active, isOver]);

  useEffect(() => {
    if (active) {
      setActiveOrigin(active.data?.current?.origin);
    } else {
      setActiveOrigin('');
    }
  }, [active]);

  return (
    // A slot region sits in the preview's markup at slot size, so it uses the
    // compact empty slot drop zone, not the full-page one.
    <div
      className={
        isSlotRegion ? styles.emptySlotContainer : styles.emptyPageContainer
      }
    >
      <div
        className={clsx(
          isSlotRegion ? styles.emptySlotDropZone : styles.emptyPageDropZone,
          {
            [styles.isOver]: isOver,
          },
        )}
        ref={setDropRef}
        data-testid={`canvas-empty-region-drop-zone-${kebabCase(region.name)}`}
      >
        {activeName ? (
          activeName
        ) : isSlotRegion ? (
          <>
            <BoxModelIcon />
            <div>{region.name}</div>
          </>
        ) : (
          <>
            {isTemplateRoute ? <TemplateIcon /> : <FileTextIcon />}
            <Text weight={'medium'} mt="2" trim="start">
              {isTemplateRoute ? templateCaption || 'Template' : 'Page content'}
            </Text>
            <div className={styles.regionMessage}>Place items here</div>
          </>
        )}
      </div>
    </div>
  );
};

export default EmptyRegionDropZone;
