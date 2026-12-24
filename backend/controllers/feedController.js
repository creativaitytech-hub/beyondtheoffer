const Job = require("../models/Job");
const Quiz = require("../models/Quiz");
const User = require("../models/User");
const sendCached = require("../cache");

const ACTIVE = { isActive: { $ne: false } };

// @desc    Every open job and event plus the student count, with only the fields the site shows
// @route   GET /api/feed
const getFeed = async (req, res) => {
  try {
    const [jobs, events, students] = await Promise.all([
      Job.find(ACTIVE)
        .select("title company location type batch salary deadline link verified jobKind description createdAt updatedAt")
        .sort({ createdAt: -1 })
        .lean(),
      Quiz.find(ACTIVE)
        .select("title organiser platform eventType prizes deadline link verified createdAt updatedAt")
        .sort({ createdAt: -1 })
        .lean(),
      User.countDocuments(),
    ]);
    // The description is only used in the search-engine data of the landing page's closing-next rows
    for (const j of jobs) j.description = j.deadline ? j.description?.slice(0, 160) : undefined;
    sendCached(res, { jobs, events, students });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

module.exports = { getFeed };
