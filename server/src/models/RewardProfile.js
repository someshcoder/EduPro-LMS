const mongoose = require('mongoose');

const rewardProfileSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    totalPoints: { type: Number, default: 0, min: 0 },
    currentBadge: {
      type: String,
      enum: ['none', 'bronze', 'silver', 'gold'],
      default: 'none',
    },
    loginStreak: {
      current: { type: Number, default: 0 },
      longest: { type: Number, default: 0 },
      lastLoginDate: { type: String, default: null }, // IST YYYY-MM-DD
    },
    unlockedBadges: [
      {
        badgeId: { type: String, enum: ['bronze', 'silver', 'gold'], required: true },
        unlockedAt: { type: Date, default: Date.now },
        pointsAtUnlock: { type: Number, required: true },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('RewardProfile', rewardProfileSchema);
