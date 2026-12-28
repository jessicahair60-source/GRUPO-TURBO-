import { motion } from 'framer-motion';

export function Caption({ text }: { text: string }) {
  return (
    <motion.div 
      className="absolute bottom-12 left-0 right-0 flex justify-center z-50 pointer-events-none"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 20 }}
      transition={{ delay: 0.5, duration: 0.8 }}
    >
      <div className="bg-black/70 backdrop-blur-md px-8 py-4 rounded-full border border-white/10 shadow-2xl max-w-[80vw]">
        <p className="text-[2vw] font-medium text-white text-center">
          {text}
        </p>
      </div>
    </motion.div>
  );
}

export function Cursor({ 
  x, y, delay = 0, show = true 
}: { 
  x: string | number, 
  y: string | number, 
  delay?: number,
  show?: boolean 
}) {
  return (
    <motion.div
      className="absolute z-40 pointer-events-none drop-shadow-[0_0_15px_rgba(255,79,163,0.8)]"
      initial={{ opacity: 0, scale: 2 }}
      animate={show ? { 
        opacity: 1, 
        scale: [1, 1.2, 1],
        x, y
      } : { opacity: 0, scale: 2 }}
      transition={{ 
        delay, 
        duration: 0.8,
        scale: { duration: 1.5, repeat: Infinity, repeatType: "reverse" },
        x: { type: "spring", stiffness: 50 },
        y: { type: "spring", stiffness: 50 }
      }}
    >
      <svg width="4vw" height="4vw" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M5.5 3.21V20.8c0 .45.54.67.85.35l4.86-4.86a.5.5 0 01.35-.15h6.94c.45 0 .67-.54.35-.85L6.35 2.86a.5.5 0 00-.85.35z" fill="#FF4FA3" stroke="white" strokeWidth="1.5" />
      </svg>
    </motion.div>
  );
}

export function Arrow({
    x, y, rotation = 0, delay = 0
}: {
    x: string | number, y: string | number, rotation?: number, delay?: number
}) {
    return (
        <motion.div
            className="absolute z-40 drop-shadow-[0_0_10px_rgba(255,79,163,0.5)]"
            initial={{ opacity: 0, x, y, rotate: rotation, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1, x, y: typeof y === 'number' ? y + 20 : `calc(${y} + 20px)` }}
            transition={{
                delay,
                duration: 0.5,
                y: { duration: 0.8, repeat: Infinity, repeatType: "reverse", ease: "easeInOut" }
            }}
        >
            <svg width="4vw" height="4vw" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 4V20M12 20L6 14M12 20L18 14" stroke="#FF4FA3" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
        </motion.div>
    );
}