import { library as intelligentUiLibrary } from "@openuidev/intelligent-ui-library";
import { actions } from "./actions";
import { MapMarker, MapView } from "./components/map/map";
import { SearchImage } from "./components/search-image";

/**
 * @openuidev/intelligent-ui-library (the components and @functions a model
 * composes) plus what only Lantas can do: photos it finds for a query, a
 * street map, and copying to the clipboard.
 *
 * Ported from thesysdev/open-intelligent-ui (MIT). The styles are imported by
 * the chat card that renders answers, not here, so the prompt generator can
 * load this module in Node.
 */
export const library = intelligentUiLibrary.extend({
  components: { add: [SearchImage, MapView, MapMarker] },
  actions: { add: actions },
});

// The prompt generator picks up this export by name.
export { promptOptions } from "./prompt-options";
