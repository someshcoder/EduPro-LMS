const express = require('express');
const router = express.Router();
const rewardController = require('../controllers/reward.controller');
const { protect } = require('../middleware/auth.middleware');
const { adminOnly } = require('../middleware/admin.middleware');

router.use(protect);

// User reward endpoints
router.get('/dashboard', rewardController.getDashboard);
router.get('/history', rewardController.getHistory);
router.post('/validate-coupon', rewardController.validateCoupon);

// Admin overview endpoint
router.get('/admin/overview', adminOnly, rewardController.getAdminOverview);

module.exports = router;
