const Stat = require("../models/Stat");
const sendCached = require("../cache");

const KEY = "siteViews";

// @desc    Total visits to the site
// @route   GET /api/views
const getSiteViews = (req, res) =>
  sendCached(res, "views", async () => {
    const stat = await Stat.findOne({ key: KEY }).select("value").lean();
    return { views: stat?.value || 0 };
  });

const add = (visits) =>
  Stat.findOneAndUpdate({ key: KEY }, { $inc: { value: visits } }, { new: true, upsert: true, setDefaultsOnInsert: true })
    .select("value")
    .lean();

// Visits that arrive while one save is running are saved together by the next one, so a rush costs
// a few database writes instead of one per visitor. Everyone still waits for their own save.
let waiting = null;
let saving = Promise.resolve();
const countVisit = () => {
  if (!waiting) {
    const batch = { visits: 0 };
    batch.saved = saving.then(() => {
      waiting = null;
      // Two first-ever visits can race to create the counter (11000): the retry finds it
      return add(batch.visits).catch((error) => (error?.code === 11000 ? add(batch.visits) : Promise.reject(error)));
    });
    saving = batch.saved.catch(() => {});
    waiting = batch;
  }
  waiting.visits++;
  return waiting.saved;
};

// @desc    Record one site visit (once per browser session)
// @route   POST /api/views
const addSiteView = async (req, res) => {
  try {
    const stat = await countVisit();
    res.json({ views: stat.value });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = { getSiteViews, addSiteView };
