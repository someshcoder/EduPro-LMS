const crypto = require('crypto');
const User = require('../models/User');
const Session = require('../models/Session');
const { generateAccessToken, generateRefreshToken, verifyRefreshToken } = require('../utils/jwt');
const { generateReferralCode } = require('../utils/referralCode');
const { sendPasswordResetEmail, sendWelcomeEmail } = require('../utils/email');
const { checkFraud } = require('../middleware/fraud.middleware');
const rewardService = require('../services/reward.service');

// @desc    Register user
// @route   POST /api/auth/signup
exports.signup = async (req, res) => {
  try {
    const { name, email, password, phone, referralCode } = req.body;

    if (!name || !email || !password || typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ success: false, message: 'Please provide valid name, email, and password.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'Email already registered.' });
    }

    let referredBy = null;
    if (referralCode && typeof referralCode === 'string') {
      const referrer = await User.findOne({ referralCode: referralCode.trim() });
      if (referrer) referredBy = referrer._id;
    }

    const newReferralCode = generateReferralCode();
    const user = await User.create({
      name: name.trim(),
      email: cleanEmail,
      password,
      phone: typeof phone === 'string' ? phone.trim() : '',
      referralCode: newReferralCode,
      referredBy,
    });

    sendWelcomeEmail(cleanEmail, user.name).catch(console.error);

    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = generateRefreshToken(user._id);

    await Session.create({
      user: user._id,
      token: accessToken,
      refreshToken,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || '',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      accessToken,
      refreshToken,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        referralCode: user.referralCode,
        kycStatus: user.kycStatus,
        walletBalance: user.walletBalance,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (user.isBlocked) {
      return res.status(403).json({ success: false, message: 'Account blocked. Contact support.' });
    }

    const accessToken = generateAccessToken(user._id, user.role);
    const refreshToken = generateRefreshToken(user._id);

    await Session.create({
      user: user._id,
      token: accessToken,
      refreshToken,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || '',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    // Async fraud check
    checkFraud(user._id, 'multiple_logins', { ip: req.ip });

    // Non-blocking Daily Login Streak Reward hook (once per IST day)
    rewardService
      .recordDailyLoginStreak(user._id)
      .catch((err) => console.error('Reward login streak error:', err.message));

    res.json({
      success: true,
      message: 'Login successful!',
      accessToken,
      refreshToken,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        referralCode: user.referralCode,
        kycStatus: user.kycStatus,
        walletBalance: user.walletBalance,
        avatar: user.avatar,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Refresh access token
// @route   POST /api/auth/refresh
exports.refreshToken = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(401).json({ success: false, message: 'No refresh token.' });

    const decoded = verifyRefreshToken(refreshToken);
    const user = await User.findById(decoded.id);
    if (!user) return res.status(401).json({ success: false, message: 'User not found.' });

    const accessToken = generateAccessToken(user._id, user.role);
    const newRefreshToken = generateRefreshToken(user._id);

    // Invalidate old session, create new
    await Session.findOneAndUpdate({ refreshToken }, { isActive: false });
    await Session.create({
      user: user._id,
      token: accessToken,
      refreshToken: newRefreshToken,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || '',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    res.json({ success: true, accessToken, refreshToken: newRefreshToken });
  } catch (error) {
    res.status(401).json({ success: false, message: 'Invalid refresh token.' });
  }
};

// @desc    Logout
// @route   POST /api/auth/logout
exports.logout = async (req, res) => {
  try {
    await Session.findOneAndUpdate({ token: req.token }, { isActive: false });
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Forgot password
// @route   POST /api/auth/forgot-password
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ success: false, message: 'Valid email address is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) return res.status(404).json({ success: false, message: 'No user with that email.' });

    const resetToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordToken = crypto.createHash('sha256').update(resetToken).digest('hex');
    user.resetPasswordExpires = Date.now() + 60 * 60 * 1000; // 1 hour
    await user.save();

    const resetUrl = `${process.env.CLIENT_URL}/reset-password/${resetToken}`;
    await sendPasswordResetEmail(cleanEmail, resetUrl);

    res.json({ success: true, message: 'Password reset link sent to your email.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reset password
// @route   POST /api/auth/reset-password/:token
exports.resetPassword = async (req, res) => {
  try {
    const hashedToken = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) return res.status(400).json({ success: false, message: 'Invalid or expired reset token.' });

    user.password = req.body.password;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    // Revoke all sessions
    await Session.updateMany({ user: user._id }, { isActive: false });

    res.json({ success: true, message: 'Password reset successfully. Please login.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Submit KYC
// @route   POST /api/auth/kyc
exports.submitKyc = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    const files = req.files;

    if (!files || !files.aadharFront || !files.aadharBack || !files.panCard) {
      return res.status(400).json({ success: false, message: 'Please upload all required documents.' });
    }

    const { toPublicUploadPath } = require('../utils/uploadPath');
    user.kycDocuments = {
      aadharFront: toPublicUploadPath(files.aadharFront[0]),
      aadharBack: toPublicUploadPath(files.aadharBack[0]),
      panCard: toPublicUploadPath(files.panCard[0]),
    };
    user.kycStatus = 'submitted';
    user.kycSubmittedAt = new Date();
    await user.save();

    res.json({ success: true, message: 'KYC submitted successfully. Pending admin approval.' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get user profile with bank details
// @route   GET /api/auth/profile
exports.getProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update personal profile details
// @route   PUT /api/auth/profile
exports.updateProfile = async (req, res) => {
  try {
    const { name, phone } = req.body;
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    if (name) user.name = name;
    if (phone !== undefined) user.phone = phone;
    await user.save();

    res.json({
      success: true,
      message: 'Profile updated successfully!',
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        referralCode: user.referralCode,
        kycStatus: user.kycStatus,
        walletBalance: user.walletBalance,
        bankDetails: user.bankDetails,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Update bank & UPI payout details
// @route   PUT /api/auth/bank-details
exports.updateBankDetails = async (req, res) => {
  try {
    const { accountHolder, accountNumber, ifscCode, bankName, upiId } = req.body;
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    user.bankDetails = {
      accountHolder: accountHolder || user.bankDetails?.accountHolder,
      accountNumber: accountNumber || user.bankDetails?.accountNumber,
      ifscCode: ifscCode || user.bankDetails?.ifscCode,
      bankName: bankName || user.bankDetails?.bankName,
      upiId: upiId || user.bankDetails?.upiId,
    };
    await user.save();

    res.json({ success: true, message: 'Bank & UPI details saved successfully!', bankDetails: user.bankDetails });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Change Password
// @route   PUT /api/auth/change-password
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters.' });
    }

    const user = await User.findById(req.user.id).select('+password');
    if (!user || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
    }

    user.password = newPassword;
    await user.save();

    res.json({ success: true, message: 'Password changed successfully!' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
