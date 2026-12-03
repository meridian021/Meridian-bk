const mongoose = require("mongoose");

const restrictionHistorySchema = new mongoose.Schema(
  {
    action: {
      type: String,
      enum: [
        "created",
        "updated",
        "deactivated",
        "submitted",
        "approved",
        "rejected",
        "resubmission_requested",
      ],
      required: true,
    },
    note: { type: String, trim: true, default: "" },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const accountRestrictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },

    heading: {
      type: String,
      trim: true,
      default: "Additional verification required",
    },
    reason: { type: String, trim: true, default: "" },
    explanation: { type: String, trim: true, default: "" },
    instructions: { type: String, trim: true, default: "" },
    requiredDocumentText: {
      type: String,
      trim: true,
      default: "Please upload the requested supporting document.",
    },
    frontDocumentLabel: {
      type: String,
      trim: true,
      default: "Front of document",
    },
    backDocumentLabel: {
      type: String,
      trim: true,
      default: "Back of document",
    },
    submitButtonLabel: {
      type: String,
      trim: true,
      default: "Submit documents",
    },

    submissionStatus: {
      type: String,
      enum: ["not_submitted", "pending", "changes_requested", "rejected", "approved"],
      default: "not_submitted",
      index: true,
    },
    frontDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Document",
      default: null,
    },
    backDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Document",
      default: null,
    },
    reviewNote: { type: String, trim: true, default: "" },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: { type: Date, default: null },

    adminNotes: { type: String, trim: true, default: "" },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    history: { type: [restrictionHistorySchema], default: [] },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AccountRestriction", accountRestrictionSchema);
