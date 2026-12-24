// The whole Express API as one function on the same project as the site: no second deployment and no
// second hop per request. frontend/vercel.json sends /api/<route> here; req.url keeps the full path.
import app from "../../backend/server.js";

export default app;
