// Rocket worker facet: a project's part in every session below it, from `project-worker.ts`. All mutable state is
// scoped to the facet attempt so plugin reloads leave no closures behind.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveProjectPart } from "./project-worker.ts";

export default defineFacet((host) => serveProjectPart(host));
