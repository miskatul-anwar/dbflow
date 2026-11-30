import DOMPurify from 'dompurify';

/**
 * Defense-in-depth sanitizer for Graphviz and Mermaid SVG markup before injecting
 * into the DOM or saving as `.svg`. Preserves SVG geometry, styles, and Mermaid
 * `<foreignObject>` HTML labels while stripping scripts, event handlers, and active URIs.
 */
export function sanitizeSvg(rawSvg: string): string {
  if (!rawSvg) return '';
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ['foreignObject', 'style'],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'audio', 'video'],
  });
}
