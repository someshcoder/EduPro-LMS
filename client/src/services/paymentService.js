import api from './api';

export const paymentService = {
  // Get public Razorpay config (keyId & mode)
  getPaymentConfig: () => api.get('/payment/config'),

  // Create Razorpay Order on trusted backend
  createPaymentOrder: (data) => api.post('/payment/create-order', data),

  // Verify HMAC signature and complete purchase fulfillment
  verifyPayment: (data) => api.post('/payment/verify-payment', data),

  // Admin initiates official Razorpay refund
  adminRefundPurchase: (purchaseId, data) => api.post(`/payment/admin/refund/${purchaseId}`, data),
};
