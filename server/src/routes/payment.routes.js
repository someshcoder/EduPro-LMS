const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/payment.controller');
const { protect } = require('../middleware/auth.middleware');
const { adminOnly } = require('../middleware/admin.middleware');

// Public Razorpay Configuration (Key ID only)
router.get('/config', paymentController.getPaymentConfig);

// Create order (Authenticated User)
router.post('/create-order', protect, paymentController.createOrder);

// Verify payment signature & fulfill order (Authenticated User)
router.post('/verify-payment', protect, paymentController.verifyPayment);

// Webhook endpoint (Public, verified via x-razorpay-signature)
router.post('/webhook', paymentController.handleWebhook);

// Admin Refund endpoint (Admin Only)
router.post('/admin/refund/:purchaseId', protect, adminOnly, paymentController.adminRefundPurchase);

module.exports = router;
