// Astro's inline setup must define astro-island before Canvas extends it.
// The post-Astro Vite build provides this module from the generated HTML.
import 'virtual:astro-hydration';
import './lib/canvas-island';
import './styles/hydration.css';
