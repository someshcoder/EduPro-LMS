import api from './api';

export const rewardService = {
  getDashboard: () => api.get('/rewards/dashboard'),
  getHistory: (params) => api.get('/rewards/history', { params }),
  validateCoupon: (data) => api.post('/rewards/validate-coupon', data),
  getAdminOverview: () => api.get('/rewards/admin/overview'),
};
