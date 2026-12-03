const AccountRestriction = require("../models/AccountRestriction");

module.exports = async function requireNoActiveRestriction(req, res, next) {
  try {
    const restriction = await AccountRestriction.findOne({
      userId: req.session.user.id,
      isActive: true,
      submissionStatus: { $ne: "approved" },
    }).select("_id");

    if (restriction) {
      return res.redirect("/account/dashboard?restriction=active");
    }

    next();
  } catch (err) {
    next(err);
  }
};
