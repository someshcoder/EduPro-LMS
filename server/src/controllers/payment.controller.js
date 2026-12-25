const paymentService = require('../services/payment.service');
const { getKeyId, getMode } = require('../config/razorpay');

/**
 * @desc    Get public Razorpay configuration (Key ID & Mode only — never secret!)
 * @route   GET /api/payment/config
 */
exports.getPaymentConfig = async (req, res) => {
  try {
    const keyId = getKeyId();
    const mode = getMode();

    res.json({
      success: true,
      keyId,
      mode,
      currency: 'INR',
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Create Razorpay Order (Parent Packages, Courses, Upgrades)
 * @route   POST /api/payment/create-order
 */
exports.createOrder = async (req, res) => {
  try {
    const { itemType, itemId, billingDetails, couponCode } = req.body;
    const userId = req.user._id;

    if (!itemType || !itemId) {
      return res.status(400).json({
        success: false,
        message: 'Item type and item ID are required to initiate payment.',
      });
    }

    const orderData = await paymentService.createOrder({
      userId,
      itemType,
      itemId,
      billingDetails,
      couponCode,
    });

    res.status(200).json({
      success: true,
      ...orderData,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    res.status(status).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Verify Razorpay Payment Signature and Fulfill Order
 * @route   POST /api/payment/verify-payment
 */
exports.verifyPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const userId = req.user._id;

    const result = await paymentService.verifyAndFulfillPayment({
      userId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    });

    res.status(200).json(result);
  } catch (error) {
    const status = error.statusCode || 500;
    res.status(status).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Handle Razorpay Webhooks (payment.captured, failed, refund.processed)
 * @route   POST /api/payment/webhook
 */
exports.handleWebhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventHeaderId = req.headers['x-razorpay-event-id'];
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body));

    const result = await paymentService.processWebhook({
      rawBody,
      signature,
      eventHeaderId,
    });

    res.status(200).json({ status: 'ok', ...result });
  } catch (error) {
    console.error('❌ Webhook error:', error.message);
    const status = error.statusCode || 400;
    res.status(status).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin Refund a Purchase via Razorpay
 * @route   POST /api/payment/admin/refund/:purchaseId
 */
exports.adminRefundPurchase = async (req, res) => {
  try {
    const { purchaseId } = req.params;
    const { adminRemarks } = req.body;

    const result = await paymentService.processAdminRefund({
      purchaseId,
      adminRemarks,
    });

    res.status(200).json(result);
  } catch (error) {
    const status = error.statusCode || 500;
    res.status(status).json({ success: false, message: error.message });
  }
};
