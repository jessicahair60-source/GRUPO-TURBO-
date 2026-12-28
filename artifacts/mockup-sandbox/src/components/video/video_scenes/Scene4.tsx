import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { Caption, Cursor } from '../components/Helpers';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

export function Scene4() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300),   // browser appears
      setTimeout(() => setPhase(2), 2000),  // cursor moves to Nova Mensagem
      setTimeout(() => setPhase(3), 4500),  // button highlight
      setTimeout(() => setPhase(4), 7000),  // click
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
        style={{ width: '72vw' }}
        className="relative"
        initial={{ y: 50, opacity: 0 }}
        animate={phase >= 1 ? { y: 0, opacity: 1 } : { y: 50, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 120, damping: 20 }}
      >
        {/* Browser chrome */}
        <div className="bg-[#1c1c1e] border border-white/15 rounded-t-[0.8vw] px-[1.5vw] py-[0.6vw] flex items-center gap-[0.8vw]">
          <div className="flex gap-[0.4vw]">
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#ff5f57]" />
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#febc2e]" />
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#28c840]" />
          </div>
          <div className="flex-1 bg-[#2c2c2e] rounded-[0.4vw] px-[0.8vw] py-[0.3vw]">
            <span className="text-[0.65vw] text-white/30">grupoturbo.app/messages</span>
          </div>
        </div>

        {/* Real screenshot */}
        <div className="relative border-x border-b border-white/15 rounded-b-[0.8vw] overflow-hidden shadow-[0_30px_80px_rgba(0,0,0,0.6)]">
          <img
            src={`${BASE}/screens/screen-messages.png`}
            alt="Mensagens"
            style={{ width: '100%', display: 'block', objectFit: 'cover' }}
          />

          {/* Highlight — Nova Mensagem button (top-right area) */}
          {phase >= 2 && (
            <motion.div
              className="absolute pointer-events-none"
              style={{
                right: '1.5%',
                top: '3%',
                width: '18%',
                height: '10%',
                border: '2px solid #FF4FA3',
                borderRadius: '0.6vw',
              }}
              animate={
                phase >= 3
                  ? { boxShadow: ['0 0 12px rgba(255,79,163,0.4)', '0 0 40px rgba(255,79,163,1)', '0 0 12px rgba(255,79,163,0.4)'] }
                  : { boxShadow: '0 0 12px rgba(255,79,163,0.5)' }
              }
              transition={{ duration: 0.8, repeat: Infinity }}
              initial={{ opacity: 0 }}
            />
          )}

          {/* Click flash overlay */}
          {phase >= 4 && (
            <motion.div
              className="absolute pointer-events-none"
              style={{ right: '1.5%', top: '3%', width: '18%', height: '10%', borderRadius: '0.6vw', background: 'rgba(255,79,163,0.35)' }}
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ duration: 0.5 }}
            />
          )}
        </div>

        {/* Cursor */}
        <Cursor
          show={phase >= 2}
          x="25vw"
          y="-26vh"
        />
      </motion.div>

      <Caption text="Passo 3: Clique em '+ Nova Mensagem' para criar conteúdo." />
    </motion.div>
  );
}
