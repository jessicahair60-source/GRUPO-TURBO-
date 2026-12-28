import { useState, useEffect } from 'react';

export function useVideoPlayer({ durations }: { durations: Record<string, number> }) {
  const [currentSceneIndex, setCurrentSceneIndex] = useState(0);
  const keys = Object.keys(durations);

  useEffect(() => {
    let timeout: NodeJS.Timeout;
    
    const playNext = (index: number) => {
      const key = keys[index];
      const duration = durations[key];
      
      timeout = setTimeout(() => {
        const nextIndex = (index + 1) % keys.length;
        setCurrentSceneIndex(nextIndex);
        playNext(nextIndex);
      }, duration);
    };

    playNext(0);

    return () => clearTimeout(timeout);
  }, [JSON.stringify(durations)]);

  return { currentScene: currentSceneIndex };
}
