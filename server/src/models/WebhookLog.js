const mongoose = require('mongoose');

const webhookLogSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    event: { type: String, required: true, index: true },
    orderId: { type: String, index: true },
    paymentId: { type: String, index: true },
    refundId: { type: String, index: true },
    payload: { type: mongoose.Schema.Types.Mixed },
    processed: { type: Boolean, default: true },
    error: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('WebhookLog', webhookLogSchema);
