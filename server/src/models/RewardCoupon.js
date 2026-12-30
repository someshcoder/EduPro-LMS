const mongoose = require('mongoose');

const rewardCouponSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    badgeId: {
      type: String,
      enum: ['bronze', 'silver', 'gold'],
      required: true,
    },
    discountPercent: { type: Number, required: true, min: 1, max: 100 },
    status: {
      type: String,
      enum: ['active', 'used', 'expired'],
      default: 'active',
      index: true,
    },
    usedOnOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentOrder' },
    usedOnPurchase: { type: mongoose.Schema.Types.ObjectId, ref: 'Purchase' },
    usedAt: { type: Date },
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Ensure each badge generates at most one milestone coupon per user
rewardCouponSchema.index({ user: 1, badgeId: 1 }, { unique: true });

module.exports = mongoose.model('RewardCoupon', rewardCouponSchema);
