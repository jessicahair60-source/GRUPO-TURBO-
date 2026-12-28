---
name: Video tutorial rules
description: Hard constraints for the GrupoTurbo tutorial video in artifacts/mockup-sandbox
---

## Rules
- NEVER modify `artifacts/mockup-sandbox/src/lib/video/hooks.ts`
- Use `useVideoPlayer({ durations })` from `@/lib/video` in VideoTemplate only
- All layout units must be viewport-relative (vw/vh), never hardcoded px
- No TypeScript `as X` casts or TS-only syntax inside JSX/TSX render blocks — breaks esbuild
- AnimatePresence must use `mode="popLayout"` in VideoTemplate
- Each scene needs unique `key` prop when rendered inside AnimatePresence
- Audio files live at `artifacts/mockup-sandbox/public/audio/scene{N}_{name}.mp3`
- Caption, Cursor, Arrow helpers are in `artifacts/mockup-sandbox/src/components/video/components/Helpers.tsx`

**Why:** The video pipeline uses a custom recording hook that injects startRecording/stopRecording globally; modifying hooks.ts breaks the export pipeline.
**How to apply:** Every time a scene file or VideoTemplate is edited, verify hooks.ts was untouched.
