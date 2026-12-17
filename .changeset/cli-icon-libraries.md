---
'@drupal-canvas/cli': minor
---

Add icon library sync to `canvas push` and `canvas pull`.

- Declare icon libraries in `canvas.brand-kit.json` under `icons.libraries`.
  Each library reads its SVG files from `icons/<id>/`, or from the directory
  in its `source` property, such as `node_modules/lucide-static/icons`.
- `canvas push` checks every declared library before it writes to the site.
  It uploads only new or changed files and deletes canvas-managed libraries
  that are no longer declared.
- `canvas pull` declares the site's canvas-managed libraries and downloads
  their SVG files, except for libraries that declare a `source`. A site whose
  Drupal Canvas module has no icon libraries is skipped with a warning.
- Icon libraries follow `--include-brand-kit` and `--no-include-brand-kit`.
