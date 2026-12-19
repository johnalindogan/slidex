//! Offline 3D Particle MP4 render pipeline (SlideX Phase 2 PR B).
//!
//! Streams rendered PNG frames from the WebGL2 particle canvas into a per-session
//! temp directory and encodes a Chromecast/DLNA-compatible H.264/AAC MP4
//! (`yuv420p`, `+faststart`) via the bundled `ffmpeg.exe` (no shell invocation,
//! clean cancel support, unconditional temp-dir cleanup, zero `unwrap()` panics).

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
const MAX_SESSIONS: usize = 4;

static SESSION_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderResult {
    pub output_path: String,
    pub size_bytes: u64,
    pub frames: u32,
}

struct RenderSession {
    temp_dir: PathBuf,
    output_path: PathBuf,
    audio_path: Option<PathBuf>,
    width: u32,
    height: u32,
    fps: u32,
    frames_written: u32,
    cancelled: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
}

struct TempDirGuard {
    path: PathBuf,
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[derive(Default)]
pub struct ParticleRenderManager {
    sessions: Mutex<HashMap<String, RenderSession>>,
}

pub fn validate_render_params(
    width: u32,
    height: u32,
    fps: u32,
    output_path: &str,
) -> Result<PathBuf, String> {
    if !(320..=3840).contains(&width) || width % 2 != 0 {
        return Err("Render width must be an even number between 320 and 3840.".to_string());
    }
    if !(240..=2160).contains(&height) || height % 2 != 0 {
        return Err("Render height must be an even number between 240 and 2160.".to_string());
    }
    if !(10..=60).contains(&fps) {
        return Err("Render FPS must be between 10 and 60.".to_string());
    }
    let trimmed = output_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Invalid output path.".to_string());
    }
    let out = PathBuf::from(trimmed);
    let ext_ok = out
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("mp4"))
        .unwrap_or(false);
    if !ext_ok {
        return Err("Output path must end with .mp4.".to_string());
    }
    Ok(out)
}

pub fn resolve_ffmpeg_binary() -> Result<PathBuf, String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = dir.join(if cfg!(windows) {
                "ffmpeg.exe"
            } else {
                "ffmpeg"
            });
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(out) = Command::new("ffmpeg")
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
        {
            if out.success() {
                return Ok(PathBuf::from("ffmpeg"));
            }
        }
    }
    Err("Bundled ffmpeg.exe is missing beside SlideX. Reinstall SlideX to render MP4s.".to_string())
}

pub fn build_ffmpeg_args(
    frames_pattern: &Path,
    fps: u32,
    audio_path: Option<&Path>,
    output_path: &Path,
) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec![
        OsString::from("-hide_banner"),
        OsString::from("-loglevel"),
        OsString::from("error"),
        OsString::from("-y"),
        OsString::from("-framerate"),
        OsString::from(fps.to_string()),
        OsString::from("-i"),
        frames_pattern.as_os_str().to_os_string(),
    ];

    if let Some(audio) = audio_path {
        args.push(OsString::from("-i"));
        args.push(audio.as_os_str().to_os_string());
        args.push(OsString::from("-map"));
        args.push(OsString::from("0:v:0"));
        args.push(OsString::from("-map"));
        args.push(OsString::from("1:a:0"));
        args.push(OsString::from("-shortest"));
    }

    args.extend([
        OsString::from("-c:v"),
        OsString::from("libx264"),
        OsString::from("-preset"),
        OsString::from("medium"),
        OsString::from("-crf"),
        OsString::from("20"),
        OsString::from("-pix_fmt"),
        OsString::from("yuv420p"),
        OsString::from("-movflags"),
        OsString::from("+faststart"),
    ]);

    if audio_path.is_some() {
        args.extend([
            OsString::from("-c:a"),
            OsString::from("aac"),
            OsString::from("-b:a"),
            OsString::from("192k"),
        ]);
    }

    args.push(output_path.as_os_str().to_os_string());
    args
}

fn validate_png_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < PNG_MAGIC.len() || bytes.len() > MAX_FRAME_BYTES {
        return Err("Invalid frame size.".to_string());
    }
    if &bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("Frame data is not a valid PNG.".to_string());
    }
    Ok(())
}

impl ParticleRenderManager {
    pub fn start_session(
        &self,
        width: u32,
        height: u32,
        fps: u32,
        audio_path: Option<String>,
        output_path: String,
    ) -> Result<String, String> {
        let out = validate_render_params(width, height, fps, &output_path)?;
        let _ = resolve_ffmpeg_binary()?;

        let audio = match audio_path {
            Some(ref raw) if !raw.trim().is_empty() => {
                if raw.contains('\0') {
                    return Err("Invalid audio path.".to_string());
                }
                let p = PathBuf::from(raw.trim());
                if !p.is_file() {
                    return Err("Audio track file not found.".to_string());
                }
                Some(p)
            }
            _ => None,
        };

        if let Some(parent) = out.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Could not create output folder: {e}"))?;
            }
        }

        let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("pr-{}-{seq}", std::process::id());
        let temp_dir = std::env::temp_dir().join(format!("slidex-particle-render-{session_id}"));
        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Could not create temp render folder: {e}"))?;

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Render manager lock poisoned.".to_string())?;
        if guard.len() >= MAX_SESSIONS {
            let _ = fs::remove_dir_all(&temp_dir);
            return Err("Too many concurrent particle render sessions.".to_string());
        }

        guard.insert(
            session_id.clone(),
            RenderSession {
                temp_dir,
                output_path: out,
                audio_path: audio,
                width,
                height,
                fps,
                frames_written: 0,
                cancelled: Arc::new(AtomicBool::new(false)),
                child: Arc::new(Mutex::new(None)),
            },
        );

        Ok(session_id)
    }

    pub fn write_frame(
        &self,
        session_id: &str,
        frame_index: u32,
        png_bytes: &[u8],
    ) -> Result<(), String> {
        validate_png_bytes(png_bytes)?;

        let frame_path = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Render manager lock poisoned.".to_string())?;
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| "Render session not found.".to_string())?;
            if session.cancelled.load(Ordering::SeqCst) {
                return Err("Render was cancelled.".to_string());
            }
            let _ = (session.width, session.height);
            session.frames_written = session.frames_written.saturating_add(1);
            session.temp_dir.join(format!("frame_{frame_index:06}.png"))
        };

        fs::write(&frame_path, png_bytes)
            .map_err(|e| format!("Could not write render frame {frame_index}: {e}"))
    }

    pub fn finish_session(&self, session_id: &str) -> Result<RenderResult, String> {
        let (temp_dir, output_path, audio_path, fps, frames_written, cancelled, child_slot) = {
            let guard = self
                .sessions
                .lock()
                .map_err(|_| "Render manager lock poisoned.".to_string())?;
            let session = guard
                .get(session_id)
                .ok_or_else(|| "Render session not found.".to_string())?;
            (
                session.temp_dir.clone(),
                session.output_path.clone(),
                session.audio_path.clone(),
                session.fps,
                session.frames_written,
                Arc::clone(&session.cancelled),
                Arc::clone(&session.child),
            )
        };

        // Ensure temp dir and session map entry are always cleaned up on exit.
        let _cleanup = TempDirGuard {
            path: temp_dir.clone(),
        };
        let remove_entry = || {
            if let Ok(mut guard) = self.sessions.lock() {
                guard.remove(session_id);
            }
        };

        if cancelled.load(Ordering::SeqCst) {
            remove_entry();
            return Err("Render was cancelled.".to_string());
        }
        if frames_written == 0 {
            remove_entry();
            return Err("No frames were rendered.".to_string());
        }

        let ffmpeg = match resolve_ffmpeg_binary() {
            Ok(p) => p,
            Err(e) => {
                remove_entry();
                return Err(e);
            }
        };

        let frames_pattern = temp_dir.join("frame_%06d.png");
        let args = build_ffmpeg_args(&frames_pattern, fps, audio_path.as_deref(), &output_path);

        let mut cmd = Command::new(&ffmpeg);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let spawned = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                remove_entry();
                return Err(format!("Could not start ffmpeg: {e}"));
            }
        };

        if let Ok(mut slot) = child_slot.lock() {
            *slot = Some(spawned);
        }

        // Wait on the spawned child while allowing cancel_session to kill it.
        let output = loop {
            if cancelled.load(Ordering::SeqCst) {
                if let Ok(mut slot) = child_slot.lock() {
                    if let Some(mut c) = slot.take() {
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                }
                let _ = fs::remove_file(&output_path);
                remove_entry();
                return Err("Render was cancelled.".to_string());
            }
            let done = {
                let mut slot = child_slot
                    .lock()
                    .map_err(|_| "Render child lock poisoned.".to_string())?;
                match slot.as_mut() {
                    Some(c) => match c.try_wait() {
                        Ok(Some(_)) => slot.take(),
                        Ok(None) => None,
                        Err(e) => {
                            let _ = slot.take();
                            remove_entry();
                            return Err(format!("ffmpeg wait error: {e}"));
                        }
                    },
                    None => {
                        remove_entry();
                        return Err("Render was cancelled.".to_string());
                    }
                }
            };
            if let Some(c) = done {
                match c.wait_with_output() {
                    Ok(o) => break o,
                    Err(e) => {
                        remove_entry();
                        return Err(format!("ffmpeg output error: {e}"));
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
        };

        remove_entry();

        if cancelled.load(Ordering::SeqCst) {
            let _ = fs::remove_file(&output_path);
            return Err("Render was cancelled.".to_string());
        }

        if !output.status.success() {
            let _ = fs::remove_file(&output_path);
            let err_msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if err_msg.is_empty() {
                format!("ffmpeg exited with status {}.", output.status)
            } else {
                format!("ffmpeg encode failed: {err_msg}")
            });
        }

        let meta = fs::metadata(&output_path)
            .map_err(|e| format!("Rendered MP4 missing after encode: {e}"))?;
        if meta.len() == 0 {
            let _ = fs::remove_file(&output_path);
            return Err("Rendered MP4 was empty.".to_string());
        }

        Ok(RenderResult {
            output_path: output_path.to_string_lossy().into_owned(),
            size_bytes: meta.len(),
            frames: frames_written,
        })
    }

    pub fn cancel_session(&self, session_id: &str) -> Result<bool, String> {
        let removed = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Render manager lock poisoned.".to_string())?;
            guard.remove(session_id)
        };
        if let Some(session) = removed {
            session.cancelled.store(true, Ordering::SeqCst);
            if let Ok(mut slot) = session.child.lock() {
                if let Some(mut c) = slot.take() {
                    let _ = c.kill();
                    let _ = c.wait();
                }
            }
            let _ = fs::remove_dir_all(&session.temp_dir);
            return Ok(true);
        }
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_1x1_png() -> Vec<u8> {
        // Valid 1x1 dark-blue RGB PNG
        vec![
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
            0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
            0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41,
            0x54, 0x08, 0xD7, 0x63, 0x60, 0x60, 0x68, 0x00,
            0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D,
            0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E,
            0x44, 0xAE, 0x42, 0x60, 0x82,
        ]
    }

    #[test]
    fn validates_render_params() {
        assert!(validate_render_params(1280, 720, 30, "/tmp/out.mp4").is_ok());
        assert!(validate_render_params(1281, 720, 30, "/tmp/out.mp4").is_err());
        assert!(validate_render_params(1280, 721, 30, "/tmp/out.mp4").is_err());
        assert!(validate_render_params(100, 720, 30, "/tmp/out.mp4").is_err());
        assert!(validate_render_params(1280, 720, 5, "/tmp/out.mp4").is_err());
        assert!(validate_render_params(1280, 720, 30, "/tmp/out.webm").is_err());
        assert!(validate_render_params(1280, 720, 30, "/tmp/bad\0.mp4").is_err());
    }

    #[test]
    fn builds_cast_compatible_ffmpeg_args() {
        let args = build_ffmpeg_args(
            Path::new("/tmp/f/frame_%06d.png"),
            30,
            Some(Path::new("/tmp/song.mp3")),
            Path::new("/tmp/out.mp4"),
        );
        let strs: Vec<String> = args
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(strs.contains(&"libx264".to_string()));
        assert!(strs.contains(&"yuv420p".to_string()));
        assert!(strs.contains(&"+faststart".to_string()));
        assert!(strs.contains(&"aac".to_string()));
        assert!(strs.contains(&"-shortest".to_string()));

        let args_no_audio = build_ffmpeg_args(
            Path::new("/tmp/f/frame_%06d.png"),
            24,
            None,
            Path::new("/tmp/out.mp4"),
        );
        let strs2: Vec<String> = args_no_audio
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(!strs2.contains(&"aac".to_string()));
        assert!(strs2.contains(&"yuv420p".to_string()));
    }

    #[test]
    fn rejects_invalid_png_and_cleans_up_on_cancel() {
        if resolve_ffmpeg_binary().is_err() {
            return;
        }
        let mgr = ParticleRenderManager::default();
        let out = std::env::temp_dir().join("slidex-pr-cancel-test.mp4");
        let sid = mgr
            .start_session(640, 360, 24, None, out.to_string_lossy().into_owned())
            .expect("start_session");
        assert!(mgr.write_frame(&sid, 0, b"not a png").is_err());
        assert!(mgr.write_frame(&sid, 0, &minimal_1x1_png()).is_ok());

        let temp_dir = {
            let g = mgr.sessions.lock().expect("lock");
            g.get(&sid).expect("session").temp_dir.clone()
        };
        assert!(temp_dir.exists());

        assert!(mgr.cancel_session(&sid).expect("cancel"));
        assert!(!temp_dir.exists(), "temp dir must be removed on cancel");
        assert!(!mgr.cancel_session(&sid).expect("cancel twice"));
    }

    #[test]
    fn encodes_real_mp4_and_cleans_temp_dir() {
        if resolve_ffmpeg_binary().is_err() {
            return;
        }
        let mgr = ParticleRenderManager::default();
        let out = std::env::temp_dir().join(format!("slidex-pr-e2e-{}.mp4", std::process::id()));
        let _ = fs::remove_file(&out);
        let sid = mgr
            .start_session(320, 240, 24, None, out.to_string_lossy().into_owned())
            .expect("start_session");

        let temp_dir = {
            let g = mgr.sessions.lock().expect("lock");
            g.get(&sid).expect("session").temp_dir.clone()
        };

        // Write 6 frames (2x2 PNG? libx264 needs even dims; ffmpeg scales or we pass a 16x16 PNG)
        // Generate a valid 16x16 PNG using ffmpeg or check our minimal PNG — wait: 1x1 fails yuv420p!
        // Let's make a 2x2 PNG using ffmpeg into temp_dir to feed write_frame cleanly.
        let sample_png = temp_dir.join("sample.png");
        let gen = Command::new("ffmpeg")
            .args([
                "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", "color=c=blue:s=320x240:d=0.05",
                "-frames:v", "1",
            ])
            .arg(&sample_png)
            .status()
            .expect("ffmpeg sample png");
        assert!(gen.success());
        let png_bytes = fs::read(&sample_png).expect("read sample png");
        let _ = fs::remove_file(&sample_png);

        for i in 0..10 {
            mgr.write_frame(&sid, i, &png_bytes).expect("write_frame");
        }
        let res = mgr.finish_session(&sid).expect("finish_session");
        assert_eq!(res.frames, 10);
        assert!(res.size_bytes > 0);
        assert!(Path::new(&res.output_path).is_file());
        assert!(!temp_dir.exists(), "temp dir must be removed after finish");
        let _ = fs::remove_file(&out);
    }
}
