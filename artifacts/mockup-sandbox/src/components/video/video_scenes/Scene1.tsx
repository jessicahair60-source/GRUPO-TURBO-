import { motion } from 'framer-motion';
import { useState, useEffect } from 'react';

export function Scene1() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 300), // Logo scale up
      setTimeout(() => setPhase(2), 1200), // Title stagger
      setTimeout(() => setPhase(3), 2500), // Subtitle reveal
    ];
    return () => timers.forEach(t => clearTimeout(t));
  }, []);

  const titleText = "Como usar o Grupo Turbo";

  return (
    <motion.div 
      className="absolute inset-0 flex flex-col items-center justify-center"
      initial={{ opacity: 0, clipPath: "circle(0% at 50% 50%)" }}
      animate={{ opacity: 1, clipPath: "circle(150% at 50% 50%)" }}
      exit={{ 
        opacity: 0, 
        scale: 1.1,
        filter: "blur(20px)",
        transition: { duration: 0.8, ease: "easeInOut" } 
      }}
      transition={{ duration: 1.2, ease: [0.76, 0, 0.24, 1] }}
    >
      {/* Midground: Rotating grid or pattern for depth */}
      <motion.div 
        className="absolute inset-0 opacity-[0.02]"
        style={{
          backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)',
          backgroundSize: '4vw 4vw'
        }}
        animate={{ 
          rotate: [0, 5],
          scale: [1, 1.2]
        }}
        transition={{ duration: 15, repeat: Infinity, repeatType: "reverse", ease: "linear" }}
      />

      <div className="relative z-10 flex flex-col items-center">
        {/* Dynamic Logo */}
        <motion.div 
          className="relative w-[12vw] h-[12vw] mb-[3vw] flex items-center justify-center"
          initial={{ scale: 0, rotate: -90, y: 50 }}
          animate={phase >= 1 ? { scale: 1, rotate: 0, y: 0 } : { scale: 0, rotate: -90, y: 50 }}
          transition={{ type: 'spring', stiffness: 150, damping: 15 }}
        >
          {/* Intense Glow */}
          <div className="absolute inset-0 bg-[#FF4FA3] rounded-[3vw] blur-[50px] opacity-80 mix-blend-screen"></div>
          {/* Logo Box */}
          <div className="relative w-full h-full bg-gradient-to-br from-[#FF4FA3] to-[#E91E63] rounded-[3vw] flex items-center justify-center shadow-[0_20px_50px_rgba(255,79,163,0.5)] border-[0.2vw] border-white/30 overflow-hidden">
            {/* Inner highlight */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/20 to-transparent"></div>
            <svg width="6vw" height="6vw" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="relative z-10">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </motion.div>

        {/* Kinetic Title */}
        <div className="overflow-hidden mb-[1.5vw] px-[2vw]">
          <h1 className="text-[5.5vw] font-black text-white leading-tight tracking-tight text-center drop-shadow-2xl">
            {titleText.split("").map((char, index) => {
              const isHighlight = index >= 12; // "Grupo Turbo"
              return (
                <motion.span
                  key={index}
                  className={`inline-block ${isHighlight ? 'text-[#FF4FA3]' : 'text-white'}`}
                  initial={{ opacity: 0, y: "100%", rotateX: -90 }}
                  animate={phase >= 2 ? { opacity: 1, y: 0, rotateX: 0 } : { opacity: 0, y: "100%", rotateX: -90 }}
                  transition={{ 
                    type: "spring", 
                    stiffness: 250, 
                    damping: 20, 
                    delay: phase >= 2 ? index * 0.04 : 0 
                  }}
                  style={{ transformOrigin: "bottom center", whiteSpace: char === " " ? "pre" : "normal" }}
                >
                  {char}
                </motion.span>
              );
            })}
          </h1>
        </div>

        {/* Subtitle Reveal */}
        <div className="overflow-hidden rounded-full">
          <motion.div
            className="bg-white/5 border border-white/10 px-[3vw] py-[0.8vw] backdrop-blur-md rounded-full shadow-xl"
            initial={{ opacity: 0, y: "100%" }}
            animate={phase >= 3 ? { opacity: 1, y: 0 } : { opacity: 0, y: "100%" }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
          >
            <p className="text-[2vw] text-white/80 font-medium tracking-wide uppercase">
              Tutorial completo em minutos
            </p>
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}
