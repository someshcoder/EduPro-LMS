const mongoose = require('mongoose');

const paymentOrderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    itemType: {
      type: String,
      enum: ['parent_package', 'course', 'package_upgrade'],
      required: true,
    },
    itemModel: {
      type: String,
      enum: ['ParentPackage', 'Package'],
      required: true,
    },
    itemId: { type: mongoose.Schema.Types.ObjectId, required: true },
    itemName: { type: String, required: true },
    amount: { type: Number, required: true }, // amount in paise
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['created', 'attempted', 'paid', 'failed'],
      default: 'created',
      index: true,
    },
    razorpayPaymentId: { type: String, index: true },
    razorpaySignature: { type: String },
    billingDetails: {
      name: { type: String },
      email: { type: String },
      phone: { type: String },
      address: { type: String },
      state: { type: String },
    },
    pricingBreakdown: {
      basePrice: { type: Number, required: true },
      discountAmount: { type: Number, default: 0 },
      couponDiscount: { type: Number, default: 0 },
      previousPaidAdjusted: { type: Number, default: 0 },
      taxableAmount: { type: Number, required: true },
      taxRate: { type: Number, default: 18 },
      taxAmount: { type: Number, required: true },
      totalAmount: { type: Number, required: true }, // amount in rupees
    },
    couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'RewardCoupon' },
    couponCode: { type: String },
    upgradedFromPurchase: { type: mongoose.Schema.Types.ObjectId, ref: 'Purchase' },
    fulfilled: { type: Boolean, default: false, index: true },
    fulfilledPurchase: { type: mongoose.Schema.Types.ObjectId, ref: 'Purchase' },
    fulfilledInvoice: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    receipt: { type: String },
    notes: { type: Map, of: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PaymentOrder', paymentOrderSchema);
