const News = require("../models/News");
const sendCached = require("../cache");

// @desc    Get latest active tech news
// @route   GET /api/news
const getNews = (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
  return sendCached(res, `news-${limit}`, () =>
    News.find({ isActive: { $ne: false } })
      .sort({ date: -1, createdAt: -1 })
      .limit(limit)
      .select("date headline summary whyItMatters topic sourceName link")
      .lean()
  );
};

// @desc    Hide a news item (sync never deletes, so admins hide instead)
// @route   DELETE /api/news/:id
const hideNews = async (req, res) => {
  try {
    const item = await News.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
    if (!item) {
      return res.status(404).json({ message: "News item not found" });
    }
    res.json({ message: "News item hidden" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = { getNews, hideNews };
