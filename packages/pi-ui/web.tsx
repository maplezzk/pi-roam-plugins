import { defineFacet } from "@earendil-works/pi-roam/v1";
import "./tokens.css";

// Pure token provider: only defines inert --ui-* variables.
// Leaves Pi Roam's --semantic-* tokens and host elements completely untouched so themes stay reversible.
export default defineFacet(() => {});
