const crypto = require('crypto');

const BADGE_MILESTONES = [
  {
    id: 'bronze',
    label: 'Bronze',
    icon: '🥉',
    points: 500,
    rewardPct: 10,
    color: 'text-amber-700',
    bg: 'bg-amber-50/70 border-amber-200/90',
  },
  {
    id: 'silver',
    label: 'Silver',
    icon: '🥈',
    points: 1500,
    rewardPct: 20,
    color: 'text-slate-700',
    bg: 'bg-slate-50 border-slate-200',
  },
  {
    id: 'gold',
    label: 'Gold',
    icon: '🥇',
    points: 5000,
    rewardPct: 30,
    color: 'text-amber-600',
    bg: 'bg-amber-50/40 border-amber-200/80',
  },
];

const REWARD_POINTS = {
  MODULE_COMPLETE: 50,
  FORUM_QUESTION: 25,
  ANSWER_UPVOTE: 40,
  DAILY_STREAK_BASE: 10,
  DAILY_STREAK_MAX: 100,
  QUIZ_PASS: 75,
};

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for consistent daily login streak calculations.
 */
function getISTDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Returns yesterday's YYYY-MM-DD string in Asia/Kolkata (IST).
 */
function getISTYesterdayString(date = new Date()) {
  const yesterday = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return getISTDateString(yesterday);
}

/**
 * Generates a unique uppercase milestone coupon code like SILVER-X7K29.
 */
function generateCouponCode(badgeId) {
  const prefix = String(badgeId || 'REWARD').toUpperCase();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 5);
  return `${prefix}-${suffix}`;
}

module.exports = {
  BADGE_MILESTONES,
  REWARD_POINTS,
  getISTDateString,
  getISTYesterdayString,
  generateCouponCode,
};
