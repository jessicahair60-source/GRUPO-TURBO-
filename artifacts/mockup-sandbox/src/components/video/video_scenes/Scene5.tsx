import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';
import { Caption, Arrow } from '../components/Helpers';

const GROUPS = [
  { name: 'VIP Clientes 💎', checked: true },
  { name: 'Salão Beauty 💅', checked: true },
  { name: 'Novidades 🌸', checked: true },
  { name: 'Promoções', checked: false },
];

export function Scene5() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300),   // form appears
      setTimeout(() => setPhase(2), 1500),  // textarea highlights + types
      setTimeout(() => setPhase(3), 5500),  // hora highlights
      setTimeout(() => setPhase(4), 8000),  // grupos section
      setTimeout(() => setPhase(5), 10500), // save button pulses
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
        initial={{ y: 50, opacity: 0 }}
        animate={phase >= 1 ? { y: 0, opacity: 1 } : { y: 50, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 120, damping: 20 }}
      >
        {/* Browser bar */}
        <div className="bg-[#1c1c1e] border border-white/10 rounded-t-[1vw] px-[1.5vw] py-[0.6vw] flex items-center gap-[0.8vw]">
          <div className="flex gap-[0.5vw]">
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#ff5f57]" />
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#febc2e]" />
            <div className="w-[0.9vw] h-[0.9vw] rounded-full bg-[#28c840]" />
          </div>
          <div className="flex-1 bg-[#2c2c2e] rounded-[0.4vw] px-[0.8vw] py-[0.3vw]">
            <span className="text-[0.65vw] text-white/30">grupoturbo.app/messages/new</span>
          </div>
        </div>

        {/* App */}
        <div className="bg-[#0a0a0f] border-x border-b border-white/10 rounded-b-[1vw] overflow-hidden shadow-[0_30px_80px_rgba(0,0,0,0.6)]" style={{ height: '55vh', padding: '2vw' }}>
          <div className="text-[1.3vw] font-bold text-white mb-[1.5vw] flex items-center gap-[0.5vw]">
            <span className="text-[#FF4FA3]">+</span> Criar nova mensagem
          </div>

          <div className="grid grid-cols-2 gap-[1.5vw]">
            {/* Left: Content + time */}
            <div className="flex flex-col gap-[1vw]">
              {/* Message content */}
              <div>
                <div className="text-[0.72vw] text-white/45 mb-[0.4vw] font-medium uppercase tracking-wider">Conteúdo da mensagem</div>
                <div className="relative">
                  <motion.div
                    className="w-full bg-white/4 border rounded-[0.6vw] relative overflow-hidden"
                    style={{ padding: '0.9vw', minHeight: '10vh' }}
                    animate={{
                      borderColor: phase >= 2 && phase < 3 ? 'rgba(255,79,163,0.8)' : 'rgba(255,255,255,0.1)',
                      boxShadow: phase >= 2 && phase < 3 ? '0 0 20px rgba(255,79,163,0.15)' : 'none',
                    }}
                  >
                    <div className="text-[0.85vw] text-white/80 leading-relaxed">
                      {phase >= 2 && (
                        <>
                          <motion.span
                            initial={{ clipPath: 'inset(0 100% 0 0)' }}
                            animate={{ clipPath: 'inset(0 0% 0 0)' }}
                            transition={{ duration: 2.5, ease: 'linear' }}
                          >
                            Olá! Hoje temos promoção especial 🌸{'\n'}
                            Agende sua visita e ganhe desconto!{'\n'}
                            Fale conosco: (11) 99999-9999
                          </motion.span>
                          <motion.span
                            className="inline-block bg-[#FF4FA3] ml-[0.2vw] align-middle rounded-sm"
                            style={{ width: '0.15vw', height: '1vw' }}
                            animate={{ opacity: [1, 0, 1] }}
                            transition={{ duration: 0.7, repeat: Infinity }}
                          />
                        </>
                      )}
                      {phase < 2 && (
                        <span className="text-white/20">Digite sua mensagem aqui...</span>
                      )}
                    </div>
                  </motion.div>
                  {phase >= 2 && phase < 3 && <Arrow x="-3.5vw" y="2vh" rotation={0} />}
                </div>
              </div>

              {/* Hora */}
              <div className="relative">
                <div className="text-[0.72vw] text-white/45 mb-[0.4vw] font-medium uppercase tracking-wider">Horário de envio</div>
                <motion.div
                  className="flex items-center gap-[0.6vw] bg-white/4 border rounded-[0.6vw]"
                  style={{ padding: '0.7vw 1vw', display: 'inline-flex' }}
                  animate={{
                    borderColor: phase >= 3 && phase < 4 ? 'rgba(255,79,163,0.8)' : 'rgba(255,255,255,0.1)',
                    boxShadow: phase >= 3 && phase < 4 ? '0 0 20px rgba(255,79,163,0.15)' : 'none',
                  }}
                >
                  <span className="text-[1.1vw]">🕗</span>
                  <span className="text-[1vw] font-semibold text-white">
                    {phase >= 3 ? '08:30' : '--:--'}
                  </span>
                </motion.div>
                {phase >= 3 && phase < 4 && <Arrow x="-3.5vw" y="1vh" rotation={0} />}
              </div>

              {/* AI toggle */}
              <div className="flex items-center gap-[0.6vw] bg-white/2 border border-white/6 rounded-[0.6vw]" style={{ padding: '0.6vw 0.8vw' }}>
                <div className="w-[2vw] h-[1.1vw] bg-[#FF4FA3]/30 rounded-full flex items-center px-[0.2vw]">
                  <div className="w-[0.7vw] h-[0.7vw] bg-white/30 rounded-full" />
                </div>
                <span className="text-[0.72vw] text-white/35">✨ Gerar com IA</span>
              </div>
            </div>

            {/* Right: Groups */}
            <div>
              <div className="text-[0.72vw] text-white/45 mb-[0.4vw] font-medium uppercase tracking-wider">Grupos de destino</div>
              <motion.div
                className="bg-white/3 border border-white/8 rounded-[0.8vw] overflow-hidden"
                animate={phase >= 4 ? { borderColor: 'rgba(255,79,163,0.3)' } : {}}
              >
                {GROUPS.map((group, i) => (
                  <motion.div
                    key={i}
                    className="flex items-center gap-[0.8vw] border-b border-white/5 last:border-0"
                    style={{ padding: '0.7vw 1vw' }}
                    initial={{ opacity: 0 }}
                    animate={phase >= 1 ? { opacity: 1 } : { opacity: 0 }}
                    transition={{ delay: 0.3 + i * 0.08 }}
                  >
                    <motion.div
                      className="w-[1.2vw] h-[1.2vw] rounded-[0.25vw] flex-shrink-0 flex items-center justify-center border"
                      animate={
                        group.checked
                          ? {
                              backgroundColor: 'rgba(255,79,163,0.9)',
                              borderColor: '#FF4FA3',
                            }
                          : {
                              backgroundColor: 'transparent',
                              borderColor: 'rgba(255,255,255,0.15)',
                            }
                      }
                    >
                      {group.checked && (
                        <svg width="0.7vw" height="0.7vw" viewBox="0 0 10 10" fill="none">
                          <path d="M2 5l2.5 2.5L8 3" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                        </svg>
                      )}
                    </motion.div>
                    <span className="text-[0.8vw] font-medium" style={{ color: group.checked ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.3)' }}>
                      {group.name}
                    </span>
                    <div className="ml-auto text-[0.6vw] text-white/20">{group.checked ? '●' : '○'}</div>
                  </motion.div>
                ))}
                <div className="border-t border-white/8" style={{ padding: '0.6vw 1vw' }}>
                  <span className="text-[0.68vw] text-[#FF4FA3]/70 font-medium">3 grupos selecionados</span>
                </div>
              </motion.div>
            </div>
          </div>

          {/* Save button */}
          <div className="flex justify-end mt-[1.2vw]">
            <motion.div
              className="flex items-center gap-[0.5vw] text-white font-bold rounded-[0.6vw] relative overflow-hidden cursor-default"
              style={{
                background: 'linear-gradient(135deg, #FF4FA3, #E91E63)',
                padding: '0.7vw 1.5vw',
                fontSize: '0.9vw',
                boxShadow: '0 0 20px rgba(255,79,163,0.3)',
              }}
              animate={
                phase >= 5
                  ? {
                      scale: [1, 1.06, 1],
                      boxShadow: ['0 0 20px rgba(255,79,163,0.3)', '0 0 40px rgba(255,79,163,0.7)', '0 0 20px rgba(255,79,163,0.3)'],
                    }
                  : {}
              }
              transition={{ duration: 0.9, repeat: Infinity }}
            >
              ✓ Salvar mensagem
            </motion.div>
          </div>
        </div>
      </motion.div>

      <Caption text="Passo 4: Digite a mensagem, defina o horário e selecione os grupos." />
    </motion.div>
  );
}
