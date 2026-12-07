# Vite manifest fixtures

Kernel tests install these files under a virtual Drupal root. Fixed filenames
keep render expectations independent of the local build. Update the Astro
asset manifest and import map together when changing their shared entries.

The UI fixture tests shared and cyclic dependencies. The Astro fixture includes
nested files plus static and dynamic imports to exercise preload selection.
