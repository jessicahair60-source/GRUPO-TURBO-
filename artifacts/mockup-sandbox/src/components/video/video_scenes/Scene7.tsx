import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

const WORDS = ['Automatize.', 'Lucre.', 'Cresça.'];
const ORBS = [
  { size: '45vw', x: '-15vw', y: '-20vh', color: '#FF4FA3', dur: 8 },
  { size: '35vw', x: '50vw', y: '30vh', color: '#E91E63', dur: 10 },
  { size: '25vw', x: '10vw', y: '50vh', color: '#FF4FA360', dur: 12 },
];

export function Scene7() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300),  // tagline words
      setTimeout(() => setPhase(2), 1800), // brand name
      setTimeout(() => setPhase(3), 3000), // URL / CTA text
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden"
      initial={{ opacity: 0, clipPath: 'circle(0% at 50% 100%)' }}
      animate={{ opacity: 1, clipPath: 'circle(180% at 50% 100%)' }}
      exit={{ opacity: 0, clipPath: 'circle(0% at 50% 50%)', transition: { duration: 0.8 } }}
      transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
    >
      {/* Full pink gradient */}
      <div className="absolute inset-0 bg-gradient-to-br from-[#1a0010] via-[#2d0020] to-[#0a0a0f]" />

      {/* Animated orbs */}
      {ORBS.map((orb, i) => (
        <motion.div
          key={i}
          className="absolute rounded-full"
          style={{
            width: orb.size,
            height: orb.size,
            background: `radial-gradient(circle, ${orb.color}, transparent 70%)`,
            filter: 'blur(60px)',
            left: orb.x,
            top: orb.y,
            opacity: 0.5,
          }}
          animate={{
            x: [0, 40, -20, 0],
            y: [0, -30, 20, 0],
            scale: [1, 1.15, 0.95, 1],
          }}
          transition={{ duration: orb.dur, repeat: Infinity, ease: 'easeInOut' }}
        />
      ))}

      {/* Noise overlay */}
      <div
        className="absolute inset-0 opacity-[0.04] mix-blend-overlay pointer-events-none"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
        }}
      />

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center text-center">
        {/* Tagline words */}
        <div className="flex gap-[2vw] mb-[3vw]">
          {WORDS.map((word, i) => (
            <motion.span
              key={word}
              className="text-[3vw] font-black leading-none"
              style={{ color: i === 0 ? '#FF4FA3' : i === 1 ? '#ffffff' : 'rgba(255,255,255,0.6)', transformOrigin: 'bottom center' }}
              initial={{ opacity: 0, y: 30, rotateX: -60 }}
              animate={phase >= 1 ? { opacity: 1, y: 0, rotateX: 0 } : { opacity: 0, y: 30, rotateX: -60 }}
              transition={{
                type: 'spring',
                stiffness: 200,
                damping: 20,
                delay: phase >= 1 ? i * 0.15 : 0,
              }}
            >
              {word}
            </motion.span>
          ))}
        </div>

        {/* Brand name */}
        <motion.div
          className="relative mb-[1.5vw]"
          initial={{ scale: 0.6, opacity: 0 }}
          animate={phase >= 2 ? { scale: 1, opacity: 1 } : { scale: 0.6, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 180, damping: 18, delay: 0.1 }}
        >
          {/* Logo icon */}
          <div className="flex justify-center mb-[1vw]">
            <div className="relative w-[6vw] h-[6vw]">
              <div className="absolute inset-0 bg-[#FF4FA3] rounded-[1.5vw] blur-[30px] opacity-70" />
              <div className="relative w-full h-full bg-gradient-to-br from-[#FF4FA3] to-[#E91E63] rounded-[1.5vw] flex items-center justify-center border border-white/20 shadow-[0_0_40px_rgba(255,79,163,0.5)]">
                <svg width="3vw" height="3vw" viewBox="0 0 24 24" fill="none">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
            </div>
          </div>

          <h1
            className="text-[8vw] font-black leading-none tracking-tight drop-shadow-2xl"
            style={{ textShadow: '0 0 60px rgba(255,79,163,0.4)' }}
          >
            Grupo<span className="text-[#FF4FA3]">Turbo</span>
          </h1>
        </motion.div>

        {/* Subtitle */}
        <motion.p
          className="text-[1.5vw] text-white/50 mb-[2.5vw] font-medium"
          initial={{ opacity: 0, y: 10 }}
          animate={phase >= 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
          transition={{ delay: 0.3 }}
        >
          Seu WhatsApp no piloto automático
        </motion.p>

        {/* URL pill */}
        <motion.div
          className="flex items-center gap-[0.8vw] border rounded-full backdrop-blur-sm"
          style={{
            background: 'rgba(255,79,163,0.1)',
            border: '1px solid rgba(255,79,163,0.35)',
            padding: '0.6vw 1.8vw',
          }}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={phase >= 3 ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 200, damping: 20 }}
        >
          <motion.div
            className="w-[0.7vw] h-[0.7vw] rounded-full bg-[#FF4FA3]"
            animate={{ opacity: [1, 0.3, 1] }}
            transition={{ duration: 1.5, repeat: Infinity }}
          />
          <span className="text-[1vw] text-[#FF4FA3] font-semibold">grupoturbo.app</span>
        </motion.div>

        {/* Stars / social proof */}
        <motion.div
          className="flex items-center gap-[0.4vw] mt-[1.5vw]"
          initial={{ opacity: 0 }}
          animate={phase >= 3 ? { opacity: 1 } : { opacity: 0 }}
          transition={{ delay: 0.2 }}
        >
          {[...Array(5)].map((_, i) => (
            <motion.span
              key={i}
              className="text-[1.5vw]"
              initial={{ scale: 0 }}
              animate={phase >= 3 ? { scale: 1 } : { scale: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 15, delay: 0.3 + i * 0.07 }}
            >
              ⭐
            </motion.span>
          ))}
          <span className="text-[0.8vw] text-white/35 ml-[0.5vw]">Usado por centenas de salões</span>
        </motion.div>
      </div>
    </motion.div>
  );
}
