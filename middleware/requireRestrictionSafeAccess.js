const AccountRestriction = require("../models/AccountRestriction");

module.exports = async function requireRestrictionSafeAccess(req, res, next) {
  try {
    if (!req.session || !req.session.user || !req.session.user.id) {
      return next();
    }

    const restriction = await AccountRestriction.findOne({
      userId: req.session.user.id,
      isActive: true,
      submissionStatus: { $ne: "approved" },
    });

    res.locals.activeRestriction = restriction || null;

    if (!restriction) {
      return next();
    }

    const allowedGetRoutes = ["/dashboard", "/support"];
    const isAllowedGet =
      req.method === "GET" && allowedGetRoutes.includes(req.path);

    const isAllowedSupportPost =
      req.method === "POST" && req.path === "/support";

    const isAllowedDocumentSubmission =
      req.method === "POST" &&
      /^\/restrictions\/[^/]+\/documents$/.test(req.path);

    if (
      isAllowedGet ||
      isAllowedSupportPost ||
      isAllowedDocumentSubmission
    ) {
      return next();
    }

    return res.redirect("/account/dashboard?restriction=active");
  } catch (error) {
    next(error);
  }
};
