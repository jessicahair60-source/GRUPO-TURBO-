import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { Caption, Cursor } from '../components/Helpers';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

export function Scene2() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 400),   // browser frame appears
      setTimeout(() => setPhase(2), 1800),  // highlight email field
      setTimeout(() => setPhase(3), 3800),  // cursor to password
      setTimeout(() => setPhase(4), 5500),  // cursor to button
      setTimeout(() => setPhase(5), 7500),  // button glow click
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col items-center justify-center"
      initial={{ opacity: 0, x: '100vw' }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: '-100vw', transition: { duration: 0.7, ease: [0.76, 0, 0.24, 1] } }}
      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
    >
      <motion.div
        style={{ width: '46vw' }}
        className="relative"
        initial={{ y: 60, opacity: 0 }}
        animate={phase >= 1 ? { y: 0, opacity: 1 } : { y: 60, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 120, damping: 20 }}
      >
        {/* Browser chrome */}
        <div className="bg-[#1c1c1e] border border-white/15 rounded-t-[1vw] px-[1.5vw] py-[0.7vw] flex items-center gap-[0.8vw]">
          <div className="flex gap-[0.5vw]">
            <div className="w-[1vw] h-[1vw] rounded-full bg-[#ff5f57]" />
            <div className="w-[1vw] h-[1vw] rounded-full bg-[#febc2e]" />
            <div className="w-[1vw] h-[1vw] rounded-full bg-[#28c840]" />
          </div>
          <div className="flex-1 bg-[#2c2c2e] border border-white/8 rounded-[0.5vw] px-[1vw] py-[0.35vw] flex items-center gap-[0.5vw]">
            <div className="w-[0.6vw] h-[0.6vw] rounded-full bg-[#FF4FA3]/60" />
            <span className="text-[0.7vw] text-white/35">grupoturbo.app/login</span>
          </div>
        </div>

        {/* Real screenshot */}
        <div className="relative border-x border-b border-white/15 rounded-b-[1vw] overflow-hidden shadow-[0_40px_100px_rgba(0,0,0,0.7)]">
          <img
            src={`${BASE}/screens/screen-login.jpg`}
            alt="Login"
            style={{ width: '100%', display: 'block', objectFit: 'cover' }}
          />

          {/* Highlight ring – email field (approx position on the 1280×720 screenshot scaled to 46vw) */}
          {phase >= 2 && phase < 3 && (
            <motion.div
              className="absolute pointer-events-none"
              style={{
                left: '20%', right: '20%',
                top: '46%', height: '8%',
                border: '2px solid #FF4FA3',
                borderRadius: '0.5vw',
                boxShadow: '0 0 20px rgba(255,79,163,0.5)',
              }}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: 'spring', stiffness: 200, damping: 20 }}
            />
          )}

          {/* Highlight ring – password field */}
          {phase >= 3 && phase < 4 && (
            <motion.div
              className="absolute pointer-events-none"
              style={{
                left: '20%', right: '20%',
                top: '57%', height: '8%',
                border: '2px solid #FF4FA3',
                borderRadius: '0.5vw',
                boxShadow: '0 0 20px rgba(255,79,163,0.5)',
              }}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ type: 'spring', stiffness: 200, damping: 20 }}
            />
          )}

          {/* Highlight ring – login button */}
          {phase >= 4 && (
            <motion.div
              className="absolute pointer-events-none"
              style={{
                left: '20%', right: '20%',
                top: '67%', height: '9%',
                border: '2px solid #FF4FA3',
                borderRadius: '0.5vw',
              }}
              animate={{
                boxShadow: phase >= 5
                  ? ['0 0 15px rgba(255,79,163,0.4)', '0 0 40px rgba(255,79,163,0.9)', '0 0 15px rgba(255,79,163,0.4)']
                  : '0 0 15px rgba(255,79,163,0.4)',
              }}
              transition={{ duration: 0.7, repeat: Infinity }}
              initial={{ opacity: 0 }}
            />
          )}
        </div>

        {/* Cursor */}
        <Cursor
          show={phase >= 2}
          x={phase >= 4 ? '0vw' : phase >= 3 ? '0vw' : '0vw'}
          y={phase >= 4 ? '18vh' : phase >= 3 ? '10vh' : '3vh'}
        />
      </motion.div>

      <Caption text="Passo 1: Acesse o app e faça login com seu e-mail e senha." />
    </motion.div>
  );
}
