/**
 * @file
 *
 * Definition to derive a type of a prop based on its schema.
 *
 * This is used to produce a distinct set of types to be presented on the UI
 * when defining props for a code component.
 *
 * E.g. the serialized prop schema could have the following shape:
 * @code
 * {
 *   "type": "string",
 *   "format": "uri",
 * }
 * @endcode
 *
 * Which would be derived as the "link" type. The same shape without the
 * "format" property would be derived as the "text" type.
 *
 * Each type also has an icon, which shows the type of a prop wherever the prop
 * is referred to, such as on an input linked to it.
 *
 * @see config/schema/canvas.schema.yml#canvas.js_component.*.mapping.props
 */

import {
  CalendarIcon,
  ColorWheelIcon,
  FileIcon,
  FileTextIcon,
  ImageIcon,
  Link2Icon,
  ListBulletIcon,
  SwitchIcon,
  TextAlignLeftIcon,
  TextIcon,
  ValueIcon,
  VideoIcon,
} from '@radix-ui/react-icons';

import type { CodeComponentPropSerialized } from '@/types/CodeComponent';

const derivedPropTypes = [
  {
    type: 'text' as const,
    icon: TextIcon,
    displayName: 'Text',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' &&
      !prop.$ref &&
      !prop.format &&
      !prop.contentMediaType &&
      !prop['x-formatting-context'] &&
      (!prop.enum || prop.enum.length === 0),
    init: {
      type: 'string',
    },
  },
  {
    type: 'formattedText' as const,
    icon: TextAlignLeftIcon,
    displayName: 'Formatted text',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' &&
      prop.contentMediaType === 'text/html' &&
      prop['x-formatting-context'] === 'block',
    init: {
      type: 'string',
      contentMediaType: 'text/html',
      'x-formatting-context': 'block',
    },
  },
  {
    type: 'link' as const,
    icon: Link2Icon,
    displayName: 'Link',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' &&
      ['uri', 'uri-reference'].includes(prop.format as string),
    init: {
      type: 'string',
      format: 'uri-reference',
    },
  },
  {
    type: 'image' as const,
    icon: ImageIcon,
    displayName: 'Image',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'object' &&
      prop.$ref === 'json-schema-definitions://canvas.module/image',
    init: {
      type: 'object',
      $ref: 'json-schema-definitions://canvas.module/image',
      example: {
        src: 'https://placehold.co/800x600@2x.png?alternateWidths=https%3A%2F%2Fplacehold.co%2F%7Bwidth%7Dx%7Bheight%7D%402x.png',
        width: 800,
        height: 600,
        alt: 'Example image placeholder',
      },
    },
  },
  {
    type: 'video' as const,
    icon: VideoIcon,
    displayName: 'Video',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'object' &&
      prop.$ref === 'json-schema-definitions://canvas.module/video',
    init: {
      type: 'object',
      $ref: 'json-schema-definitions://canvas.module/video',
      example: {
        src: '/ui/assets/videos/mountain_wide.mp4',
        poster: 'https://placehold.co/1920x1080.png?text=Widescreen',
      },
    },
  },
  {
    type: 'document' as const,
    icon: FileTextIcon,
    displayName: 'Document',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'object' &&
      prop.$ref === 'json-schema-definitions://canvas.module/document',
    init: {
      type: 'object',
      $ref: 'json-schema-definitions://canvas.module/document',
      example: {
        src: '/ui/assets/documents/sample.pdf',
        filename: 'sample.pdf',
        mimetype: 'application/pdf',
      },
    },
  },
  {
    type: 'date' as const,
    icon: CalendarIcon,
    displayName: 'Date and time',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' &&
      ['date', 'date-time'].includes(prop.format as string),
    init: {
      type: 'string',
      format: 'date',
    },
  },
  {
    type: 'boolean' as const,
    icon: SwitchIcon,
    displayName: 'Boolean',
    derive: (prop: CodeComponentPropSerialized) => prop.type === 'boolean',
    init: {
      type: 'boolean',
      example: false,
    },
  },
  {
    type: 'integer' as const,
    icon: ValueIcon,
    displayName: 'Integer',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'integer' && (!prop.enum || prop.enum.length === 0),
    init: {
      type: 'integer',
    },
  },
  {
    type: 'number' as const,
    icon: ValueIcon,
    displayName: 'Number',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'number' && (!prop.enum || prop.enum.length === 0),
    init: {
      type: 'number',
    },
  },
  {
    type: 'listText' as const,
    icon: ListBulletIcon,
    displayName: 'List: text',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' && prop.enum && prop.enum.length > 0,
    init: {
      type: 'string',
      enum: [],
    },
  },
  {
    type: 'listInteger' as const,
    icon: ListBulletIcon,
    displayName: 'List: integer',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'integer' && prop.enum && prop.enum.length > 0,
    init: {
      type: 'integer',
      enum: [],
    },
  },
  {
    type: 'contentEntityReference' as const,
    icon: FileIcon,
    displayName: 'Content entity reference',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'object' &&
      prop.$ref ===
        'json-schema-definitions://canvas.module/content-entity-reference',
    init: {
      type: 'object',
      $ref: 'json-schema-definitions://canvas.module/content-entity-reference',
    },
  },
  {
    type: 'color' as const,
    icon: ColorWheelIcon,
    displayName: 'Color',
    derive: (prop: CodeComponentPropSerialized) =>
      prop.type === 'string' &&
      prop.$ref === 'json-schema-definitions://canvas.module/color',
    init: {
      type: 'string',
      $ref: 'json-schema-definitions://canvas.module/color',
      example: '#ffffff',
    },
  },
];

export default derivedPropTypes;
