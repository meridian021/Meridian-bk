const bcrypt = require("bcryptjs");
const SupportMessage = require("../models/SupportMessage");
const supportService = require("../services/supportService");
const FixedDeposit = require("../models/FixedDeposit");
const LockedFund = require("../models/LockedFund");
const fixedDepositService = require("../services/fixedDepositService");
const lockedFundsService = require("../services/lockedFundsService");
const CardTopUp = require("../models/CardTopUp");
const cardTopUpService = require("../services/cardTopUpService");
const CryptoDeposit = require("../models/CryptoDeposit");
const cryptoDepositService = require("../services/cryptoDepositService");
const SystemSetting = require("../models/SystemSetting");
const express = require("express");
const router = express.Router();
const Card = require("../models/Card");
const cardService = require("../services/cardService");
const Transfer = require("../models/Transfer");
const transferService = require("../services/transferService");
const requireAuth = require("../middleware/requireAuth");
const requireNoActiveRestriction = require("../middleware/requireNoActiveRestriction");
const upload = require("../middleware/upload");
const User = require("../models/User");
const Account = require("../models/Account");
const KYCApplication = require("../models/KYCApplication");
const Document = require("../models/Document");
const AccountRestriction = require("../models/AccountRestriction");

// --- Customer account restriction document submission ---
router.post(
  "/restrictions/:id/documents",
  requireAuth,
  upload.fields([
    { name: "frontDocument", maxCount: 1 },
    { name: "backDocument", maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const restriction = await AccountRestriction.findOne({
        _id: req.params.id,
        userId: req.session.user.id,
        isActive: true,
        submissionStatus: { $in: ["not_submitted", "changes_requested", "rejected"] },
      });

      if (!restriction) {
        return res.redirect("/account/dashboard?restriction=unavailable");
      }

      if (
        !req.files ||
        !req.files.frontDocument ||
        !req.files.frontDocument[0] ||
        !req.files.backDocument ||
        !req.files.backDocument[0]
      ) {
        return res.redirect("/account/dashboard?restriction=missing-files");
      }

      const frontFile = req.files.frontDocument[0];
      const backFile = req.files.backDocument[0];

      const [frontDocument, backDocument] = await Promise.all([
        Document.create({
          userId: req.session.user.id,
          accountRestrictionId: restriction._id,
          restrictionSide: "front",
          documentType: "restriction_document",
          fileData: frontFile.buffer,
          mimeType: frontFile.mimetype,
          originalName: frontFile.originalname,
          fileSize: frontFile.size,
          status: "pending",
        }),
        Document.create({
          userId: req.session.user.id,
          accountRestrictionId: restriction._id,
          restrictionSide: "back",
          documentType: "restriction_document",
          fileData: backFile.buffer,
          mimeType: backFile.mimetype,
          originalName: backFile.originalname,
          fileSize: backFile.size,
          status: "pending",
        }),
      ]);

      restriction.frontDocumentId = frontDocument._id;
      restriction.backDocumentId = backDocument._id;
      restriction.submissionStatus = "pending";
      restriction.reviewNote = "";
      restriction.reviewedBy = null;
      restriction.reviewedAt = null;
      restriction.history.push({
        action: "submitted",
        note: "Customer submitted both requested documents for review.",
        actorId: req.session.user.id,
      });

      await restriction.save();

      res.redirect("/account/dashboard?restriction=submitted");
    } catch (err) {
      next(err);
    }
  },
);

router.get("/upgrade", requireAuth, async (req, res, next) => {
  try {
    const account = await Account.findOne({ userId: req.session.user.id });
    const latestApplication = await KYCApplication.findOne({
      userId: req.session.user.id,
    }).sort({ createdAt: -1 });

    res.render("customer/upgrade", {
      title: "Upgrade your account",
      account,
      latestApplication,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/upgrade/tier2", requireAuth, async (req, res, next) => {
  try {
    const account = await Account.findOne({ userId: req.session.user.id });
    if (account.tier !== 1) return res.redirect("/account/upgrade");
    res.render("customer/upgrade-tier2", {
      title: "Upgrade to Tier 2",
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/upgrade/tier2",
  requireAuth,
  upload.fields([
    { name: "governmentId", maxCount: 1 },
    { name: "proofOfAddress", maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const { occupation, employer, governmentIdNumber } = req.body;

      if (!req.files || !req.files.governmentId || !req.files.proofOfAddress) {
        return res.status(400).render("customer/upgrade-tier2", {
          title: "Upgrade to Tier 2",
          error:
            "Both a government ID and proof of address document are required.",
        });
      }

      const application = await KYCApplication.create({
        userId: req.session.user.id,
        tierRequested: 2,
        submittedInfo: { occupation, employer, governmentIdNumber },
        status: "pending",
      });

      const govIdFile = req.files.governmentId[0];
      const addressFile = req.files.proofOfAddress[0];

      await Document.create({
        userId: req.session.user.id,
        kycApplicationId: application._id,
        documentType: "government_id",
        fileData: govIdFile.buffer,
        mimeType: govIdFile.mimetype,
        originalName: govIdFile.originalname,
        fileSize: govIdFile.size,
      });

      await Document.create({
        userId: req.session.user.id,
        kycApplicationId: application._id,
        documentType: "proof_of_address",
        fileData: addressFile.buffer,
        mimeType: addressFile.mimetype,
        originalName: addressFile.originalname,
        fileSize: addressFile.size,
      });

      await User.findByIdAndUpdate(req.session.user.id, {
        kycStatus: "pending",
        occupation,
        employer,
      });

      res.redirect("/account/upgrade");
    } catch (err) {
      next(err);
    }
  },
);
router.get("/upgrade/tier3", requireAuth, async (req, res, next) => {
  try {
    const account = await Account.findOne({ userId: req.session.user.id });
    if (account.tier !== 2) return res.redirect("/account/upgrade");
    res.render("customer/upgrade-tier3", {
      title: "Upgrade to Tier 3",
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/upgrade/tier3",
  requireAuth,
  upload.fields([
    { name: "passportPhoto", maxCount: 1 },
    { name: "proofOfAddress", maxCount: 1 },
    { name: "cardImage", maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const { sourceOfFunds, expectedActivity, additionalInfo } = req.body;

      if (
        !req.files ||
        !req.files.passportPhoto ||
        !req.files.proofOfAddress ||
        !req.files.cardImage
      ) {
        return res.status(400).render("customer/upgrade-tier3", {
          title: "Upgrade to Tier 3",
          error:
            "A passport photo, proof of address, and card image are all required.",
        });
      }

      const application = await KYCApplication.create({
        userId: req.session.user.id,
        tierRequested: 3,
        submittedInfo: { sourceOfFunds, expectedActivity, additionalInfo },
        status: "pending",
      });

      const fileMap = {
        passportPhoto: "passport_photo",
        proofOfAddress: "proof_of_address",
        cardImage: "card_image",
      };

      for (const [fieldName, documentType] of Object.entries(fileMap)) {
        const file = req.files[fieldName][0];
        await Document.create({
          userId: req.session.user.id,
          kycApplicationId: application._id,
          documentType,
          fileData: file.buffer,
          mimeType: file.mimetype,
          originalName: file.originalname,
          fileSize: file.size,
        });
      }

      await User.findByIdAndUpdate(req.session.user.id, {
        kycStatus: "pending",
      });

      res.redirect("/account/upgrade");
    } catch (err) {
      next(err);
    }
  },
);
router.get("/card", requireAuth, async (req, res, next) => {
  try {
    const card = await Card.findOne({ userId: req.session.user.id }).sort({
      createdAt: -1,
    });
    const user = await User.findById(req.session.user.id);
    res.render("customer/card", {
      title: "Debit card",
      card,
      user,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/card/request", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    const { shippingAddress } = req.body;

    if (!shippingAddress || !shippingAddress.trim()) {
      const card = await Card.findOne({ userId: req.session.user.id }).sort({
        createdAt: -1,
      });
      const user = await User.findById(req.session.user.id);
      return res.status(400).render("customer/card", {
        title: "Debit card",
        card,
        user,
        error: "Please enter a shipping address.",
      });
    }

    const user = await User.findById(req.session.user.id);
    await cardService.requestCard(req.session.user.id, user, shippingAddress);
    res.redirect("/account/card");
  } catch (err) {
    next(err);
  }
});
router.get("/transfers", requireAuth, async (req, res, next) => {
  try {
    const transfers = await Transfer.find({
      userId: req.session.user.id,
      transferType: "external",
    }).sort({ createdAt: -1 });
    res.render("customer/transfers", {
      title: "Transfers",
      transfers,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/transfers/external", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await transferService.createExternalTransfer(req.session.user.id, req.body);
    res.redirect("/account/transfers");
  } catch (err) {
    if (err.status === 400) {
      const transfers = await Transfer.find({
        userId: req.session.user.id,
        transferType: "external",
      }).sort({ createdAt: -1 });
      return res.status(400).render("customer/transfers", {
        title: "Transfers",
        transfers,
        error: err.publicMessage,
      });
    }
    next(err);
  }
});

router.get("/create-pin", requireAuth, async (req, res, next) => {
  try {
    res.render("customer/create-pin", { title: "Create transfer PIN" });
  } catch (err) {
    next(err);
  }
});
router.get("/topup", requireAuth, async (req, res, next) => {
  try {
    const settings = await SystemSetting.getSettings();
    const cryptoDeposits = await CryptoDeposit.find({
      userId: req.session.user.id,
    }).sort({ createdAt: -1 });
    const cardTopUps = await CardTopUp.find({
      userId: req.session.user.id,
    }).sort({ createdAt: -1 });

    res.render("customer/topup", {
      title: "Top up account",
      addresses: settings.cryptoAddresses,
      cryptoDeposits,
      cardTopUps,
      cryptoError: null,
      cardError: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/topup/card", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await cardTopUpService.createCardTopUp(req.session.user.id, req.body);
    res.redirect("/account/topup");
  } catch (err) {
    if (err.status === 400) {
      const settings = await SystemSetting.getSettings();
      const cryptoDeposits = await CryptoDeposit.find({
        userId: req.session.user.id,
      }).sort({ createdAt: -1 });
      const cardTopUps = await CardTopUp.find({
        userId: req.session.user.id,
      }).sort({ createdAt: -1 });
      return res.status(400).render("customer/topup", {
        title: "Top up account",
        addresses: settings.cryptoAddresses,
        cryptoDeposits,
        cardTopUps,
        cryptoError: null,
        cardError: err.publicMessage,
      });
    }
    next(err);
  }
});

router.post("/crypto", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await cryptoDepositService.createDeposit(req.session.user.id, req.body);
    res.redirect("/account/topup");
  } catch (err) {
    if (err.status === 400) {
      const settings = await SystemSetting.getSettings();
      const cryptoDeposits = await CryptoDeposit.find({
        userId: req.session.user.id,
      }).sort({ createdAt: -1 });
      const cardTopUps = await CardTopUp.find({
        userId: req.session.user.id,
      }).sort({ createdAt: -1 });
      return res.status(400).render("customer/topup", {
        title: "Top up account",
        addresses: settings.cryptoAddresses,
        cryptoDeposits,
        cardTopUps,
        cryptoError: err.publicMessage,
        cardError: null,
      });
    }
    next(err);
  }
});
// --- Fixed deposits ---
router.get("/fixed-deposits", requireAuth, async (req, res, next) => {
  try {
    let deposits = await FixedDeposit.find({
      userId: req.session.user.id,
    }).sort({ createdAt: -1 });
    deposits = await Promise.all(
      deposits.map((fd) => fixedDepositService.syncFixedDeposit(fd)),
    );
    const settings = await SystemSetting.getSettings();
    res.render("customer/fixed-deposits", {
      title: "Fixed deposits",
      deposits,
      addresses: settings.cryptoAddresses,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/fixed-deposits", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await fixedDepositService.createFixedDeposit(req.session.user.id, req.body);
    res.redirect("/account/fixed-deposits");
  } catch (err) {
    if (err.status === 400) {
      const deposits = await FixedDeposit.find({
        userId: req.session.user.id,
      }).sort({ createdAt: -1 });
      return res.status(400).render("customer/fixed-deposits", {
        title: "Fixed deposits",
        deposits,
        error: err.publicMessage,
      });
    }
    next(err);
  }
});

router.post(
  "/fixed-deposits/:id/extend",
  requireAuth,
  requireNoActiveRestriction,
  async (req, res, next) => {
    try {
      await fixedDepositService.extendMaturity(
        req.params.id,
        req.session.user.id,
        req.body.newDate,
      );
      res.redirect("/account/fixed-deposits");
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/fixed-deposits/:id/early-withdrawal",
  requireAuth,
  requireNoActiveRestriction,
  async (req, res, next) => {
    try {
      await fixedDepositService.requestEarlyWithdrawal(
        req.params.id,
        req.session.user.id,
      );
      res.redirect("/account/fixed-deposits");
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/fixed-deposits/:id/pay-fee",
  requireAuth,
  requireNoActiveRestriction,
  async (req, res, next) => {
    try {
      const fd = await FixedDeposit.findOne({
        _id: req.params.id,
        userId: req.session.user.id,
      });
      const cryptoDepositService = require("../services/cryptoDepositService");
      await cryptoDepositService.createDeposit(req.session.user.id, {
        network: req.body.network,
        amount: fd.earlyWithdrawalFeeAmount,
        txReference: req.body.txReference,
        purpose: "early_withdrawal_fee",
        feeForModel: "FixedDeposit",
        feeForId: fd._id,
      });
      res.redirect("/account/fixed-deposits");
    } catch (err) {
      next(err);
    }
  },
);

// --- Locked funds ---
router.get("/locked-funds", requireAuth, async (req, res, next) => {
  try {
    let funds = await LockedFund.find({ userId: req.session.user.id }).sort({
      createdAt: -1,
    });
    funds = await Promise.all(
      funds.map((lf) => lockedFundsService.syncLockedFund(lf)),
    );
    const settings = await SystemSetting.getSettings();
    res.render("customer/locked-funds", {
      title: "Locked funds",
      funds,
      addresses: settings.cryptoAddresses,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/locked-funds", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await lockedFundsService.createLockedFund(req.session.user.id, req.body);
    res.redirect("/account/locked-funds");
  } catch (err) {
    if (err.status === 400) {
      const funds = await LockedFund.find({ userId: req.session.user.id }).sort(
        { createdAt: -1 },
      );
      return res.status(400).render("customer/locked-funds", {
        title: "Locked funds",
        funds,
        error: err.publicMessage,
      });
    }
    next(err);
  }
});

router.post("/locked-funds/:id/extend", requireAuth, requireNoActiveRestriction, async (req, res, next) => {
  try {
    await lockedFundsService.extendUnlockDate(
      req.params.id,
      req.session.user.id,
      req.body.newDate,
    );
    res.redirect("/account/locked-funds");
  } catch (err) {
    next(err);
  }
});

router.post(
  "/locked-funds/:id/early-withdrawal",
  requireAuth,
  requireNoActiveRestriction,
  async (req, res, next) => {
    try {
      await lockedFundsService.requestEarlyWithdrawal(
        req.params.id,
        req.session.user.id,
      );
      res.redirect("/account/locked-funds");
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/locked-funds/:id/pay-fee",
  requireAuth,
  requireNoActiveRestriction,
  async (req, res, next) => {
    try {
      const lf = await LockedFund.findOne({
        _id: req.params.id,
        userId: req.session.user.id,
      });
      const cryptoDepositService = require("../services/cryptoDepositService");
      await cryptoDepositService.createDeposit(req.session.user.id, {
        network: req.body.network,
        amount: lf.earlyWithdrawalFeeAmount,
        txReference: req.body.txReference,
        purpose: "early_withdrawal_fee",
        feeForModel: "LockedFund",
        feeForId: lf._id,
      });
      res.redirect("/account/locked-funds");
    } catch (err) {
      next(err);
    }
  },
);
// --- Support ---
async function renderSupport(
  req,
  res,
  { error = null, formData = {}, status = 200 } = {},
) {
  const user = await User.findById(req.session.user.id);
  const messages = await SupportMessage.find({ userId: user._id }).sort({
    createdAt: -1,
  });
  res.status(status).render("customer/support", {
    title: "Support",
    user,
    messages,
    categories: supportService.SUPPORT_CATEGORIES,
    error,
    formData,
    sent: req.query.sent === "1",
  });
}

router.get("/support", requireAuth, async (req, res, next) => {
  try {
    await renderSupport(req, res);
  } catch (err) {
    next(err);
  }
});

router.post("/support", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findById(req.session.user.id);

    // Name and email always come from the account, never from the form.
    await supportService.submitMessage({
      userId: user._id,
      source: "support",
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
      category: req.body.category,
      subject: req.body.subject,
      message: req.body.message,
    });

    res.redirect("/account/support?sent=1");
  } catch (err) {
    if (err.status === 400) {
      return renderSupport(req, res, {
        error: err.publicMessage,
        formData: req.body,
        status: 400,
      });
    }
    next(err);
  }
});
router.get("/change-password", requireAuth, (req, res) => {
  res.render("customer/change-password", {
    title: "Change password",
    error: null,
    success: false,
  });
});

router.post("/change-password", requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;
    const user = await User.findById(req.session.user.id);

    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return res.status(400).render("customer/change-password", {
        title: "Change password",
        error: "Your current password is incorrect.",
        success: false,
      });
    }
    if (newPassword.length < 8) {
      return res.status(400).render("customer/change-password", {
        title: "Change password",
        error: "Your new password must be at least 8 characters.",
        success: false,
      });
    }
    if (newPassword !== confirmNewPassword) {
      return res.status(400).render("customer/change-password", {
        title: "Change password",
        error: "New passwords do not match.",
        success: false,
      });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await user.save();

    res.render("customer/change-password", {
      title: "Change password",
      error: null,
      success: true,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
