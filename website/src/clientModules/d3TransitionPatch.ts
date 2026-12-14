// Ensure d3-transition patches d3-selection's Selection.prototype.transition
// so Mermaid tooltip hover transitions work even though d3 declares sideEffects: false.
import 'd3-transition';
