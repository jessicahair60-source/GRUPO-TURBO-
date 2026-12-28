import { useEffect, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useVideoPlayer } from '../../lib/video/hooks';
import { Scene1 } from './video_scenes/Scene1';
import { Scene2 } from './video_scenes/Scene2';
import { Scene3 } from './video_scenes/Scene3';
import { Scene4 } from './video_scenes/Scene4';
import { Scene5 } from './video_scenes/Scene5';
import { Scene6 } from './video_scenes/Scene6';
import { Scene7 } from './video_scenes/Scene7';

const SCENE_DURATIONS = {
  intro:         10000,
  login:         12000,
  dashboard:     12000,
  nova_mensagem: 12000,
  escrever:      12000,
  confirmacao:   14000,
  outro:          8000,
};

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const AUDIO_FILES = [
  `${BASE}/audio/scene1_intro.mp3`,
  `${BASE}/audio/scene2_login.mp3`,
  `${BASE}/audio/scene3_dashboard.mp3`,
  `${BASE}/audio/scene4_nova.mp3`,
  `${BASE}/audio/scene5_form.mp3`,
  `${BASE}/audio/scene6_confirm.mp3`,
  `${BASE}/audio/scene7_outro.mp3`,
];

export function VideoTemplate() {
  const { currentScene } = useVideoPlayer({ durations: SCENE_DURATIONS });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [muted, setMuted] = useState(true);

  const playScene = useCallback((index: number, isMuted: boolean) => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    const audio = new Audio(AUDIO_FILES[index]);
    audio.muted = isMuted;
    audio.volume = 1;
    audioRef.current = audio;
    audio.play().catch(() => {});
  }, []);

  useEffect(() => {
    playScene(currentScene, muted);
    return () => { audioRef.current?.pause(); };
  }, [currentScene, playScene, muted]);

  const toggleMute = () => {
    const newMuted = !muted;
    setMuted(newMuted);
    if (audioRef.current) {
      audioRef.current.muted = newMuted;
      if (!newMuted && audioRef.current.paused) {
        audioRef.current.play().catch(() => {});
      }
    }
  };

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#0a0a0f] text-white font-['Poppins',sans-serif]">
      {/* Enhanced Persistent Layers outside AnimatePresence */}
      
      {/* Deep Background Noise & Grain */}
      <div 
        className="absolute inset-0 opacity-[0.03] pointer-events-none mix-blend-overlay z-0"
        style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.65' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)'/%3E%3C/svg%3E")` }}
      />

      {/* Cinematic Ambient Glows */}
      <div className="absolute inset-0 pointer-events-none z-0">
        <motion.div
          className="absolute w-[80vw] h-[80vw] rounded-full opacity-15 blur-[120px] mix-blend-screen"
          style={{ background: 'radial-gradient(circle, #FF4FA3, transparent 70%)' }}
          animate={{ 
            x: ['-10vw', '40vw', '10vw'], 
            y: ['10vh', '40vh', '20vh'], 
            scale: [1, 1.2, 0.9] 
          }}
          transition={{ duration: 20, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute w-[70vw] h-[70vw] rounded-full opacity-10 blur-[100px] right-0 bottom-0 mix-blend-screen"
          style={{ background: 'radial-gradient(circle, #E91E63, transparent 70%)' }}
          animate={{ 
            x: ['10vw', '-30vw', '5vw'], 
            y: ['-10vh', '-40vh', '-10vh'],
            scale: [1, 1.4, 0.8]
          }}
          transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut', delay: 2 }}
        />
      </div>

      {/* Floating Particles/Dust */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
        {[...Array(15)].map((_, i) => (
          <motion.div
            key={`particle-${i}`}
            className="absolute w-[0.2vw] h-[0.2vw] bg-white/20 rounded-full blur-[1px]"
            initial={{ 
              x: `${Math.random() * 100}vw`, 
              y: `${Math.random() * 100}vh`,
              opacity: Math.random() * 0.5 + 0.1
            }}
            animate={{ 
              y: [`${Math.random() * 100}vh`, `${Math.random() * 100 - 20}vh`],
              opacity: [0.1, 0.6, 0.1]
            }}
            transition={{ 
              duration: Math.random() * 10 + 10, 
              repeat: Infinity, 
              ease: "linear" 
            }}
          />
        ))}
      </div>

      {/* Persistent Brand Accents (Top left and bottom right corners) */}
      <motion.div 
        className="absolute top-0 left-0 w-[30vw] h-[2px] bg-gradient-to-r from-[#FF4FA3] to-transparent opacity-30 z-10"
        animate={{ width: currentScene % 2 === 0 ? '40vw' : '20vw', opacity: currentScene === 6 ? 0 : 0.3 }}
        transition={{ duration: 1.5, ease: 'easeInOut' }}
      />
      <motion.div 
        className="absolute bottom-0 right-0 w-[2px] h-[30vh] bg-gradient-to-t from-[#E91E63] to-transparent opacity-30 z-10"
        animate={{ height: currentScene % 2 !== 0 ? '40vh' : '20vh', opacity: currentScene === 6 ? 0 : 0.3 }}
        transition={{ duration: 1.5, ease: 'easeInOut' }}
      />

      {/* Foreground Scenes */}
      <div className="relative z-20 w-full h-full">
        <AnimatePresence mode="popLayout">
          {currentScene === 0 && <Scene1 key="intro" />}
          {currentScene === 1 && <Scene2 key="login" />}
          {currentScene === 2 && <Scene3 key="dashboard" />}
          {currentScene === 3 && <Scene4 key="nova_mensagem" />}
          {currentScene === 4 && <Scene5 key="escrever" />}
          {currentScene === 5 && <Scene6 key="confirmacao" />}
          {currentScene === 6 && <Scene7 key="outro" />}
        </AnimatePresence>
      </div>

      {/* Mute/unmute button */}
      <button
        onClick={toggleMute}
        className="absolute z-50 flex items-center justify-center cursor-pointer backdrop-blur-md transition-colors"
        style={{
          bottom: '1.5vw',
          right: '1.5vw',
          background: muted ? 'rgba(255,79,163,0.1)' : 'rgba(255,79,163,0.9)',
          border: '1px solid rgba(255,79,163,0.5)',
          borderRadius: '50%',
          width: '3vw',
          height: '3vw',
          fontSize: '1.2vw',
          boxShadow: muted ? 'none' : '0 0 20px rgba(255,79,163,0.6)',
        }}
        title={muted ? 'Ativar narração' : 'Silenciar'}
      >
        {muted ? '🔇' : '🔊'}
      </button>

      {muted && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className="absolute z-50 bg-black/80 text-[#FF4FA3] backdrop-blur-md pointer-events-none"
          style={{
            bottom: '5vw',
            right: '1.5vw',
            fontSize: '0.8vw',
            padding: '0.5vw 1vw',
            borderRadius: '0.5vw',
            border: '1px solid rgba(255,79,163,0.3)',
          }}
        >
          Toque para ativar narração
        </motion.div>
      )}
    </div>
  );
}

export default VideoTemplate;
