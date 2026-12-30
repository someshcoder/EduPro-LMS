const Razorpay = require('razorpay');
const crypto = require('crypto');

const getKeyId = () => process.env.RAZORPAY_KEY_ID || '';
const getKeySecret = () => process.env.RAZORPAY_KEY_SECRET || '';
const getWebhookSecret = () => process.env.RAZORPAY_WEBHOOK_SECRET || '';
const getMode = () => (process.env.RAZORPAY_MODE || 'test').toLowerCase();

/**
 * Determine if current keys are placeholder/mock keys.
 * If true, sandbox emulation allows local verification before live Razorpay keys are configured.
 */
const isMockMode = () => {
  const keyId = getKeyId();
  const secret = getKeySecret();
  return !keyId || !secret || keyId.includes('MockTest') || secret.includes('MockTest');
};

let razorpayClient = null;

const getRazorpayInstance = () => {
  if (isMockMode()) {
    // Return sandbox mock interface matching official Razorpay SDK structure
    return {
      orders: {
        create: async (options) => {
          const orderId = `order_test_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
          return {
            id: orderId,
            entity: 'order',
            amount: options.amount,
            amount_paid: 0,
            amount_due: options.amount,
            currency: options.currency || 'INR',
            receipt: options.receipt,
            status: 'created',
            attempts: 0,
            notes: options.notes || {},
            created_at: Math.floor(Date.now() / 1000),
          };
        },
        fetch: async (orderId) => {
          return {
            id: orderId,
            entity: 'order',
            amount: 100000,
            currency: 'INR',
            status: 'paid',
          };
        },
      },
      payments: {
        fetch: async (paymentId) => {
          let matchedAmount = 100000;
          try {
            const PaymentOrder = require('../models/PaymentOrder');
            const po = await PaymentOrder.findOne({
              $or: [{ razorpayPaymentId: paymentId }, { status: 'created' }, { status: 'attempted' }],
            }).sort({ updatedAt: -1 });
            if (po) {
              matchedAmount = po.amount;
            }
          } catch {}

          return {
            id: paymentId,
            entity: 'payment',
            amount: matchedAmount,
            currency: 'INR',
            status: 'captured',
            method: 'card',
            captured: true,
          };
        },
        refund: async (paymentId, options = {}) => {
          const refundId = `rfnd_test_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
          return {
            id: refundId,
            entity: 'refund',
            amount: options.amount,
            currency: 'INR',
            payment_id: paymentId,
            notes: options.notes || {},
            receipt: options.receipt || null,
            acquirer_data: { arn: 'MOCK_ARN_123456' },
            created_at: Math.floor(Date.now() / 1000),
            batch_id: null,
            status: 'processed',
            speed_processed: 'normal',
            speed_requested: 'normal',
          };
        },
      },
    };
  }

  if (!razorpayClient) {
    razorpayClient = new Razorpay({
      key_id: getKeyId(),
      key_secret: getKeySecret(),
    });
  }
  return razorpayClient;
};

/**
 * Verifies Razorpay payment signature using HMAC SHA256 with timing-safe comparison.
 * Signature formula: HMAC_SHA256(order_id + "|" + payment_id, secret)
 */
const verifyPaymentSignature = ({ order_id, payment_id, signature }) => {
  if (!order_id || !payment_id || !signature) return false;

  const secret = getKeySecret();
  if (!secret) return false;

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(`${order_id}|${payment_id}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const actualBuffer = Buffer.from(signature, 'utf8');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
};

/**
 * Verifies Razorpay webhook signature using HMAC SHA256 of raw request body.
 */
const verifyWebhookSignature = (rawBody, signature) => {
  if (!rawBody || !signature) return false;

  const webhookSecret = getWebhookSecret();
  if (!webhookSecret) return false;

  const expectedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
  const actualBuffer = Buffer.from(signature, 'utf8');

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
};

/**
 * Generate a valid signature for testing / webhook simulation.
 */
const generateTestSignature = (order_id, payment_id) => {
  const secret = getKeySecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${order_id}|${payment_id}`)
    .digest('hex');
};

const generateTestWebhookSignature = (rawBody) => {
  const webhookSecret = getWebhookSecret();
  return crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
};

module.exports = {
  getKeyId,
  getKeySecret,
  getWebhookSecret,
  getMode,
  isMockMode,
  getRazorpayInstance,
  verifyPaymentSignature,
  verifyWebhookSignature,
  generateTestSignature,
  generateTestWebhookSignature,
};
