const rewardService = require('../services/reward.service');
const RewardProfile = require('../models/RewardProfile');
const PointLedger = require('../models/PointLedger');
const RewardCoupon = require('../models/RewardCoupon');

/**
 * @desc    Get authenticated user's live Rewards Dashboard
 * @route   GET /api/rewards/dashboard
 */
exports.getDashboard = async (req, res) => {
  try {
    const dashboard = await rewardService.getRewardsDashboard(req.user._id);
    res.json({ success: true, dashboard });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get paginated point activity history for authenticated user
 * @route   GET /api/rewards/history
 */
exports.getHistory = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = { user: req.user._id };
    if (req.query.activityType) {
      filter.activityType = req.query.activityType;
    }

    const [entries, total] = await Promise.all([
      PointLedger.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      PointLedger.countDocuments(filter),
    ]);

    res.json({
      success: true,
      history: entries,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Validate a reward coupon code and preview discount for an item
 * @route   POST /api/rewards/validate-coupon
 */
exports.validateCoupon = async (req, res) => {
  try {
    const { code, itemType, itemId } = req.body;
    const result = await rewardService.validateCouponForUser({
      userId: req.user._id,
      code,
      itemType: itemType || null,
      itemId: itemId || null,
    });

    res.json({
      success: true,
      message: `${result.discountPercent}% OFF coupon "${result.code}" applied!`,
      coupon: {
        code: result.code,
        badgeId: result.badgeId,
        discountPercent: result.discountPercent,
        couponDiscount: result.couponDiscount,
        payableBeforeCoupon: result.payableBeforeCoupon,
        finalPayable: result.finalPayable,
        itemName: result.itemName,
      },
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin Rewards overview (totals, coupons, top learners)
 * @route   GET /api/rewards/admin/overview
 */
exports.getAdminOverview = async (req, res) => {
  try {
    const [pointsAgg, couponStats, badgeStats, topLearners] = await Promise.all([
      RewardProfile.aggregate([
        {
          $group: {
            _id: null,
            totalProfiles: { $sum: 1 },
            totalPoints: { $sum: '$totalPoints' },
          },
        },
      ]),
      RewardCoupon.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      RewardProfile.aggregate([
        { $group: { _id: '$currentBadge', count: { $sum: 1 } } },
      ]),
      RewardProfile.find({ totalPoints: { $gt: 0 } })
        .sort({ totalPoints: -1 })
        .limit(10)
        .populate('user', 'name email')
        .lean(),
    ]);

    res.json({
      success: true,
      overview: {
        totalProfiles: pointsAgg[0]?.totalProfiles || 0,
        totalPointsDistributed: pointsAgg[0]?.totalPoints || 0,
        couponStats,
        badgeStats,
        topLearners,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
