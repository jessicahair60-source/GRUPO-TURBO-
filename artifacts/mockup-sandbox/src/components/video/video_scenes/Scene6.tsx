import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import { Caption } from '../components/Helpers';

const DISPATCH_ROWS = [
  { group: 'VIP Clientes 💎', time: '08:30', status: 'Enviado' },
  { group: 'Salão Beauty 💅', time: '08:30', status: 'Enviado' },
  { group: 'Novidades 🌸', time: '08:30', status: 'Enviado' },
];

export function Scene6() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 500),   // checkmark
      setTimeout(() => setPhase(2), 1800),  // title
      setTimeout(() => setPhase(3), 3200),  // dispatch rows
      setTimeout(() => setPhase(4), 8000),  // WhatsApp badge
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  return (
    <motion.div
      className="absolute inset-0 flex flex-col items-center justify-center"
      initial={{ opacity: 0, clipPath: 'circle(0% at 50% 50%)' }}
      animate={{ opacity: 1, clipPath: 'circle(150% at 50% 50%)' }}
      exit={{ opacity: 0, scale: 1.05, filter: 'blur(15px)', transition: { duration: 0.7 } }}
      transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
    >
      {/* Background: subtle green glow */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-[30%] left-[25%] w-[50vw] h-[50vw] rounded-full bg-[#25D366]/6 blur-[80px]" />
      </div>

      {/* Check icon */}
      <motion.div
        className="flex items-center justify-center rounded-full mb-[2vw] relative"
        style={{ width: '8vw', height: '8vw', background: 'rgba(37,211,102,0.12)', border: '1px solid rgba(37,211,102,0.25)' }}
        initial={{ scale: 0, rotate: -180 }}
        animate={phase >= 1 ? { scale: 1, rotate: 0 } : { scale: 0, rotate: -180 }}
        transition={{ type: 'spring', stiffness: 220, damping: 18 }}
      >
        {/* Glow */}
        <div className="absolute inset-0 rounded-full bg-[#25D366]/10 blur-[20px]" />
        <motion.svg
          width="4vw" height="4vw" viewBox="0 0 24 24" fill="none"
          className="relative z-10 drop-shadow-[0_0_20px_rgba(37,211,102,0.8)]"
        >
          <motion.path
            d="M5 13l4 4L19 7"
            stroke="#25D366"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={phase >= 1 ? { pathLength: 1 } : { pathLength: 0 }}
            transition={{ duration: 0.6, delay: 0.2, ease: 'easeOut' }}
          />
        </motion.svg>
      </motion.div>

      {/* Title */}
      <motion.h2
        className="text-[4vw] font-black text-center mb-[0.5vw] leading-tight"
        initial={{ opacity: 0, y: 20 }}
        animate={phase >= 2 ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
        transition={{ type: 'spring', stiffness: 200, damping: 20 }}
      >
        Mensagem <span className="text-[#25D366]">Agendada!</span>
      </motion.h2>
      <motion.p
        className="text-[1.2vw] text-white/40 mb-[2.5vw]"
        initial={{ opacity: 0 }}
        animate={phase >= 2 ? { opacity: 1 } : { opacity: 0 }}
        transition={{ delay: 0.2 }}
      >
        Será enviada automaticamente para todos os grupos selecionados
      </motion.p>

      {/* Dispatch card */}
      <motion.div
        className="bg-white/3 border border-white/10 rounded-[1vw] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.5)]"
        style={{ width: '44vw' }}
        initial={{ y: 30, opacity: 0 }}
        animate={phase >= 3 ? { y: 0, opacity: 1 } : { y: 30, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 150, damping: 20 }}
      >
        <div className="flex items-center gap-[0.8vw] border-b border-white/8" style={{ padding: '0.9vw 1.2vw' }}>
          <span className="text-[1.1vw]">📋</span>
          <span className="text-[0.85vw] font-semibold text-white/70">Fila de envio — 08:30</span>
          <div className="ml-auto bg-[#25D366]/15 text-[#25D366] border border-[#25D366]/25 rounded-full text-[0.65vw] font-bold" style={{ padding: '0.2vw 0.7vw' }}>
            ● Agendado
          </div>
        </div>

        {DISPATCH_ROWS.map((row, i) => (
          <motion.div
            key={i}
            className="flex items-center gap-[1vw] border-b border-white/5 last:border-0"
            style={{ padding: '0.8vw 1.2vw' }}
            initial={{ x: -15, opacity: 0 }}
            animate={phase >= 3 ? { x: 0, opacity: 1 } : { x: -15, opacity: 0 }}
            transition={{ delay: 0.1 + i * 0.15, type: 'spring', stiffness: 200, damping: 25 }}
          >
            <div className="w-[2.5vw] h-[2.5vw] bg-[#25D366]/12 border border-[#25D366]/20 rounded-[0.5vw] flex items-center justify-center text-[1vw]">
              👥
            </div>
            <div className="flex-1">
              <div className="text-[0.85vw] font-semibold text-white/80">{row.group}</div>
              <div className="text-[0.65vw] text-white/30 mt-[0.1vw]">Envio programado para {row.time}</div>
            </div>
            <motion.div
              className="flex items-center gap-[0.35vw] text-[0.68vw] font-semibold"
              style={{ color: '#25D366' }}
              initial={{ scale: 0 }}
              animate={phase >= 3 ? { scale: 1 } : { scale: 0 }}
              transition={{ delay: 0.3 + i * 0.15, type: 'spring', stiffness: 300, damping: 20 }}
            >
              <svg width="0.8vw" height="0.8vw" viewBox="0 0 10 10" fill="none">
                <path d="M2 5l2 2.5L8 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              {row.status}
            </motion.div>
          </motion.div>
        ))}
      </motion.div>

      {/* WhatsApp logo badge */}
      <AnimatePresence>
        {phase >= 4 && (
          <motion.div
            className="flex items-center gap-[0.8vw] mt-[2vw]"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 20 }}
          >
            <div className="w-[2.5vw] h-[2.5vw] rounded-full bg-[#25D366] flex items-center justify-center flex-shrink-0 shadow-[0_0_15px_rgba(37,211,102,0.5)]">
              <svg width="1.4vw" height="1.4vw" viewBox="0 0 24 24" fill="white">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
            </div>
            <span className="text-[0.85vw] text-white/50 font-medium">Entregue via WhatsApp Web automaticamente</span>
          </motion.div>
        )}
      </AnimatePresence>

      <Caption text="Passo 5: Pronto! O Grupo Turbo envia automaticamente para todos os grupos." />
    </motion.div>
  );
}
