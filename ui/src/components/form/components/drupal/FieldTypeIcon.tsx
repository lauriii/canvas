import {
  CalendarIcon,
  CheckboxIcon,
  DropdownMenuIcon,
  ImageIcon,
  Link2Icon,
  TextIcon,
} from '@radix-ui/react-icons';

import type { FieldValueKind } from './adapterSource';

import styles from './FieldTypeIcon.module.css';

/**
 * The icon of the kind of value of a field, in the prop-link menu and on the
 * badge of a linked prop. It is decoration: the label of the field names it.
 *
 * @see fieldValueKind() in adapters/model/fieldMenu.ts
 */
const FieldTypeIcon = ({
  kind,
  className,
}: {
  kind: FieldValueKind;
  className?: string;
}) => {
  const props = { 'aria-hidden': true, className };
  switch (kind) {
    case 'boolean':
      return <CheckboxIcon {...props} />;
    case 'date':
      return <CalendarIcon {...props} />;
    case 'link':
      return <Link2Icon {...props} />;
    case 'list':
      return <DropdownMenuIcon {...props} />;
    case 'image':
      return <ImageIcon {...props} />;
    case 'number':
      // No icon of the set stands for a number.
      return (
        <span aria-hidden className={`${styles.glyph} ${className ?? ''}`}>
          #
        </span>
      );
    default:
      return <TextIcon {...props} />;
  }
};

export default FieldTypeIcon;
