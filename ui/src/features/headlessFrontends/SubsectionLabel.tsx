import { Heading } from '@radix-ui/themes';

import type { ReactNode } from 'react';

/**
 * A part of the Headless frontends page, e.g. "Frontends": a quiet label
 * over it, the same for every part.
 */
const SubsectionLabel = ({ children }: { children: ReactNode }) => (
  <Heading as="h2" size="2" weight="medium" color="gray">
    {children}
  </Heading>
);

export default SubsectionLabel;
