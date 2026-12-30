const mongoose = require('mongoose');

const pointLedgerSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    activityType: {
      type: String,
      enum: [
        'module_complete',
        'forum_question',
        'answer_upvote',
        'daily_streak',
        'quiz_pass',
        'admin_adjustment',
      ],
      required: true,
    },
    points: { type: Number, required: true },
    sourceKey: { type: String, required: true },
    description: { type: String, trim: true },
    metadata: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true }
);

// Prevent duplicate point awards for the same user, activity, and sourceKey
pointLedgerSchema.index({ user: 1, activityType: 1, sourceKey: 1 }, { unique: true });
pointLedgerSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('PointLedger', pointLedgerSchema);
