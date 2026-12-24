// Public, read-only endpoints. The only script that may ever be pointed at the live site.
import { endpoints, optionsFor } from "./lib/client.js";
import { LIVE, requireStaging } from "./lib/guard.js";
import * as s from "./lib/steps.js";
export { handleSummary } from "./lib/client.js";

const ids = Object.keys(endpoints).filter((id) => endpoints[id].category === "public-read" && !(LIVE && id === "get_instagram_webhook"));
export const options = optionsFor(ids);
export const setup = () => requireStaging({ liveAllowed: true });

export default function () {
  s.openFeedAndNews();
  s.pause(0.5, 1.5);
  s.readViews();
  s.openPostLinks(LIVE ? "latest" : undefined);
  if (!LIVE) s.verifyWebhook();
  s.pause(0.5, 1.5);
}
