/**
 * Utility to dynamically load Razorpay Checkout Script and trigger secure payment flow.
 */
let scriptPromise = null;

export const loadRazorpayScript = () => {
  if (window.Razorpay) {
    return Promise.resolve(true);
  }

  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      console.error('Failed to load Razorpay Checkout script.');
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return scriptPromise;
};

/**
 * Open the official Razorpay Checkout Modal
 *
 * @param {Object} options
 * @param {Object} options.orderData - returned from /api/payment/create-order
 * @param {Object} options.user - authenticated user object (name, email, phone)
 * @param {Function} options.onSuccess - called with { razorpay_payment_id, razorpay_order_id, razorpay_signature }
 * @param {Function} options.onFailure - called with error details on payment failure
 * @param {Function} options.onDismiss - called when modal is dismissed/closed by user
 */
export const openRazorpayCheckout = async ({
  orderData,
  user,
  onSuccess,
  onFailure,
  onDismiss,
}) => {
  const loaded = await loadRazorpayScript();
  if (!loaded || !window.Razorpay) {
    throw new Error('Razorpay payment SDK failed to load. Please check your internet connection.');
  }

  const options = {
    key: orderData.keyId,
    amount: orderData.amount, // in paise
    currency: orderData.currency || 'INR',
    name: 'CourseEarn LMS',
    description: orderData.item?.name || 'Curated Learning Path',
    image: '/Logo.png',
    order_id: orderData.orderId,
    prefill: {
      name: orderData.billingDetails?.name || user?.name || '',
      email: orderData.billingDetails?.email || user?.email || '',
      contact: orderData.billingDetails?.phone || user?.phone || '',
    },
    notes: {
      itemId: orderData.item?.id || '',
      itemType: orderData.item?.itemType || '',
    },
    theme: {
      color: '#06B6D4',
      backdrop_color: 'rgba(15, 23, 42, 0.8)',
    },
    modal: {
      confirm_close: true,
      ondismiss: () => {
        if (onDismiss) onDismiss();
      },
    },
    handler: function (response) {
      if (onSuccess) {
        onSuccess(response);
      }
    },
  };

  const razorpayInstance = new window.Razorpay(options);

  razorpayInstance.on('payment.failed', function (response) {
    if (onFailure) {
      onFailure(response.error);
    }
  });

  razorpayInstance.open();
};
