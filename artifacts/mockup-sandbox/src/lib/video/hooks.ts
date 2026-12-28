import { useState, useEffect } from 'react';

// Stub for local preview. Real export pipeline injects global start/stop recording functions.
export function useVideoPlayer({ durations }: { durations: Record<string, number> }) {
  const [currentSceneIndex, setCurrentSceneIndex] = useState(0);
  const keys = Object.keys(durations);

  useEffect(() => {
    // Call startRecording on mount
    if (typeof window !== 'undefined' && (window as any).startRecording) {
      (window as any).startRecording();
    }

    let timeout: NodeJS.Timeout;
    
    const playNext = (index: number) => {
      const key = keys[index];
      const duration = durations[key];
      
      timeout = setTimeout(() => {
        const nextIndex = (index + 1) % keys.length;
        
        // Stop recording after full loop
        if (nextIndex === 0 && typeof window !== 'undefined' && (window as any).stopRecording) {
          (window as any).stopRecording();
        }

        setCurrentSceneIndex(nextIndex);
        playNext(nextIndex);
      }, duration);
    };

    playNext(0);

    return () => clearTimeout(timeout);
  }, [JSON.stringify(durations)]);

  return { currentScene: currentSceneIndex };
}
