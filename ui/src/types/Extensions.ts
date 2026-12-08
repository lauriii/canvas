export interface LegacyExtension {
  id: string;
  name: string;
  description: string;
  imgSrc: string;
  component?: any;
}

/**
 * A Canvas UI mode an extension can appear in.
 *
 * @see WorkspaceMode
 */
export type ExtensionMode = 'edit' | 'build';

export interface Extension {
  id: string;
  name: string;
  description: string;
  icon?: string;
  url: string;
  type?: 'canvas' | 'code-editor' | 'page';
  // The modes the extension appears in. Absent, it follows the type: Build
  // for "code-editor" extensions, Edit for the others.
  // @see getExtensionModes()
  modes?: ExtensionMode[];
  api_version: string;
  permissions?: string[];
}

export type ActiveExtension = Extension | null;
