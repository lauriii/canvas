import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Flex, TextField } from '@radix-ui/themes';

import type { FormEvent } from 'react';

interface LibraryToolbarProps {
  searchTerm: string;
  onSearch: (term: string) => void;
}

/**
 * The Library's search field.
 *
 * The Library only inserts. Folders are made in Build's Editors' library
 * section, and code components in its Code components section.
 */
const LibraryToolbar = ({ searchTerm, onSearch }: LibraryToolbarProps) => (
  <Flex direction="row" gap="2" mb="4">
    <form
      style={{ flexGrow: '1' }}
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
      }}
    >
      <TextField.Root
        autoComplete="off"
        id="canvas-navigation-search"
        placeholder="Search…"
        radius="medium"
        aria-label="Search content"
        size="1"
        value={searchTerm}
        onChange={(e) => onSearch(e.target.value)}
      >
        <TextField.Slot>
          <MagnifyingGlassIcon height="16" width="16" />
        </TextField.Slot>
      </TextField.Root>
    </form>
  </Flex>
);

export default LibraryToolbar;
