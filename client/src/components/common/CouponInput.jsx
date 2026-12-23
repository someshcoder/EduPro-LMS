import React, { useState } from 'react';
import { Tag, CheckCircle2, X, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { rewardService } from '../../services/rewardService';

/**
 * Reusable Reward Coupon input + validation box for Course & Parent Package checkouts.
 */
const CouponInput = ({
  itemType,
  itemId,
  appliedCoupon,
  onApplyCoupon,
  onRemoveCoupon,
  disabled = false,
}) => {
  const [code, setCode] = useState('');
  const [isValidating, setIsValidating] = useState(false);

  const handleApply = async (e) => {
    e?.preventDefault?.();
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) {
      toast.error('Please enter a coupon code.');
      return;
    }

    try {
      setIsValidating(true);
      const { data } = await rewardService.validateCoupon({
        code: cleanCode,
        itemType,
        itemId,
      });
      if (data?.success && data?.coupon) {
        onApplyCoupon(data.coupon);
        toast.success(data.message || `${data.coupon.discountPercent}% OFF applied!`);
        setCode('');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Invalid or ineligible coupon code.');
    } finally {
      setIsValidating(false);
    }
  };

  if (appliedCoupon) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <div className="min-w-0">
            <span className="font-mono font-bold text-emerald-900">{appliedCoupon.code}</span>
            <span className="ml-2 font-semibold text-emerald-700">
              {appliedCoupon.discountPercent}% OFF (-₹{Number(appliedCoupon.couponDiscount || 0).toLocaleString('en-IN')})
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onRemoveCoupon}
          disabled={disabled}
          className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 transition-colors cursor-pointer disabled:opacity-50"
          title="Remove coupon"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 text-left">
      <label className="text-[11px] font-bold text-[#64748B] uppercase tracking-wider flex items-center gap-1.5">
        <Tag className="w-3 h-3 text-[#06B6D4]" />
        <span>Reward Coupon Code (Optional)</span>
      </label>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleApply();
            }
          }}
          disabled={disabled || isValidating}
          placeholder="e.g. BRONZE-A1B2C"
          className="flex-1 px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-xl text-xs font-mono text-[#1E293B] uppercase placeholder:normal-case placeholder:font-sans focus:outline-none focus:border-[#06B6D4]"
        />
        <button
          type="button"
          onClick={handleApply}
          disabled={disabled || isValidating || !code.trim()}
          className="px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shrink-0"
        >
          {isValidating ? (
            <span className="inline-flex items-center justify-center animate-spin">
              <Loader2 className="w-3.5 h-3.5" />
            </span>
          ) : (
            <span>Apply</span>
          )}
        </button>
      </div>
    </div>
  );
};

export default CouponInput;
