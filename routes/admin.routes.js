const EmailCode = require("../models/EmailCode");
const FixedDeposit = require("../models/FixedDeposit");
const LockedFund = require("../models/LockedFund");
const fixedDepositService = require("../services/fixedDepositService");
const lockedFundsService = require("../services/lockedFundsService");
const CardTopUp = require("../models/CardTopUp");
const cardTopUpService = require("../services/cardTopUpService");
const CryptoDeposit = require("../models/CryptoDeposit");
const cryptoDepositService = require("../services/cryptoDepositService");
const Transfer = require("../models/Transfer");
const transferService = require("../services/transferService");
const KYCApplication = require("../models/KYCApplication");
const Document = require("../models/Document");
const AccountRestriction = require("../models/AccountRestriction");
const {
  approveKyc,
  rejectKyc,
  requestMoreInfo,
} = require("../services/kycService");
const express = require("express");
const bcrypt = require("bcryptjs");
const router = express.Router();
const Card = require("../models/Card");
const cardService = require("../services/cardService");
const requireAdmin = require("../middleware/requireAdmin");
const User = require("../models/User");
const Account = require("../models/Account");
const Transaction = require("../models/Transaction");
const SystemSetting = require("../models/SystemSetting");
const {
  creditAccount,
  debitAccount,
} = require("../services/transactionService");

router.get("/login", (req, res) => {
  res.render("admin/login", {
    title: "Admin login",
    error: null,
    layout: false,
  });
});

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const admin = await User.findOne({
      email: email.toLowerCase(),
      role: "admin",
    });

    if (!admin || !(await bcrypt.compare(password, admin.passwordHash))) {
      return res.status(401).render("admin/login", {
        title: "Admin login",
        error: "Incorrect email or password.",
        layout: false,
      });
    }

    req.session.user = {
      id: admin._id,
      firstName: admin.firstName,
      role: admin.role,
    };
    res.redirect("/admin/dashboard");
  } catch (err) {
    next(err);
  }
});

router.post("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/admin/login"));
});

router.get("/dashboard", requireAdmin, async (req, res, next) => {
  try {
    const [
      totalCustomers,
      activeAccounts,
      pendingKyc,
      tierCounts,
      pendingTransfers,
      pendingCards,
      pendingCrypto,
      pendingCardTopUps,
      balancesByCurrency,
      lockedFundsTotals,
      fixedDepositTotals,
    ] = await Promise.all([
      User.countDocuments({ role: "customer" }),
      Account.countDocuments({ status: "active" }),
      KYCApplication.countDocuments({ status: "pending" }),
      Account.aggregate([{ $group: { _id: "$tier", count: { $sum: 1 } } }]),
      Transfer.countDocuments({
        transferType: "external",
        status: { $in: ["pending", "held"] },
      }),
      Card.countDocuments({ status: "requested" }),
      CryptoDeposit.countDocuments({ status: "pending" }),
      CardTopUp.countDocuments({ status: "pending" }),
      Account.aggregate([
        { $group: { _id: "$currency", total: { $sum: "$totalBalance" } } },
      ]),
      LockedFund.aggregate([
        {
          $match: {
            status: { $in: ["active", "early_withdrawal_pending", "held"] },
          },
        },
        { $group: { _id: "$currency", total: { $sum: "$principal" } } },
      ]),
      FixedDeposit.aggregate([
        {
          $match: {
            status: { $in: ["active", "early_withdrawal_pending", "held"] },
          },
        },
        { $group: { _id: "$currency", total: { $sum: "$principal" } } },
      ]),
    ]);

    res.render("admin/dashboard", {
      title: "Admin overview",
      layout: "layouts/admin",
      totalCustomers,
      activeAccounts,
      pendingKyc,
      tierCounts,
      pendingTransfers,
      pendingCards,
      pendingCrypto,
      pendingCardTopUps,
      balancesByCurrency,
      lockedFundsTotals,
      fixedDepositTotals,
    });
  } catch (err) {
    next(err);
  }
});

// --- Customer list with search ---
router.get("/customers", requireAdmin, async (req, res, next) => {
  try {
    const { q, tier, status } = req.query;
    const userFilter = { role: "customer" };

    if (q) {
      const regex = new RegExp(q, "i");
      userFilter.$or = [
        { firstName: regex },
        { lastName: regex },
        { email: regex },
        { phone: regex },
      ];
    }
    if (status) userFilter.accountStatus = status;

    const users = await User.find(userFilter)
      .sort({ createdAt: -1 })
      .limit(100);
    const userIds = users.map((u) => u._id);

    const accountFilter = { userId: { $in: userIds } };
    if (tier) accountFilter.tier = Number(tier);
    if (q)
      accountFilter.$or = [
        ...(accountFilter.$or || []),
        { accountNumber: new RegExp(q, "i") },
      ];

    const accounts = await Account.find(accountFilter);
    const accountByUser = new Map(accounts.map((a) => [String(a.userId), a]));

    // If filtering by tier/account-number, only keep users that have a matching account
    const matchedUserIds =
      tier || (q && accounts.length)
        ? new Set(accounts.map((a) => String(a.userId)))
        : null;

    const customers = users
      .filter(
        (u) =>
          !matchedUserIds ||
          matchedUserIds.has(String(u._id)) ||
          accountByUser.has(String(u._id)),
      )
      .map((u) => ({
        user: u,
        account: accountByUser.get(String(u._id)) || null,
      }))
      .filter(
        (row) => !tier || (row.account && row.account.tier === Number(tier)),
      );

    res.render("admin/customers", {
      title: "Customers",
      layout: "layouts/admin",
      customers,
      query: req.query,
    });
  } catch (err) {
    next(err);
  }
});

// --- Single customer profile ---
router.get("/customers/:id", requireAdmin, async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user)
      return res
        .status(404)
        .render("errors/404", { title: "Not found", layout: false });

    const account = await Account.findOne({ userId: user._id });
    const transactions = await Transaction.find({ userId: user._id })
      .sort({ createdAt: -1 })
      .limit(20);

    res.render("admin/customer-profile", {
      title: `${user.firstName} ${user.lastName}`,
      layout: "layouts/admin",
      user,
      account,
      transactions,
      message: null,
    });
  } catch (err) {
    next(err);
  }
});

// --- Credit / debit ---
router.post("/customers/:id/balance", requireAdmin, async (req, res, next) => {
  try {
    const { action, amount, description } = req.body;
    const userId = req.params.id;

    if (action === "credit") {
      await creditAccount({ userId, amount, description });
    } else {
      await debitAccount({ userId, amount, description });
    }

    res.redirect(`/admin/customers/${userId}`);
  } catch (err) {
    next(err);
  }
});

// --- Tier change ---
router.post("/customers/:id/tier", requireAdmin, async (req, res, next) => {
  try {
    const { tier } = req.body;
    const settings = await SystemSetting.getSettings();
    const limits = settings.tierLimits[`tier${tier}`];

    await Account.findOneAndUpdate(
      { userId: req.params.id },
      {
        tier: Number(tier),
        dailyLimit: limits.daily,
        monthlyLimit: limits.monthly,
      },
    );

    res.redirect(`/admin/customers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

// --- Status change ---
router.post("/customers/:id/status", requireAdmin, async (req, res, next) => {
  try {
    const { status } = req.body;

    await User.findByIdAndUpdate(req.params.id, { accountStatus: status });
    await Account.findOneAndUpdate({ userId: req.params.id }, { status });

    res.redirect(`/admin/customers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

// --- Account restrictions ---
router.get("/account-restrictions", requireAdmin, async (req, res, next) => {
  try {
    const filter = {};
    const status = String(req.query.status || "");

    if (status === "active") filter.isActive = true;
    if (status === "inactive") filter.isActive = false;
    if (["not_submitted", "pending", "changes_requested", "rejected", "approved"].includes(status)) {
      filter.submissionStatus = status;
    }

    const restrictions = await AccountRestriction.find(filter)
      .populate("userId", "firstName lastName email")
      .sort({ updatedAt: -1 });

    res.render("admin/account-restrictions", {
      title: "Account restrictions",
      layout: "layouts/admin",
      restrictions,
      statusFilter: status,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/account-restrictions/new", requireAdmin, async (req, res, next) => {
  try {
    const customers = await User.find({ role: "customer" })
      .select("firstName lastName email")
      .sort({ firstName: 1, lastName: 1 })
      .limit(500);

    res.render("admin/account-restriction-form", {
      title: "Create account restriction",
      layout: "layouts/admin",
      restriction: null,
      customers,
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/account-restrictions", requireAdmin, async (req, res, next) => {
  try {
    const clean = (value, max = 2000) => String(value || "").trim().slice(0, max);
    const userId = clean(req.body.userId, 100);
    const customer = await User.findOne({ _id: userId, role: "customer" });

    if (!customer) {
      return res.status(400).send("Please select a valid customer account.");
    }

    const existing = await AccountRestriction.findOne({
      userId: customer._id,
      isActive: true,
    });

    if (existing) {
      return res.status(409).send("This customer already has an active restriction. Edit the existing restriction instead.");
    }

    const heading = clean(req.body.heading, 160);
    const reason = clean(req.body.reason, 500);
    const explanation = clean(req.body.explanation);
    const instructions = clean(req.body.instructions, 2000);
    const requiredDocumentText = clean(req.body.requiredDocumentText, 1000);
    const frontDocumentLabel = clean(req.body.frontDocumentLabel, 100);
    const backDocumentLabel = clean(req.body.backDocumentLabel, 100);
    const submitButtonLabel = clean(req.body.submitButtonLabel, 80);

    if (
      !heading ||
      !reason ||
      !explanation ||
      !instructions ||
      !requiredDocumentText ||
      !frontDocumentLabel ||
      !backDocumentLabel ||
      !submitButtonLabel
    ) {
      return res.status(400).send("Please complete all required restriction fields.");
    }

    await AccountRestriction.create({
      userId: customer._id,
      heading,
      reason,
      explanation,
      instructions,
      requiredDocumentText,
      frontDocumentLabel,
      backDocumentLabel,
      submitButtonLabel,
      adminNotes: clean(req.body.adminNotes),
      createdBy: req.session.user.id,
      history: [{
        action: "created",
        note: "Account restriction created by an administrator.",
        actorId: req.session.user.id,
      }],
    });

    res.redirect("/admin/account-restrictions");
  } catch (err) {
    next(err);
  }
});

// --- Account restriction document review ---
router.get("/account-restrictions/:id/review", requireAdmin, async (req, res, next) => {
  try {
    const restriction = await AccountRestriction.findById(req.params.id)
      .populate("userId", "firstName lastName email")
      .populate("frontDocumentId")
      .populate("backDocumentId");

    if (!restriction) {
      return res.status(404).render("errors/404", {
        title: "Not found",
        layout: false,
      });
    }

    res.render("admin/account-restriction-review", {
      title: "Review account restriction",
      layout: "layouts/admin",
      restriction,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/account-restrictions/:id/document/:side", requireAdmin, async (req, res, next) => {
  try {
    const side = req.params.side;
    if (!["front", "back"].includes(side)) {
      return res.status(404).send("Document not found.");
    }

    const restriction = await AccountRestriction.findById(req.params.id);
    if (!restriction) return res.status(404).send("Restriction not found.");

    const documentId = side === "front"
      ? restriction.frontDocumentId
      : restriction.backDocumentId;

    if (!documentId) return res.status(404).send("Document not found.");

    const doc = await Document.findOne({
      _id: documentId,
      userId: restriction.userId,
      accountRestrictionId: restriction._id,
      restrictionSide: side,
      documentType: "restriction_document",
    });

    if (!doc) return res.status(404).send("Document not found.");

    res.set({
      "Content-Type": doc.mimeType,
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    res.send(doc.fileData);
  } catch (err) {
    next(err);
  }
});

async function reviewRestriction(req, res, next, decision) {
  try {
    const restriction = await AccountRestriction.findById(req.params.id);
    if (!restriction) return res.status(404).send("Restriction not found.");

    if (!restriction.isActive) {
      return res.status(409).send("This restriction is no longer active.");
    }

    if (restriction.submissionStatus !== "pending") {
      return res.status(409).send("There is no pending document submission to review.");
    }

    const note = String(req.body.note || "").trim().slice(0, 2000);
    if (!note) {
      return res.status(400).send("Please provide an explanation for this review decision.");
    }

    const front = await Document.findOne({
      _id: restriction.frontDocumentId,
      userId: restriction.userId,
      accountRestrictionId: restriction._id,
      restrictionSide: "front",
      documentType: "restriction_document",
    });

    const back = await Document.findOne({
      _id: restriction.backDocumentId,
      userId: restriction.userId,
      accountRestrictionId: restriction._id,
      restrictionSide: "back",
      documentType: "restriction_document",
    });

    if (!front || !back) {
      return res.status(409).send("Both submitted documents must be available before review.");
    }

    const now = new Date();
    restriction.reviewNote = note;
    restriction.reviewedBy = req.session.user.id;
    restriction.reviewedAt = now;
    restriction.updatedBy = req.session.user.id;

    if (decision === "approve") {
      restriction.submissionStatus = "approved";
      restriction.isActive = false;
      front.status = "approved";
      back.status = "approved";
      front.rejectionReason = "";
      back.rejectionReason = "";
      restriction.history.push({
        action: "approved",
        note,
        actorId: req.session.user.id,
        createdAt: now,
      });
    } else if (decision === "reject") {
      restriction.submissionStatus = "rejected";
      restriction.isActive = true;
      front.status = "rejected";
      back.status = "rejected";
      front.rejectionReason = note;
      back.rejectionReason = note;
      restriction.history.push({
        action: "rejected",
        note,
        actorId: req.session.user.id,
        createdAt: now,
      });
    } else if (decision === "resubmit") {
      restriction.submissionStatus = "changes_requested";
      restriction.isActive = true;
      front.status = "rejected";
      back.status = "rejected";
      front.rejectionReason = note;
      back.rejectionReason = note;
      restriction.history.push({
        action: "resubmission_requested",
        note,
        actorId: req.session.user.id,
        createdAt: now,
      });
    } else {
      return res.status(400).send("Invalid review decision.");
    }

    await Promise.all([front.save(), back.save()]);
    await restriction.save();

    res.redirect(`/admin/account-restrictions/${restriction._id}/review`);
  } catch (err) {
    next(err);
  }
}

router.post("/account-restrictions/:id/approve", requireAdmin, (req, res, next) => {
  return reviewRestriction(req, res, next, "approve");
});

router.post("/account-restrictions/:id/reject", requireAdmin, (req, res, next) => {
  return reviewRestriction(req, res, next, "reject");
});

router.post("/account-restrictions/:id/request-resubmission", requireAdmin, (req, res, next) => {
  return reviewRestriction(req, res, next, "resubmit");
});

router.get("/account-restrictions/:id/edit", requireAdmin, async (req, res, next) => {
  try {
    const restriction = await AccountRestriction.findById(req.params.id)
      .populate("userId", "firstName lastName email");

    if (!restriction) {
      return res.status(404).render("errors/404", {
        title: "Not found",
        layout: false,
      });
    }

    res.render("admin/account-restriction-form", {
      title: "Edit account restriction",
      layout: "layouts/admin",
      restriction,
      customers: [],
      error: null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/account-restrictions/:id", requireAdmin, async (req, res, next) => {
  try {
    const restriction = await AccountRestriction.findById(req.params.id);

    if (!restriction) {
      return res.status(404).send("Restriction not found.");
    }

    const clean = (value, max = 2000) => String(value || "").trim().slice(0, max);
    const heading = clean(req.body.heading, 160);
    const reason = clean(req.body.reason, 500);
    const explanation = clean(req.body.explanation);
    const instructions = clean(req.body.instructions, 2000);
    const requiredDocumentText = clean(req.body.requiredDocumentText, 1000);
    const frontDocumentLabel = clean(req.body.frontDocumentLabel, 100);
    const backDocumentLabel = clean(req.body.backDocumentLabel, 100);
    const submitButtonLabel = clean(req.body.submitButtonLabel, 80);

    if (
      !heading ||
      !reason ||
      !explanation ||
      !instructions ||
      !requiredDocumentText ||
      !frontDocumentLabel ||
      !backDocumentLabel ||
      !submitButtonLabel
    ) {
      return res.status(400).send("Please complete all required restriction fields.");
    }

    restriction.heading = heading;
    restriction.reason = reason;
    restriction.explanation = explanation;
    restriction.instructions = instructions;
    restriction.requiredDocumentText = requiredDocumentText;
    restriction.frontDocumentLabel = frontDocumentLabel;
    restriction.backDocumentLabel = backDocumentLabel;
    restriction.submitButtonLabel = submitButtonLabel;
    restriction.adminNotes = clean(req.body.adminNotes);
    restriction.updatedBy = req.session.user.id;
    restriction.history.push({
      action: "updated",
      note: "Restriction instructions or settings updated.",
      actorId: req.session.user.id,
    });

    await restriction.save();
    res.redirect("/admin/account-restrictions");
  } catch (err) {
    next(err);
  }
});

router.post("/account-restrictions/:id/deactivate", requireAdmin, async (req, res, next) => {
  try {
    const restriction = await AccountRestriction.findById(req.params.id);

    if (!restriction) {
      return res.status(404).send("Restriction not found.");
    }

    restriction.isActive = false;
    restriction.updatedBy = req.session.user.id;
    restriction.history.push({
      action: "deactivated",
      note: "Restriction deactivated by an administrator.",
      actorId: req.session.user.id,
    });

    await restriction.save();
    res.redirect("/admin/account-restrictions");
  } catch (err) {
    next(err);
  }
});

// --- KYC review ---
router.get("/kyc", requireAdmin, async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;

    const applications = await KYCApplication.find(filter)
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });

    res.render("admin/kyc-list", {
      title: "KYC review",
      layout: "layouts/admin",
      applications,
      statusFilter: req.query.status || "",
    });
  } catch (err) {
    next(err);
  }
});

router.get("/kyc/:id", requireAdmin, async (req, res, next) => {
  try {
    const application = await KYCApplication.findById(req.params.id).populate(
      "userId",
    );
    if (!application)
      return res
        .status(404)
        .render("errors/404", { title: "Not found", layout: false });

    const documents = await Document.find({
      kycApplicationId: application._id,
    });

    res.render("admin/kyc-detail", {
      title: "Review application",
      layout: "layouts/admin",
      application,
      documents,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/kyc/:id/approve", requireAdmin, async (req, res, next) => {
  try {
    await approveKyc(req.params.id, req.session.user.id);
    res.redirect("/admin/kyc");
  } catch (err) {
    next(err);
  }
});

router.post("/kyc/:id/reject", requireAdmin, async (req, res, next) => {
  try {
    await rejectKyc(req.params.id, req.session.user.id, req.body.reason);
    res.redirect("/admin/kyc");
  } catch (err) {
    next(err);
  }
});

router.post("/kyc/:id/more-info", requireAdmin, async (req, res, next) => {
  try {
    await requestMoreInfo(req.params.id, req.session.user.id, req.body.note);
    res.redirect("/admin/kyc");
  } catch (err) {
    next(err);
  }
});

// --- Serve a document's raw bytes for preview/download (admin only) ---
router.get("/documents/:id", requireAdmin, async (req, res, next) => {
  try {
    const doc = await Document.findById(req.params.id);
    if (!doc) return res.status(404).send("Not found");
    res.set("Content-Type", doc.mimeType);
    res.send(doc.fileData);
  } catch (err) {
    next(err);
  }
});
router.get("/cards", requireAdmin, async (req, res, next) => {
  try {
    const cards = await Card.find()
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/cards", {
      title: "Cards",
      layout: "layouts/admin",
      cards,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/cards/:id", requireAdmin, async (req, res, next) => {
  try {
    const card = await Card.findById(req.params.id).populate("userId");
    if (!card)
      return res
        .status(404)
        .render("errors/404", { title: "Not found", layout: false });
    res.render("admin/card-detail", {
      title: "Card request",
      layout: "layouts/admin",
      card,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/cards/:id/approve", requireAdmin, async (req, res, next) => {
  try {
    const card = await Card.findById(req.params.id).populate("userId");
    await cardService.approveCard(req.params.id, card.userId);
    res.redirect(`/admin/cards/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/cards/:id/reject", requireAdmin, async (req, res, next) => {
  try {
    const card = await Card.findById(req.params.id).populate("userId");
    await cardService.rejectCard(req.params.id, card.userId, req.body.reason);
    res.redirect(`/admin/cards/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/cards/:id/delay", requireAdmin, async (req, res, next) => {
  try {
    const card = await Card.findById(req.params.id).populate("userId");
    await cardService.delayCard(
      req.params.id,
      card.userId,
      req.body.reason,
      req.body.newDate,
    );
    res.redirect(`/admin/cards/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/cards/:id/ship", requireAdmin, async (req, res, next) => {
  try {
    await cardService.markShipped(req.params.id);
    res.redirect(`/admin/cards/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/cards/:id/deliver", requireAdmin, async (req, res, next) => {
  try {
    const card = await Card.findById(req.params.id).populate("userId");
    await cardService.markDelivered(req.params.id, card.userId);
    res.redirect(`/admin/cards/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});
router.get("/transfers", requireAdmin, async (req, res, next) => {
  try {
    const transfers = await Transfer.find({ transferType: "external" })
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/transfers", {
      title: "Transfers",
      layout: "layouts/admin",
      transfers,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/transfers/:id", requireAdmin, async (req, res, next) => {
  try {
    const transfer = await Transfer.findById(req.params.id).populate("userId");
    if (!transfer)
      return res
        .status(404)
        .render("errors/404", { title: "Not found", layout: false });
    res.render("admin/transfer-detail", {
      title: "Transfer",
      layout: "layouts/admin",
      transfer,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/transfers/:id/approve", requireAdmin, async (req, res, next) => {
  try {
    await transferService.approveTransfer(req.params.id);
    res.redirect(`/admin/transfers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/transfers/:id/reject", requireAdmin, async (req, res, next) => {
  try {
    await transferService.rejectTransfer(req.params.id, req.body.reason);
    res.redirect(`/admin/transfers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});

router.post("/transfers/:id/hold", requireAdmin, async (req, res, next) => {
  try {
    await transferService.holdTransfer(req.params.id, req.body.reason);
    res.redirect(`/admin/transfers/${req.params.id}`);
  } catch (err) {
    next(err);
  }
});
router.get("/crypto", requireAdmin, async (req, res, next) => {
  try {
    const deposits = await CryptoDeposit.find()
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/crypto", {
      title: "Crypto deposits",
      layout: "layouts/admin",
      deposits,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/crypto/:id/approve", requireAdmin, async (req, res, next) => {
  try {
    await cryptoDepositService.approveDeposit(req.params.id);
    res.redirect("/admin/crypto");
  } catch (err) {
    next(err);
  }
});

router.post("/crypto/:id/reject", requireAdmin, async (req, res, next) => {
  try {
    await cryptoDepositService.rejectDeposit(req.params.id, req.body.reason);
    res.redirect("/admin/crypto");
  } catch (err) {
    next(err);
  }
});

// --- Settings (crypto addresses + card fee, minimal for now) ---
router.get("/settings", requireAdmin, async (req, res, next) => {
  try {
    const settings = await SystemSetting.getSettings();
    res.render("admin/settings", {
      title: "Settings",
      layout: "layouts/admin",
      settings,
      saved: false,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/settings", requireAdmin, async (req, res, next) => {
  try {
    const { bitcoin, ethereum, usdt, cardFee } = req.body;
    const settings = await SystemSetting.getSettings();

    settings.cryptoAddresses.bitcoin = bitcoin;
    settings.cryptoAddresses.ethereum = ethereum;
    settings.cryptoAddresses.usdt = usdt;
    settings.cardFee = Number(cardFee);
    await settings.save();

    res.render("admin/settings", {
      title: "Settings",
      layout: "layouts/admin",
      settings,
      saved: true,
    });
  } catch (err) {
    next(err);
  }
});
router.get("/card-topups", requireAdmin, async (req, res, next) => {
  try {
    const topUps = await CardTopUp.find()
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/card-topups", {
      title: "Card top-ups",
      layout: "layouts/admin",
      topUps,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/card-topups/:id/approve",
  requireAdmin,
  async (req, res, next) => {
    try {
      await cardTopUpService.approveCardTopUp(req.params.id);
      res.redirect("/admin/card-topups");
    } catch (err) {
      next(err);
    }
  },
);

router.post("/card-topups/:id/reject", requireAdmin, async (req, res, next) => {
  try {
    await cardTopUpService.rejectCardTopUp(req.params.id, req.body.reason);
    res.redirect("/admin/card-topups");
  } catch (err) {
    next(err);
  }
});
router.get("/fixed-deposits", requireAdmin, async (req, res, next) => {
  try {
    const deposits = await FixedDeposit.find()
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/fixed-deposits", {
      title: "Fixed deposits",
      layout: "layouts/admin",
      deposits,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/fixed-deposits/:id/hold",
  requireAdmin,
  async (req, res, next) => {
    try {
      await fixedDepositService.holdFixedDeposit(
        req.params.id,
        req.body.reason,
      );
      res.redirect("/admin/fixed-deposits");
    } catch (err) {
      next(err);
    }
  },
);

router.get("/locked-funds", requireAdmin, async (req, res, next) => {
  try {
    const funds = await LockedFund.find()
      .populate("userId", "firstName lastName email")
      .sort({ createdAt: -1 });
    res.render("admin/locked-funds", {
      title: "Locked funds",
      layout: "layouts/admin",
      funds,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/locked-funds/:id/hold", requireAdmin, async (req, res, next) => {
  try {
    await lockedFundsService.holdLockedFund(req.params.id, req.body.reason);
    res.redirect("/admin/locked-funds");
  } catch (err) {
    next(err);
  }
});
router.get("/codes", requireAdmin, async (req, res, next) => {
  try {
    const codes = await EmailCode.find().sort({ createdAt: -1 }).limit(100);
    res.render("admin/codes", {
      title: "Email codes",
      layout: "layouts/admin",
      codes,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
