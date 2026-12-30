/**
 * End-to-End Verification Suite for User Rewards System
 * Tests:
 * 1. Idempotent Point Awarding (Module complete, Forum question, Answer upvote)
 * 2. Daily Login Streak (IST date tracking + same-day idempotency)
 * 3. Milestone Evaluation & Auto-Coupon Generation (Bronze 500 / Silver 1500 / Gold 5000)
 * 4. Rewards Dashboard Aggregation (live progress, answers, package tier, journey)
 * 5. Coupon Validation Security (ownership, invalid, already-used)
 * 6. Checkout Order Discount + Razorpay Fulfillment Coupon Redemption
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const User = require('../src/models/User');
const Package = require('../src/models/Package');
const RewardProfile = require('../src/models/RewardProfile');
const PointLedger = require('../src/models/PointLedger');
const RewardCoupon = require('../src/models/RewardCoupon');
const PaymentOrder = require('../src/models/PaymentOrder');
const Purchase = require('../src/models/Purchase');
const Invoice = require('../src/models/Invoice');
const Transaction = require('../src/models/Transaction');
const rewardService = require('../src/services/reward.service');
const paymentService = require('../src/services/payment.service');
const { getISTDateString, getISTYesterdayString } = require('../src/config/rewards');

let passed = 0;
let failed = 0;

function assert(cond, label) {
  if (cond) {
    console.log(`  ✅ PASS: ${label}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${label}`);
    failed++;
  }
}

async function runTests() {
  const ts = Date.now();
  let userA = null;
  let userB = null;
  let testCourse = null;

  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('📦 Connected to MongoDB.\n');

    userA = await User.create({
      name: 'Rewards Test Student A',
      email: `rewards_test_a_${ts}@courseearn.test`,
      password: 'Password123!',
      role: 'user',
      referralCode: `RWDA${ts.toString().slice(-6)}`,
    });

    userB = await User.create({
      name: 'Rewards Test Student B',
      email: `rewards_test_b_${ts}@courseearn.test`,
      password: 'Password123!',
      role: 'user',
      referralCode: `RWDB${ts.toString().slice(-6)}`,
    });

    testCourse = await Package.findOne({ isPublished: true });
    assert(Boolean(testCourse), '0. Found published test course in DB');

    // 1. Idempotent Point Awarding
    console.log('\n--- TEST 1: Idempotent Point Awarding ---');
    const vid1 = new mongoose.Types.ObjectId();
    const r1 = await rewardService.awardPoints({
      userId: userA._id,
      activityType: 'module_complete',
      points: 50,
      sourceKey: `video_${vid1}`,
      description: 'Completed lecture 1',
    });
    assert(r1.awarded && r1.totalPoints === 50, '1. Module completion awarded +50 pts');

    const r1Dup = await rewardService.awardPoints({
      userId: userA._id,
      activityType: 'module_complete',
      points: 50,
      sourceKey: `video_${vid1}`,
      description: 'Duplicate completion attempt',
    });
    assert(!r1Dup.awarded && r1Dup.duplicate, '2. Duplicate module completion rejected idempotently');

    const rForum = await rewardService.awardPoints({
      userId: userA._id,
      activityType: 'forum_question',
      points: 25,
      sourceKey: `question_${new mongoose.Types.ObjectId()}`,
      description: 'Asked question',
    });
    assert(rForum.awarded && rForum.totalPoints === 75, '3. Forum question awarded +25 pts (total 75)');

    const ansId = new mongoose.Types.ObjectId();
    const rUpvote = await rewardService.awardPoints({
      userId: userA._id,
      activityType: 'answer_upvote',
      points: 40,
      sourceKey: `upvote_${ansId}_${userB._id}`,
      description: 'Helpful answer upvote',
    });
    assert(rUpvote.awarded && rUpvote.totalPoints === 115, '4. Answer upvote awarded +40 pts (total 115)');

    // 2. Daily Login Streak
    console.log('\n--- TEST 2: Daily Login Streak (IST + Idempotency) ---');
    const yesterday = getISTYesterdayString();
    await RewardProfile.findOneAndUpdate(
      { user: userA._id },
      { $set: { 'loginStreak.current': 2, 'loginStreak.longest': 2, 'loginStreak.lastLoginDate': yesterday } }
    );
    const streak1 = await rewardService.recordDailyLoginStreak(userA._id);
    assert(streak1.awarded && streak1.streak === 3 && streak1.points === 30, '5. Consecutive login incremented streak to 3 (+30 pts)');

    const streakDup = await rewardService.recordDailyLoginStreak(userA._id);
    assert(!streakDup.awarded && streakDup.alreadyLoggedToday && streakDup.streak === 3, '6. Second login same IST day did not double-award');

    // 3. Milestone Unlock & Auto-Coupon Generation
    console.log('\n--- TEST 3: Milestones & Auto Coupon Generation ---');
    // Current points = 145. Award +400 -> 545 -> unlocks Bronze (500, 10% OFF)
    const rBronze = await rewardService.awardPoints({
      userId: userA._id,
      activityType: 'quiz_pass',
      points: 400,
      sourceKey: `quiz_${ts}`,
      description: 'Passed quiz milestone test',
    });
    assert(
      rBronze.totalPoints === 545 &&
        rBronze.currentBadge === 'bronze' &&
        rBronze.newlyUnlocked.includes('bronze'),
      '7. Reaching 545 pts unlocked Bronze badge automatically'
    );

    const bronzeCoupon = await RewardCoupon.findOne({ user: userA._id, badgeId: 'bronze' });
    assert(
      Boolean(bronzeCoupon) &&
        bronzeCoupon.discountPercent === 10 &&
        bronzeCoupon.status === 'active' &&
        bronzeCoupon.code.startsWith('BRONZE-'),
      '8. Bronze 10% OFF coupon auto-generated in DB'
    );

    // 4. Dashboard Aggregation
    console.log('\n--- TEST 4: Dashboard Aggregation ---');
    const dashboard = await rewardService.getRewardsDashboard(userA._id);
    assert(
      dashboard.points === 545 &&
        dashboard.currentBadge === 'bronze' &&
        dashboard.nextMilestone === 'silver' &&
        dashboard.nextMilestonePoints === 1500 &&
        dashboard.loginStreak === 3 &&
        dashboard.badges.length === 3 &&
        dashboard.badges[0].unlocked === true &&
        dashboard.badges[0].coupon === bronzeCoupon.code &&
        dashboard.badges[1].unlocked === false &&
        dashboard.journey.some((j) => j.step === 'Receive Coupon' && j.done === true),
      '9. Rewards dashboard returned accurate live points, streak, badges, coupons & journey'
    );

    // 5. Coupon Validation Security & Ownership
    console.log('\n--- TEST 5: Coupon Validation Security ---');
    let wrongOwnerErr = false;
    try {
      await rewardService.validateCouponForUser({
        userId: userB._id,
        code: bronzeCoupon.code,
        itemType: 'course',
        itemId: testCourse._id,
      });
    } catch {
      wrongOwnerErr = true;
    }
    assert(wrongOwnerErr, '10. Another user rejected from stealing/using coupon');

    const validPreview = await rewardService.validateCouponForUser({
      userId: userA._id,
      code: bronzeCoupon.code,
      itemType: 'course',
      itemId: testCourse._id,
    });
    assert(
      validPreview.discountPercent === 10 && validPreview.couponDiscount > 0,
      '11. Coupon owner validation returned exact backend 10% discount'
    );

    // 6. Checkout Order Discount & Fulfillment Coupon Redemption
    console.log('\n--- TEST 6: Razorpay Order Discount & Redemption ---');
    // Force mock mode for test verification if keys aren't mock, by creating a manual zero-coupon or testing createOrder discount calculation
    const orderPreview = await paymentService.createOrder({
      userId: userA._id,
      itemType: 'course',
      itemId: testCourse._id,
      couponCode: bronzeCoupon.code,
    });
    assert(
      orderPreview.item.pricingBreakdown.couponDiscount === validPreview.couponDiscount &&
        orderPreview.item.finalPayable === validPreview.finalPayable,
      '12. Backend createOrder applied trusted 10% coupon discount'
    );

    // Verify coupon stays active until payment is fulfilled
    const couponBeforeFulfill = await RewardCoupon.findById(bronzeCoupon._id);
    assert(couponBeforeFulfill.status === 'active', '13. Coupon remains active prior to payment capture');

    // Simulate verified fulfillment using internal PaymentOrder + webhook signature check or direct order check
    // Note: in test env with live test keys, we can test coupon marking via a simulated ₹0 order or check PaymentOrder couponId link
    const po = await PaymentOrder.findOne({ orderId: orderPreview.orderId });
    assert(
      Boolean(po) && po.couponCode === bronzeCoupon.code && String(po.couponId) === String(bronzeCoupon._id),
      '14. PaymentOrder stored couponId and couponCode accurately'
    );

    // Test ₹0 order instant fulfillment with a 100% test coupon
    const freeCoupon = await RewardCoupon.create({
      user: userA._id,
      code: `GOLD-TEST${ts.toString().slice(-4)}`,
      badgeId: 'gold',
      discountPercent: 100,
      status: 'active',
    });
    const freeOrderRes = await paymentService.createOrder({
      userId: userA._id,
      itemType: 'course',
      itemId: testCourse._id,
      couponCode: freeCoupon.code,
    });
    assert(freeOrderRes.isZeroAmount && freeOrderRes.purchase?.couponCode === freeCoupon.code, '15. ₹0 discounted order fulfilled purchase with coupon recorded');

    const usedCouponDoc = await RewardCoupon.findById(freeCoupon._id);
    assert(usedCouponDoc.status === 'used' && Boolean(usedCouponDoc.usedOnPurchase), '16. Coupon atomically marked used after fulfillment');

    let reuseBlocked = false;
    try {
      await rewardService.validateCouponForUser({
        userId: userA._id,
        code: freeCoupon.code,
        itemType: 'course',
        itemId: testCourse._id,
      });
    } catch {
      reuseBlocked = true;
    }
    assert(reuseBlocked, '17. Already-used coupon rejected on second use attempt');

    console.log(`\n================================================`);
    console.log(`🎯 REWARDS TEST SUMMARY: ${passed} Passed, ${failed} Failed`);
    console.log(`================================================\n`);
  } catch (err) {
    console.error('❌ Fatal test error:', err);
    failed++;
  } finally {
    // Cleanup test fixtures
    if (userA) {
      await Promise.all([
        RewardProfile.deleteMany({ user: userA._id }),
        PointLedger.deleteMany({ user: userA._id }),
        RewardCoupon.deleteMany({ user: userA._id }),
        PaymentOrder.deleteMany({ user: userA._id }),
        Purchase.deleteMany({ user: userA._id }),
        Invoice.deleteMany({ user: userA._id }),
        Transaction.deleteMany({ user: userA._id }),
        User.findByIdAndDelete(userA._id),
      ]);
    }
    if (userB) {
      await User.findByIdAndDelete(userB._id);
    }
    await mongoose.disconnect();
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests();
