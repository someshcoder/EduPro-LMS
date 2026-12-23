const RewardProfile = require('../models/RewardProfile');
const PointLedger = require('../models/PointLedger');
const RewardCoupon = require('../models/RewardCoupon');
const Purchase = require('../models/Purchase');
const ParentPackage = require('../models/ParentPackage');
const Package = require('../models/Package');
const Progress = require('../models/Progress');
const ForumAnswer = require('../models/ForumAnswer');
const User = require('../models/User');
const { getActiveUserCourseAccess } = require('../utils/accessControl');
const { sendRewardCouponEmail } = require('../utils/email');
const {
  BADGE_MILESTONES,
  REWARD_POINTS,
  getISTDateString,
  getISTYesterdayString,
  generateCouponCode,
} = require('../config/rewards');

/**
 * Ensures a RewardProfile exists for the given user.
 */
const getOrCreateProfile = async (userId) => {
  let profile = await RewardProfile.findOne({ user: userId });
  if (!profile) {
    try {
      profile = await RewardProfile.create({ user: userId });
    } catch (err) {
      if (err.code === 11000) {
        profile = await RewardProfile.findOne({ user: userId });
      } else {
        throw err;
      }
    }
  }
  return profile;
};

/**
 * Creates a unique milestone coupon for a user+badge idempotently.
 */
const createMilestoneCoupon = async (userId, milestone) => {
  const existing = await RewardCoupon.findOne({ user: userId, badgeId: milestone.id });
  if (existing) {
    return { coupon: existing, created: false };
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCouponCode(milestone.id);
    try {
      const coupon = await RewardCoupon.create({
        user: userId,
        code,
        badgeId: milestone.id,
        discountPercent: milestone.rewardPct,
        status: 'active',
        expiresAt: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000), // 180 days validity
      });

      // Send email non-blockingly if SMTP credentials are configured
      if (
        process.env.EMAIL_USER &&
        !process.env.EMAIL_USER.includes('your_email') &&
        process.env.EMAIL_PASS &&
        !process.env.EMAIL_PASS.includes('your_email')
      ) {
        const user = await User.findById(userId).select('name email');
        if (user?.email) {
          sendRewardCouponEmail(
            user.email,
            user.name || 'Learner',
            milestone.label,
            milestone.rewardPct,
            coupon.code
          ).catch((e) => console.error('Reward email error:', e.message));
        }
      }

      return { coupon, created: true };
    } catch (err) {
      if (err.code === 11000) {
        // Check if { user, badgeId } already exists due to concurrent request
        const raceExisting = await RewardCoupon.findOne({ user: userId, badgeId: milestone.id });
        if (raceExisting) {
          return { coupon: raceExisting, created: false };
        }
        // Otherwise code collided — retry with a fresh random code
        continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to generate unique reward coupon code.');
};

/**
 * Checks if totalPoints unlocked any new milestones, updates profile badge,
 * and auto-generates unique milestone discount coupons.
 */
const evaluateMilestones = async (userId, profileDoc = null) => {
  const profile = profileDoc || (await getOrCreateProfile(userId));
  const newlyUnlocked = [];
  let highestBadge = profile.currentBadge || 'none';
  let modified = false;

  for (const milestone of BADGE_MILESTONES) {
    if (profile.totalPoints >= milestone.points) {
      const alreadyRecorded = profile.unlockedBadges.some((b) => b.badgeId === milestone.id);
      if (!alreadyRecorded) {
        profile.unlockedBadges.push({
          badgeId: milestone.id,
          unlockedAt: new Date(),
          pointsAtUnlock: profile.totalPoints,
        });
        newlyUnlocked.push(milestone.id);
        modified = true;
      }

      // Always ensure coupon exists for unlocked badge
      await createMilestoneCoupon(userId, milestone);
      highestBadge = milestone.id;
    }
  }

  if (profile.currentBadge !== highestBadge) {
    profile.currentBadge = highestBadge;
    modified = true;
  }

  if (modified) {
    await profile.save();
  }

  return { profile, newlyUnlocked };
};

/**
 * Idempotently awards points for a specific user, activityType, and sourceKey.
 * Uses PointLedger's unique index on (user, activityType, sourceKey) to prevent duplicates.
 */
const awardPoints = async ({ userId, activityType, points, sourceKey, description = '', metadata = {} }) => {
  if (!userId || !activityType || !sourceKey || !points || points <= 0) {
    return { awarded: false, reason: 'Invalid point award parameters' };
  }

  await getOrCreateProfile(userId);

  try {
    const ledgerEntry = await PointLedger.create({
      user: userId,
      activityType,
      points,
      sourceKey: String(sourceKey),
      description,
      metadata,
    });

    const updatedProfile = await RewardProfile.findOneAndUpdate(
      { user: userId },
      { $inc: { totalPoints: points } },
      { new: true }
    );

    const { profile, newlyUnlocked } = await evaluateMilestones(userId, updatedProfile);

    return {
      awarded: true,
      points,
      totalPoints: profile.totalPoints,
      currentBadge: profile.currentBadge,
      newlyUnlocked,
      ledgerEntry,
    };
  } catch (err) {
    if (err.code === 11000) {
      return { awarded: false, duplicate: true };
    }
    throw err;
  }
};

/**
 * Records daily login streak (IST timezone) and awards daily streak points once per day.
 */
const recordDailyLoginStreak = async (userId) => {
  if (!userId) return { awarded: false };

  const todayStr = getISTDateString();
  const yesterdayStr = getISTYesterdayString();
  const existingProfile = await getOrCreateProfile(userId);

  if (existingProfile.loginStreak?.lastLoginDate === todayStr) {
    return {
      awarded: false,
      alreadyLoggedToday: true,
      streak: existingProfile.loginStreak.current || 1,
    };
  }

  const nextStreak =
    existingProfile.loginStreak?.lastLoginDate === yesterdayStr
      ? (existingProfile.loginStreak.current || 0) + 1
      : 1;
  const longest = Math.max(existingProfile.loginStreak?.longest || 0, nextStreak);

  // Atomic check-and-set so concurrent logins cannot double-increment streak on the same day
  const updated = await RewardProfile.findOneAndUpdate(
    {
      user: userId,
      'loginStreak.lastLoginDate': { $ne: todayStr },
    },
    {
      $set: {
        'loginStreak.current': nextStreak,
        'loginStreak.longest': longest,
        'loginStreak.lastLoginDate': todayStr,
      },
    },
    { new: true }
  );

  if (!updated) {
    return { awarded: false, alreadyLoggedToday: true, streak: existingProfile.loginStreak?.current || nextStreak };
  }

  const streakPoints = Math.min(REWARD_POINTS.DAILY_STREAK_MAX, nextStreak * REWARD_POINTS.DAILY_STREAK_BASE);
  const awardRes = await awardPoints({
    userId,
    activityType: 'daily_streak',
    points: streakPoints,
    sourceKey: `streak_${todayStr}`,
    description: `Day ${nextStreak} Daily Login Streak`,
    metadata: { date: todayStr, streak: nextStreak },
  });

  return {
    ...awardRes,
    streak: nextStreak,
    longest,
  };
};

/**
 * Computes payable amount before coupon discount for a given user + itemType + itemId.
 * Mirrors payment.service.js pricing logic strictly from trusted DB records.
 */
const computePayableBeforeCoupon = async ({ userId, itemType, itemId }) => {
  const now = new Date();

  if (itemType === 'course') {
    const coursePkg = await Package.findById(itemId);
    if (!coursePkg || !coursePkg.isPublished) {
      const err = new Error('Selected course not found or unavailable.');
      err.statusCode = 404;
      throw err;
    }
    const price =
      coursePkg.discountPrice && coursePkg.discountPrice > 0 ? coursePkg.discountPrice : coursePkg.price;
    return {
      itemName: coursePkg.title,
      standardPrice: price,
      previousPaidAdjusted: 0,
      payableBeforeCoupon: price,
    };
  }

  if (itemType === 'parent_package' || itemType === 'package_upgrade') {
    const targetPkg = await ParentPackage.findById(itemId);
    if (!targetPkg || !targetPkg.isPublished) {
      const err = new Error('Selected package not found or unavailable.');
      err.statusCode = 404;
      throw err;
    }

    const activeParentPurchases = await Purchase.find({
      user: userId,
      itemType: { $in: ['parent_package', 'package_upgrade'] },
      status: 'active',
      expiresAt: { $gt: now },
    }).populate('parentPackage');

    let highestTierOrder = 0;
    let previousPurchase = null;
    for (const p of activeParentPurchases) {
      if (p.parentPackage && p.parentPackage.tierOrder > highestTierOrder) {
        highestTierOrder = p.parentPackage.tierOrder;
        previousPurchase = p;
      }
    }

    if (highestTierOrder >= targetPkg.tierOrder) {
      const err = new Error('You already have active access to this or a higher package.');
      err.statusCode = 400;
      throw err;
    }

    const standardPrice =
      targetPkg.discountPrice && targetPkg.discountPrice > 0 ? targetPkg.discountPrice : targetPkg.price;
    const previousPaidAdjusted =
      previousPurchase && targetPkg.tierOrder > previousPurchase.parentPackage.tierOrder
        ? previousPurchase.totalAmount || 0
        : 0;

    return {
      itemName: targetPkg.name,
      standardPrice,
      previousPaidAdjusted,
      payableBeforeCoupon: Math.max(0, standardPrice - previousPaidAdjusted),
    };
  }

  const err = new Error('Invalid item type for coupon validation.');
  err.statusCode = 400;
  throw err;
};

/**
 * Validates a RewardCoupon for checkout and calculates discount preview.
 */
const validateCouponForUser = async ({ userId, code, itemType = null, itemId = null, payableBeforeCoupon = null }) => {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    const err = new Error('Please enter a coupon code.');
    err.statusCode = 400;
    throw err;
  }

  const coupon = await RewardCoupon.findOne({ code: cleanCode });
  if (!coupon) {
    const err = new Error('Invalid reward coupon code.');
    err.statusCode = 404;
    throw err;
  }

  if (coupon.user.toString() !== userId.toString()) {
    const err = new Error('This reward coupon belongs to another account.');
    err.statusCode = 403;
    throw err;
  }

  if (coupon.status === 'used') {
    const err = new Error('This reward coupon has already been redeemed.');
    err.statusCode = 400;
    throw err;
  }

  if (coupon.status === 'expired' || (coupon.expiresAt && coupon.expiresAt <= new Date())) {
    if (coupon.status !== 'expired') {
      coupon.status = 'expired';
      await coupon.save();
    }
    const err = new Error('This reward coupon has expired.');
    err.statusCode = 400;
    throw err;
  }

  let effectivePayableBeforeCoupon = payableBeforeCoupon;
  let itemName = null;
  let standardPrice = null;
  let previousPaidAdjusted = 0;

  if (effectivePayableBeforeCoupon === null && itemType && itemId) {
    const pricing = await computePayableBeforeCoupon({ userId, itemType, itemId });
    effectivePayableBeforeCoupon = pricing.payableBeforeCoupon;
    itemName = pricing.itemName;
    standardPrice = pricing.standardPrice;
    previousPaidAdjusted = pricing.previousPaidAdjusted;
  }

  if (effectivePayableBeforeCoupon !== null && effectivePayableBeforeCoupon <= 0) {
    const err = new Error('Coupons cannot be applied to ₹0 upgrades.');
    err.statusCode = 400;
    throw err;
  }

  const couponDiscount =
    effectivePayableBeforeCoupon !== null
      ? Math.min(
          effectivePayableBeforeCoupon,
          Math.round((effectivePayableBeforeCoupon * coupon.discountPercent) / 100)
        )
      : 0;

  const finalPayable =
    effectivePayableBeforeCoupon !== null
      ? Math.max(0, effectivePayableBeforeCoupon - couponDiscount)
      : null;

  return {
    coupon,
    code: coupon.code,
    badgeId: coupon.badgeId,
    discountPercent: coupon.discountPercent,
    couponDiscount,
    payableBeforeCoupon: effectivePayableBeforeCoupon,
    finalPayable,
    itemName,
    standardPrice,
    previousPaidAdjusted,
  };
};

/**
 * Builds the complete User Rewards Dashboard payload using live MongoDB records.
 */
const getRewardsDashboard = async (userId) => {
  const now = new Date();
  const profile = await getOrCreateProfile(userId);
  const { profile: syncedProfile } = await evaluateMilestones(userId, profile);

  const [
    coupons,
    activeParentPurchases,
    anyPurchasesCount,
    courseAccessMap,
    progressDocs,
    communityAnswers,
    recentHistory,
    moduleCompleteCount,
  ] = await Promise.all([
    RewardCoupon.find({ user: userId }).lean(),
    Purchase.find({
      user: userId,
      itemType: { $in: ['parent_package', 'package_upgrade'] },
      status: 'active',
      expiresAt: { $gt: now },
    })
      .populate('parentPackage', 'name tier tierOrder slug')
      .lean(),
    Purchase.countDocuments({ user: userId, status: { $in: ['active', 'upgraded'] } }),
    getActiveUserCourseAccess(userId),
    Progress.find({ user: userId }).select('package progressPercent completedVideos').lean(),
    ForumAnswer.countDocuments({ author: userId, status: 'active' }),
    PointLedger.find({ user: userId }).sort({ createdAt: -1 }).limit(15).lean(),
    PointLedger.countDocuments({ user: userId, activityType: 'module_complete' }),
  ]);

  // Determine highest active Parent Package
  let highestPurchase = null;
  let highestOrder = 0;
  for (const p of activeParentPurchases) {
    if (p.parentPackage && p.parentPackage.tierOrder > highestOrder) {
      highestOrder = p.parentPackage.tierOrder;
      highestPurchase = p;
    }
  }

  const activePackageTier = highestPurchase?.parentPackage?.tier || 'none';
  const activePackageName = highestPurchase?.parentPackage?.name || 'No Active Package';
  const hasExclusivePerks = activePackageTier === 'ultimate';

  // Calculate overall course progress % across accessible courses
  const accessibleCourseIds = Array.from(courseAccessMap.keys());
  let courseProgress = 0;
  if (accessibleCourseIds.length > 0) {
    const progressMap = new Map(progressDocs.map((p) => [p.package.toString(), p.progressPercent || 0]));
    const totalPct = accessibleCourseIds.reduce((sum, cid) => sum + (progressMap.get(cid) || 0), 0);
    courseProgress = Math.round(totalPct / accessibleCourseIds.length);
  } else if (progressDocs.length > 0) {
    const totalPct = progressDocs.reduce((sum, p) => sum + (p.progressPercent || 0), 0);
    courseProgress = Math.round(totalPct / progressDocs.length);
  }

  // Merge badges with real coupons
  const couponByBadge = new Map(coupons.map((c) => [c.badgeId, c]));
  const badges = BADGE_MILESTONES.map((m) => {
    const unlocked = syncedProfile.totalPoints >= m.points;
    const couponDoc = couponByBadge.get(m.id) || null;
    const isExpired =
      couponDoc &&
      (couponDoc.status === 'expired' || (couponDoc.expiresAt && new Date(couponDoc.expiresAt) <= now));
    return {
      id: m.id,
      label: m.label,
      icon: m.icon,
      points: m.points,
      color: m.color,
      bg: m.bg,
      unlocked,
      rewardPct: m.rewardPct,
      coupon: couponDoc?.code || null,
      couponUsed: couponDoc?.status === 'used',
      couponStatus: couponDoc ? (isExpired ? 'expired' : couponDoc.status) : null,
      expiresAt: couponDoc?.expiresAt || null,
    };
  });

  // Compute next milestone target
  const nextLocked = badges.find((b) => !b.unlocked);
  const nextMilestone = nextLocked ? nextLocked.id : 'gold';
  const nextMilestonePoints = nextLocked ? nextLocked.points : BADGE_MILESTONES[BADGE_MILESTONES.length - 1].points;

  // Dynamic 9-step journey
  const hasCompletedModule =
    moduleCompleteCount > 0 || progressDocs.some((p) => (p.completedVideos?.length || 0) > 0);
  const journey = [
    { step: 'Register', done: true },
    { step: 'Choose Package', done: anyPurchasesCount > 0 || accessibleCourseIds.length > 0 },
    { step: 'Access Courses', done: accessibleCourseIds.length > 0 },
    { step: 'Complete Modules', done: hasCompletedModule },
    { step: 'Earn Points', done: syncedProfile.totalPoints > 0 },
    { step: 'Reach Milestone', done: badges.some((b) => b.unlocked) },
    { step: 'Unlock Badge', done: syncedProfile.currentBadge !== 'none' },
    { step: 'Receive Coupon', done: coupons.length > 0 },
    { step: 'Redeem Reward', done: coupons.some((c) => c.status === 'used') },
  ];

  const activeCurrentBadgeObj =
    badges.find((b) => b.id === syncedProfile.currentBadge) || null;

  return {
    points: syncedProfile.totalPoints,
    nextMilestone,
    nextMilestonePoints,
    currentBadge: syncedProfile.currentBadge,
    currentBadgeInfo: activeCurrentBadgeObj,
    loginStreak: syncedProfile.loginStreak?.current || 0,
    longestStreak: syncedProfile.loginStreak?.longest || 0,
    courseProgress,
    communityAnswers,
    package: activePackageTier,
    packageName: activePackageName,
    hasExclusivePerks,
    badges,
    journey,
    recentHistory,
  };
};

module.exports = {
  getOrCreateProfile,
  evaluateMilestones,
  awardPoints,
  recordDailyLoginStreak,
  validateCouponForUser,
  getRewardsDashboard,
};
