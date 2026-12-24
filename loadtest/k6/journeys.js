// Realistic traffic at a fixed number of people (VUS), for a minute or for a long time (HOLD).
import { optionsFor } from "./lib/client.js";
import { requireStaging } from "./lib/guard.js";
import { someone, USED } from "./lib/journeys.js";
export { handleSummary } from "./lib/client.js";

export const options = optionsFor(USED);
export const setup = () => requireStaging();
export default someone;
