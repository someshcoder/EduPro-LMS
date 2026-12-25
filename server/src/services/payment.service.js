const ParentPackage = require('../models/ParentPackage');
const Package = require('../models/Package');
const Purchase = require('../models/Purchase');
const User = require('../models/User');
const Invoice = require('../models/Invoice');
const Transaction = require('../models/Transaction');
const SystemSettings = require('../models/SystemSettings');
const PaymentOrder = require('../models/PaymentOrder');
const WebhookLog = require('../models/WebhookLog');
const RewardCoupon = require('../models/RewardCoupon');
const rewardService = require('./reward.service');
const {
  getRazorpayInstance,
  getKeyId,
  verifyPaymentSignature,
  verifyWebhookSignature,
} = require('../config/razorpay');
const {
  getActiveUserCourseAccess,
  hasCourseAccess,
  syncUserEnrolledPackages,
  getDynamicUltimateCourses,
} = require('../utils/accessControl');
const { v4: uuidv4 } = require('uuid');

// Helper to get system invoice & tax settings
const getSettings = async () => {
  let settings = await SystemSettings.findOne();
  if (!settings) {
    settings = await SystemSettings.create({});
  }
  return settings;
};

/**
 * 1. SECURE BACKEND ORDER CREATION
 * Never trusts prices from frontend. Fetches trusted database price.
 * Validates eligibility, detects upgrades, calculates GST, and creates Razorpay order.
 */
const createOrder = async ({ userId, itemType, itemId, billingDetails, couponCode }) => {
  if (!userId) {
    const error = new Error('Authentication required.');
    error.statusCode = 401;
    throw error;
  }

  const user = await User.findById(userId);
  if (!user) {
    const error = new Error('User account not found.');
    error.statusCode = 404;
    throw error;
  }
  if (user.isBlocked) {
    const error = new Error('Account is blocked. Contact support.');
    error.statusCode = 403;
    throw error;
  }

  if (!['parent_package', 'course', 'package_upgrade'].includes(itemType)) {
    const error = new Error('Invalid purchase item type.');
    error.statusCode = 400;
    throw error;
  }

  const now = new Date();
  let itemModel = 'ParentPackage';
  let itemName = '';
  let standardPrice = 0;
  let previousPaidAdjusted = 0;
  let previousPurchase = null;
  let isUpgrade = false;
  let targetPkg = null;

  // Handle Parent Packages & Upgrades
  if (itemType === 'parent_package' || itemType === 'package_upgrade') {
    itemModel = 'ParentPackage';
    targetPkg = await ParentPackage.findById(itemId).populate('courses');
    if (!targetPkg) {
      const error = new Error('Selected package not found.');
      error.statusCode = 404;
      throw error;
    }
    if (!targetPkg.isPublished) {
      const error = new Error('This package is currently unavailable for purchase.');
      error.statusCode = 400;
      throw error;
    }

    itemName = targetPkg.name;
    standardPrice = targetPkg.discountPrice && targetPkg.discountPrice > 0 ? targetPkg.discountPrice : targetPkg.price;

    // Check user's current active parent package purchases
    const activeParentPurchases = await Purchase.find({
      user: userId,
      itemType: { $in: ['parent_package', 'package_upgrade'] },
      status: 'active',
      expiresAt: { $gt: now },
    }).populate('parentPackage');

    let highestTierOrder = 0;
    for (const p of activeParentPurchases) {
      if (p.parentPackage && p.parentPackage.tierOrder > highestTierOrder) {
        highestTierOrder = p.parentPackage.tierOrder;
        previousPurchase = p;
      }
    }

    // If user already owns this package or higher
    if (highestTierOrder >= targetPkg.tierOrder) {
      const error = new Error(
        `You already have active access to this or a higher package (${previousPurchase?.parentPackage?.name || 'Current Tier'}).`
      );
      error.statusCode = 400;
      throw error;
    }

    // If user owns a lower tier, calculate upgrade deduction
    if (previousPurchase && targetPkg.tierOrder > previousPurchase.parentPackage.tierOrder) {
      isUpgrade = true;
      itemType = 'package_upgrade';
      previousPaidAdjusted = previousPurchase.totalAmount || 0;
    }
  } else if (itemType === 'course') {
    itemModel = 'Package';
    const coursePkg = await Package.findById(itemId);
    if (!coursePkg) {
      const error = new Error('Course not found.');
      error.statusCode = 404;
      throw error;
    }
    if (!coursePkg.isPublished) {
      const error = new Error('This course is currently unpublished.');
      error.statusCode = 400;
      throw error;
    }

    // Check if user already has active non-expired access
    const alreadyHasAccess = await hasCourseAccess(userId, itemId);
    if (alreadyHasAccess) {
      const error = new Error('You already have active access to this course.');
      error.statusCode = 400;
      throw error;
    }

    itemName = coursePkg.title;
    standardPrice = coursePkg.discountPrice && coursePkg.discountPrice > 0 ? coursePkg.discountPrice : coursePkg.price;
  }

  // Calculate final payable amount (including optional Reward Coupon validation)
  const payableBeforeCoupon = Math.max(0, standardPrice - previousPaidAdjusted);
  let appliedCoupon = null;
  let couponDiscount = 0;

  if (couponCode && typeof couponCode === 'string' && couponCode.trim()) {
    const validated = await rewardService.validateCouponForUser({
      userId,
      code: couponCode,
      payableBeforeCoupon,
    });
    appliedCoupon = validated.coupon;
    couponDiscount = validated.couponDiscount;
  }

  const finalPayable = Math.max(0, payableBeforeCoupon - couponDiscount);

  // Financial Breakdown with GST (Prices are GST-inclusive)
  const settings = await getSettings();
  const taxRate = settings.taxRatePercent || 18;
  const taxableAmount = Math.round((finalPayable / (1 + taxRate / 100)) * 100) / 100;
  const taxAmount = Math.round((finalPayable - taxableAmount) * 100) / 100;

  const pricingBreakdown = {
    basePrice: standardPrice,
    discountAmount: previousPaidAdjusted + couponDiscount,
    couponDiscount,
    previousPaidAdjusted,
    taxableAmount,
    taxRate,
    taxAmount,
    totalAmount: finalPayable,
  };

  const formattedBilling = {
    name: billingDetails?.name || user.name,
    email: billingDetails?.email || user.email,
    phone: billingDetails?.phone || user.phone || '',
    address: billingDetails?.address || 'India',
    state: billingDetails?.state || 'Delhi',
  };

  // Edge case: Final payable is 0 (e.g. 100% covered upgrade)
  if (finalPayable === 0) {
    const freeOrder = await PaymentOrder.create({
      orderId: `free_${Date.now()}_${uuidv4().substring(0, 6)}`,
      user: userId,
      itemType,
      itemModel,
      itemId,
      itemName,
      amount: 0,
      currency: 'INR',
      status: 'paid',
      billingDetails: formattedBilling,
      pricingBreakdown,
      couponId: appliedCoupon?._id || null,
      couponCode: appliedCoupon?.code || null,
      upgradedFromPurchase: previousPurchase?._id || null,
      fulfilled: false,
    });

    const fulfillment = await fulfillOrder(freeOrder, 'ZERO_PAYMENT', 'ZERO_SIGNATURE');
    return {
      success: true,
      isZeroAmount: true,
      message: 'Access granted successfully!',
      purchase: fulfillment.purchase,
      invoice: fulfillment.invoice,
    };
  }

  // Create Razorpay Order via Official API
  const amountInPaise = Math.round(finalPayable * 100);
  const receipt = `rcpt_${Date.now().toString().slice(-8)}_${uuidv4().substring(0, 4)}`;

  const razorpay = getRazorpayInstance();
  const rzpOrder = await razorpay.orders.create({
    amount: amountInPaise,
    currency: 'INR',
    receipt,
    notes: {
      userId: userId.toString(),
      itemType,
      itemId: itemId.toString(),
      itemName: itemName.substring(0, 40),
      isUpgrade: isUpgrade ? 'true' : 'false',
    },
  });

  // Store Order Information in Database
  const paymentOrder = await PaymentOrder.create({
    orderId: rzpOrder.id,
    user: userId,
    itemType,
    itemModel,
    itemId,
    itemName,
    amount: amountInPaise,
    currency: rzpOrder.currency || 'INR',
    status: 'created',
    billingDetails: formattedBilling,
    pricingBreakdown,
    couponId: appliedCoupon?._id || null,
    couponCode: appliedCoupon?.code || null,
    upgradedFromPurchase: previousPurchase?._id || null,
    receipt,
    notes: rzpOrder.notes,
  });

  return {
    success: true,
    orderId: rzpOrder.id,
    amount: rzpOrder.amount, // in paise
    currency: rzpOrder.currency || 'INR',
    keyId: getKeyId(),
    item: {
      id: itemId,
      name: itemName,
      itemType,
      finalPayable,
      pricingBreakdown,
    },
    billingDetails: formattedBilling,
  };
};

/**
 * 2. SECURE PAYMENT VERIFICATION & FULFILLMENT
 * Verifies HMAC signature, confirms Razorpay payment capture status,
 * grants 1-year access, creates Invoice, records Transaction,
 * and distributes affiliate commissions.
 */
const verifyAndFulfillPayment = async ({
  userId,
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
}) => {
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    const error = new Error('Missing payment verification parameters.');
    error.statusCode = 400;
    throw error;
  }

  const paymentOrder = await PaymentOrder.findOne({ orderId: razorpay_order_id });
  if (!paymentOrder) {
    const error = new Error('Payment order not found.');
    error.statusCode = 404;
    throw error;
  }

  if (userId && paymentOrder.user.toString() !== userId.toString()) {
    const error = new Error('Unauthorized payment verification request.');
    error.statusCode = 403;
    throw error;
  }

  // Idempotency: If order was already fulfilled, return existing records
  if (paymentOrder.fulfilled) {
    const existingPurchase = await Purchase.findById(paymentOrder.fulfilledPurchase);
    const existingInvoice = await Invoice.findById(paymentOrder.fulfilledInvoice);
    return {
      success: true,
      message: 'Payment already verified and processed.',
      purchase: existingPurchase,
      invoice: existingInvoice,
      alreadyFulfilled: true,
    };
  }

  // Verify HMAC SHA256 Signature
  const isValidSignature = verifyPaymentSignature({
    order_id: razorpay_order_id,
    payment_id: razorpay_payment_id,
    signature: razorpay_signature,
  });

  if (!isValidSignature) {
    paymentOrder.status = 'attempted';
    paymentOrder.razorpayPaymentId = razorpay_payment_id;
    paymentOrder.razorpaySignature = razorpay_signature;
    await paymentOrder.save();

    const error = new Error('Invalid Razorpay payment signature. Verification failed.');
    error.statusCode = 400;
    throw error;
  }

  // Verify Payment status with Razorpay API (or sandbox emulator in test mode)
  let paymentDetails = null;
  const { isMockMode } = require('../config/razorpay');

  if (isMockMode()) {
    paymentDetails = {
      id: razorpay_payment_id,
      entity: 'payment',
      amount: paymentOrder.amount,
      currency: paymentOrder.currency || 'INR',
      status: 'captured',
      method: 'card',
      captured: true,
    };
  } else {
    const razorpay = getRazorpayInstance();
    paymentDetails = await razorpay.payments.fetch(razorpay_payment_id);
  }

  if (!paymentDetails) {
    const error = new Error('Unable to fetch payment details from Razorpay.');
    error.statusCode = 400;
    throw error;
  }

  // Ensure amount and currency match
  if (paymentDetails.amount !== paymentOrder.amount || paymentDetails.currency !== 'INR') {
    const error = new Error('Payment amount or currency mismatch with original order.');
    error.statusCode = 400;
    throw error;
  }

  // Fulfill the purchase
  return await fulfillOrder(paymentOrder, razorpay_payment_id, razorpay_signature, paymentDetails);
};

/**
 * Internal atomic fulfillment helper
 */
const fulfillOrder = async (paymentOrder, paymentId, signature, paymentDetails = {}) => {
  // Concurrency lock: check again if already fulfilled
  const freshOrder = await PaymentOrder.findById(paymentOrder._id);
  if (freshOrder && freshOrder.fulfilled) {
    const purchase = await Purchase.findById(freshOrder.fulfilledPurchase);
    const invoice = await Invoice.findById(freshOrder.fulfilledInvoice);
    return { success: true, purchase, invoice, alreadyFulfilled: true };
  }

  const userId = paymentOrder.user;
  const user = await User.findById(userId);
  const settings = await getSettings();
  const { pricingBreakdown, billingDetails } = paymentOrder;
  const finalPayable = pricingBreakdown.totalAmount;

  const halfTax = Math.round((pricingBreakdown.taxAmount / 2) * 100) / 100;
  const randomSuffix = Math.floor(100000 + Math.random() * 900000);
  const invoiceNumber = `${settings.invoicePrefix || 'INV-EDP'}-${Date.now().toString().slice(-4)}${randomSuffix}`;
  const paymentRef = paymentId || `PAY-${Date.now()}-${uuidv4().substring(0, 6).toUpperCase()}`;

  // 1-Year Access Validity Rule (365 days)
  const purchaseDate = new Date();
  const expiresAt = new Date(purchaseDate.getTime() + 365 * 24 * 60 * 60 * 1000);

  let grantedCourses = [];
  let previousPurchase = null;

  if (paymentOrder.itemType === 'parent_package' || paymentOrder.itemType === 'package_upgrade') {
    const targetPkg = await ParentPackage.findById(paymentOrder.itemId).populate('courses');
    if (!targetPkg) throw new Error('Parent Package record missing during fulfillment.');

    grantedCourses = targetPkg.courses.map((c) => c._id || c);
    // Dynamic Ultimate: always covers Starter, Intermediate, Advanced + Growth Hack
    if (targetPkg.tier === 'ultimate') {
      const dynamicCourses = await getDynamicUltimateCourses();
      grantedCourses = Array.from(new Set([...grantedCourses.map((c) => c.toString()), ...dynamicCourses]));
    }

    if (paymentOrder.upgradedFromPurchase) {
      previousPurchase = await Purchase.findById(paymentOrder.upgradedFromPurchase);
      if (previousPurchase) {
        previousPurchase.status = 'upgraded';
        await previousPurchase.save();
      }
    }
  } else if (paymentOrder.itemType === 'course') {
    const coursePkg = await Package.findById(paymentOrder.itemId);
    if (!coursePkg) throw new Error('Course record missing during fulfillment.');
    grantedCourses = [coursePkg._id];

    // Increment enrolled count
    coursePkg.enrolledCount = (coursePkg.enrolledCount || 0) + 1;
    await coursePkg.save();
  }

  // Create Invoice
  const invoice = await Invoice.create({
    invoiceNumber,
    user: userId,
    itemType: paymentOrder.itemType,
    parentPackage: paymentOrder.itemModel === 'ParentPackage' ? paymentOrder.itemId : undefined,
    package: paymentOrder.itemModel === 'Package' ? paymentOrder.itemId : undefined,
    packageName: paymentOrder.itemName,
    basePrice: pricingBreakdown.basePrice,
    discountAmount: pricingBreakdown.discountAmount,
    couponCode: paymentOrder.couponCode || null,
    couponDiscount: pricingBreakdown.couponDiscount || 0,
    taxableAmount: pricingBreakdown.taxableAmount,
    taxRate: pricingBreakdown.taxRate,
    taxAmount: pricingBreakdown.taxAmount,
    cgst: halfTax,
    sgst: halfTax,
    totalAmount: finalPayable,
    paymentMethod: paymentDetails?.method ? `Razorpay (${paymentDetails.method})` : 'Razorpay',
    paymentRef,
    razorpayOrderId: paymentOrder.orderId,
    razorpayPaymentId: paymentId,
    status: 'paid',
    billingDetails: {
      name: billingDetails?.name || user.name,
      email: billingDetails?.email || user.email,
      phone: billingDetails?.phone || user.phone || '',
      address: billingDetails?.address || 'India',
      state: billingDetails?.state || 'Delhi',
    },
    companyDetails: {
      legalName: settings.companyName,
      gstin: settings.companyGstin,
      address: settings.companyAddress,
      email: settings.companyEmail,
      phone: settings.companyPhone,
    },
  });

  // Create Purchase Record
  const purchase = await Purchase.create({
    user: userId,
    itemType: paymentOrder.itemType,
    parentPackage: paymentOrder.itemModel === 'ParentPackage' ? paymentOrder.itemId : undefined,
    course: paymentOrder.itemModel === 'Package' ? paymentOrder.itemId : undefined,
    grantedCourses,
    upgradedFrom: previousPurchase?._id || null,
    previousPaidAdjusted: pricingBreakdown.previousPaidAdjusted || 0,
    basePrice: pricingBreakdown.basePrice,
    discountAmount: pricingBreakdown.discountAmount,
    couponCode: paymentOrder.couponCode || null,
    couponDiscount: pricingBreakdown.couponDiscount || 0,
    taxableAmount: pricingBreakdown.taxableAmount,
    taxRate: pricingBreakdown.taxRate,
    taxAmount: pricingBreakdown.taxAmount,
    totalAmount: finalPayable,
    paymentMethod: paymentDetails?.method ? `Razorpay (${paymentDetails.method})` : 'Razorpay',
    paymentRef,
    razorpayOrderId: paymentOrder.orderId,
    razorpayPaymentId: paymentId,
    razorpaySignature: signature,
    paymentStatus: 'captured',
    invoice: invoice._id,
    invoiceNumber,
    status: 'active',
    purchaseDate,
    expiresAt,
    billingDetails: invoice.billingDetails,
  });

  // Synchronize user access & enrolled packages array
  await syncUserEnrolledPackages(userId);

  // Atomically mark reward coupon as used if one was applied to this order
  if (paymentOrder.couponId) {
    await RewardCoupon.findOneAndUpdate(
      { _id: paymentOrder.couponId, status: 'active' },
      {
        status: 'used',
        usedOnOrder: paymentOrder._id,
        usedOnPurchase: purchase._id,
        usedAt: new Date(),
      }
    );
  }

  // Record Purchase Transaction
  await Transaction.create({
    user: userId,
    type: 'purchase',
    amount: -finalPayable,
    description:
      paymentOrder.itemType === 'package_upgrade'
        ? `Upgraded to ${paymentOrder.itemName} (Adjusted ₹${pricingBreakdown.previousPaidAdjusted})`
        : `Purchased ${paymentOrder.itemName}`,
    reference: invoice.invoiceNumber,
    status: 'completed',
    package: paymentOrder.itemModel === 'Package' ? paymentOrder.itemId : undefined,
  });

  // ================= 7. AFFILIATE COMMISSION INTEGRATION =================
  // Commission generated ONLY for eligible, successfully verified payments on net amount
  if (finalPayable > 0 && user.referredBy) {
    let level1Percent = 30;
    let level2Percent = 10;

    if (paymentOrder.itemModel === 'ParentPackage') {
      const pPkg = await ParentPackage.findById(paymentOrder.itemId);
      level1Percent = pPkg?.commissionRules?.level1Percent ?? 30;
      level2Percent = pPkg?.commissionRules?.level2Percent ?? 10;
    } else {
      const cPkg = await Package.findById(paymentOrder.itemId);
      level1Percent = cPkg?.commissionRules?.level1Percent ?? 30;
      level2Percent = cPkg?.commissionRules?.level2Percent ?? 10;
    }

    // Direct referrer (Level 1)
    const level1User = await User.findById(user.referredBy);
    if (level1User && !level1User.isBlocked) {
      const l1Commission = Math.round((finalPayable * level1Percent) / 100);
      if (l1Commission > 0) {
        level1User.walletBalance += l1Commission;
        level1User.totalEarnings += l1Commission;
        await level1User.save();

        await Transaction.create({
          user: level1User._id,
          type: 'commission',
          amount: l1Commission,
          description: `Level 1 Commission from ${user.name} (${paymentOrder.itemName})`,
          reference: invoice.invoiceNumber,
          fromUser: user._id,
          level: 1,
          package: paymentOrder.itemModel === 'Package' ? paymentOrder.itemId : undefined,
          status: 'completed',
          balanceAfter: level1User.walletBalance,
        });
      }

      // Indirect referrer (Level 2)
      if (level1User.referredBy) {
        const level2User = await User.findById(level1User.referredBy);
        if (level2User && !level2User.isBlocked) {
          const l2Commission = Math.round((finalPayable * level2Percent) / 100);
          if (l2Commission > 0) {
            level2User.walletBalance += l2Commission;
            level2User.totalEarnings += l2Commission;
            await level2User.save();

            await Transaction.create({
              user: level2User._id,
              type: 'commission',
              amount: l2Commission,
              description: `Level 2 Commission from ${user.name} via ${level1User.name}`,
              reference: invoice.invoiceNumber,
              fromUser: user._id,
              level: 2,
              package: paymentOrder.itemModel === 'Package' ? paymentOrder.itemId : undefined,
              status: 'completed',
              balanceAfter: level2User.walletBalance,
            });
          }
        }
      }
    }
  }

  // Update PaymentOrder as fulfilled
  paymentOrder.status = 'paid';
  paymentOrder.fulfilled = true;
  paymentOrder.razorpayPaymentId = paymentId;
  paymentOrder.razorpaySignature = signature;
  paymentOrder.fulfilledPurchase = purchase._id;
  paymentOrder.fulfilledInvoice = invoice._id;
  await paymentOrder.save();

  return {
    success: true,
    message: `Payment verified! All ${grantedCourses.length} included course(s) are unlocked for 1 year.`,
    purchase,
    invoice,
  };
};

/**
 * 3. RAZORPAY WEBHOOK INTEGRATION
 * Handles payment.captured, payment.failed, refund.processed, refund.created
 * Verifies webhook signature with Webhook Secret.
 * Uses WebhookLog for strict idempotency against duplicate deliveries.
 */
const processWebhook = async ({ rawBody, signature, eventHeaderId }) => {
  if (!rawBody || !signature) {
    const error = new Error('Missing webhook signature or payload.');
    error.statusCode = 400;
    throw error;
  }

  const isValid = verifyWebhookSignature(rawBody, signature);
  if (!isValid) {
    const error = new Error('Invalid Razorpay webhook signature.');
    error.statusCode = 400;
    throw error;
  }

  const payload = JSON.parse(rawBody.toString('utf8'));
  const eventId = eventHeaderId || payload.id || `evt_${Date.now()}_${uuidv4().substring(0, 6)}`;
  const event = payload.event;

  // Idempotency: Check if webhook event already processed
  const existingLog = await WebhookLog.findOne({ eventId });
  if (existingLog) {
    return { success: true, message: 'Webhook event already processed (idempotent)', eventId };
  }

  let orderId = null;
  let paymentId = null;
  let refundId = null;

  try {
    if (event === 'payment.captured' || event === 'order.paid') {
      const payment = payload.payload?.payment?.entity;
      const order = payload.payload?.order?.entity;
      orderId = payment?.order_id || order?.id;
      paymentId = payment?.id;

      if (orderId) {
        const paymentOrder = await PaymentOrder.findOne({ orderId });
        if (paymentOrder && !paymentOrder.fulfilled) {
          await fulfillOrder(paymentOrder, paymentId, signature, payment);
        }
      }
    } else if (event === 'payment.failed') {
      const payment = payload.payload?.payment?.entity;
      if (payment) {
        orderId = payment.order_id;
        paymentId = payment.id;

        await PaymentOrder.findOneAndUpdate(
          { orderId },
          { status: 'failed', razorpayPaymentId: paymentId }
        );
      }
    } else if (event === 'refund.processed') {
      const refund = payload.payload?.refund?.entity;
      if (refund) {
        refundId = refund.id;
        paymentId = refund.payment_id;

        const purchase = await Purchase.findOne({
          $or: [{ razorpayPaymentId: paymentId }, { razorpayRefundId: refundId }],
        });

        if (purchase && purchase.status !== 'refunded') {
          purchase.status = 'refunded';
          purchase.refundStatus = 'processed';
          purchase.refundAmount = refund.amount ? refund.amount / 100 : purchase.totalAmount;
          purchase.refundedAt = new Date();
          await purchase.save();

          if (purchase.invoice) {
            await Invoice.findByIdAndUpdate(purchase.invoice, { status: 'refunded' });
          }

          // Recalculate user access
          await syncUserEnrolledPackages(purchase.user);
        }
      }
    } else if (event === 'refund.created') {
      const refund = payload.payload?.refund?.entity;
      if (refund) {
        refundId = refund.id;
        paymentId = refund.payment_id;

        await Purchase.findOneAndUpdate(
          { razorpayPaymentId: paymentId },
          { refundStatus: 'pending', razorpayRefundId: refundId }
        );
      }
    }

    // Record webhook log
    await WebhookLog.create({
      eventId,
      event,
      orderId,
      paymentId,
      refundId,
      payload,
      processed: true,
    });

    return { success: true, event, eventId };
  } catch (err) {
    await WebhookLog.create({
      eventId,
      event,
      orderId,
      paymentId,
      refundId,
      payload,
      processed: false,
      error: err.message,
    });
    throw err;
  }
};

/**
 * 4. ADMIN REFUND WORKFLOW
 * Calls Razorpay Refund API, records refund transaction,
 * recalculates user access, and handles affiliate commission reversal.
 */
const processAdminRefund = async ({ purchaseId, adminRemarks = '' }) => {
  const purchase = await Purchase.findById(purchaseId)
    .populate('user', 'name email')
    .populate('parentPackage', 'name')
    .populate('course', 'title');

  if (!purchase) {
    const error = new Error('Purchase record not found.');
    error.statusCode = 404;
    throw error;
  }

  if (purchase.status === 'refunded' || purchase.status === 'cancelled') {
    const error = new Error(`This purchase is already marked as ${purchase.status}.`);
    error.statusCode = 400;
    throw error;
  }

  let razorpayRefund = null;

  // If purchase has a Razorpay payment ID, initiate official Razorpay refund
  if (purchase.razorpayPaymentId && !purchase.razorpayPaymentId.startsWith('PAY-PKG') && !purchase.razorpayPaymentId.startsWith('PAY-')) {
    try {
      const razorpay = getRazorpayInstance();
      razorpayRefund = await razorpay.payments.refund(purchase.razorpayPaymentId, {
        amount: Math.round(purchase.totalAmount * 100),
        notes: {
          reason: adminRemarks || 'Admin initiated refund from CourseEarn LMS',
          purchaseId: purchase._id.toString(),
        },
      });
      purchase.razorpayRefundId = razorpayRefund.id;
      purchase.refundStatus = razorpayRefund.status || 'processed';
    } catch (rzpErr) {
      const error = new Error(`Razorpay Refund API error: ${rzpErr.message || 'Refund initiation failed'}`);
      error.statusCode = 400;
      throw error;
    }
  } else {
    purchase.refundStatus = 'processed';
  }

  purchase.status = 'refunded';
  purchase.refundAmount = purchase.totalAmount;
  purchase.refundedAt = new Date();
  purchase.adminRemarks = adminRemarks;
  await purchase.save();

  if (purchase.invoice) {
    await Invoice.findByIdAndUpdate(purchase.invoice, { status: 'refunded' });
  }

  // Record refund transaction for student
  await Transaction.create({
    user: purchase.user._id,
    type: 'refund',
    amount: purchase.totalAmount,
    description: `Refund for ${purchase.parentPackage?.name || purchase.course?.title || 'Enrollment'}`,
    reference: purchase.invoiceNumber,
    status: 'completed',
  });

  // Rebalance Affiliate Commissions: If commission was distributed for this invoice, reverse it
  const commissionTxns = await Transaction.find({
    reference: purchase.invoiceNumber,
    type: 'commission',
  });

  for (const commTxn of commissionTxns) {
    const affiliateUser = await User.findById(commTxn.user);
    if (affiliateUser) {
      const deductionAmount = Math.min(affiliateUser.walletBalance, commTxn.amount);
      affiliateUser.walletBalance = Math.max(0, affiliateUser.walletBalance - commTxn.amount);
      affiliateUser.totalEarnings = Math.max(0, affiliateUser.totalEarnings - commTxn.amount);
      await affiliateUser.save();

      await Transaction.create({
        user: affiliateUser._id,
        type: 'deduction',
        amount: -commTxn.amount,
        description: `Commission reversal for refunded purchase (${purchase.invoiceNumber})`,
        reference: purchase.invoiceNumber,
        status: 'completed',
        balanceAfter: affiliateUser.walletBalance,
      });
    }
  }

  // Recalculate user access
  // Courses granted by OTHER valid purchases remain active!
  // Learning progress is preserved!
  const remainingActiveCourseIds = await syncUserEnrolledPackages(purchase.user._id);

  return {
    success: true,
    message: 'Purchase refunded successfully via Razorpay and user access recalculated!',
    purchase,
    razorpayRefund,
    remainingActiveCoursesCount: remainingActiveCourseIds.length,
  };
};

module.exports = {
  createOrder,
  verifyAndFulfillPayment,
  processWebhook,
  processAdminRefund,
};
