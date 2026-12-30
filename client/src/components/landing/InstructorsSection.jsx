import React from 'react';
import { motion } from 'framer-motion';
import { 
  Star, 
  Users, 
  BookOpen, 
  Sparkles
} from 'lucide-react';
import { INSTRUCTORS } from '../../data/landingData';

const InstructorsSection = ({ onExploreInstructor }) => {
  return (
    <section id="instructors" className="py-20 bg-white relative border-t border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Section Header */}
        <div className="text-center max-w-2xl mx-auto mb-16">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-50 text-[#8B5CF6] text-xs font-bold uppercase tracking-wider mb-3 border border-purple-100">
            <Sparkles className="w-3.5 h-3.5 text-[#8B5CF6]" />
            <span>World-Class Mentorship</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-[#1E293B] tracking-tight">
            Learn From Industry Experts
          </h2>
          <p className="mt-2 text-base text-[#64748B]">
            Our instructors are engineering leaders, principal scientists, and staff designers from top tech companies.
          </p>
        </div>

        {/* Instructors Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-8">
          {INSTRUCTORS.map((instructor, idx) => (
            <motion.div
              key={instructor.id}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-40px' }}
              transition={{ duration: 0.4, delay: idx * 0.08 }}
              className="bg-[#F8FAFC] rounded-2xl border border-slate-200 hover:border-[#06B6D4]/50 hover:shadow-xl hover:shadow-[#06B6D4]/10 transition-all duration-300 overflow-hidden flex flex-col justify-between group shadow-xs"
            >
              <div>
                {/* Image Container with Top Badge */}
                <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
                  <img
                    src={instructor.avatar}
                    alt={instructor.name}
                    style={{ objectPosition: instructor.avatarPosition || '50% 15%' }}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    loading="eager"
                    decoding="async"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?auto=format&fit=crop&w=600&q=80';
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent opacity-40 pointer-events-none" />
                  
                  {/* Badge */}
                  <div className="absolute top-3 left-3">
                    <span className="px-2.5 py-1 rounded-lg bg-white/95 backdrop-blur-md text-[#1E293B] text-[11px] font-bold shadow-sm border border-slate-200/80">
                      {instructor.badge}
                    </span>
                  </div>

                  {/* Rating Tag */}
                  <div className="absolute bottom-3 right-3 flex items-center gap-1 px-2 py-0.5 rounded bg-white/95 backdrop-blur-sm text-amber-500 text-xs font-bold border border-slate-200/80 shadow-xs">
                    <Star className="w-3.5 h-3.5 fill-current" />
                    <span className="text-[#1E293B]">{instructor.rating}</span>
                  </div>
                </div>

                {/* Body Content */}
                <div className="p-5">
                  <h3 className="text-base font-bold text-[#1E293B] group-hover:text-[#06B6D4] transition-colors">
                    {instructor.name}
                  </h3>
                  <div className="text-xs font-semibold text-[#8B5CF6] mb-2">
                    {instructor.role} • <span className="text-[#1E293B] font-bold">{instructor.company}</span>
                  </div>

                  <p className="text-xs text-[#64748B] line-clamp-2 leading-relaxed mb-4">
                    {instructor.bio}
                  </p>

                  {/* Specialty Tags */}
                  <div className="flex flex-wrap gap-1.5 mb-4">
                    {instructor.specialties.map((spec) => (
                      <span
                        key={spec}
                        className="px-2 py-0.5 rounded-md bg-white text-[#64748B] border border-slate-200 text-[10px] font-semibold shadow-2xs"
                      >
                        {spec}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Card Footer: Metrics */}
              <div className="p-5 pt-0">
                <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-[#64748B]">
                  <div className="flex items-center gap-1 font-semibold text-[#1E293B]">
                    <Users className="w-3.5 h-3.5 text-slate-400" />
                    <span>{instructor.students} students</span>
                  </div>
                  <div className="flex items-center gap-1 font-semibold text-[#1E293B]">
                    <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                    <span>{instructor.coursesCount} Courses</span>
                  </div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>

      </div>
    </section>
  );
};

export default InstructorsSection;
