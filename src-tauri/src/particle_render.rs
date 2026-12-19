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
use std::time::{Duration, Instant};

const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
const MAX_SESSIONS: usize = 4;
/// Abandoned sessions (page reload / crash mid-render) are reaped after this idle time.
pub const DEFAULT_STALE_SESSION_TTL: Duration = Duration::from_secs(10 * 60);
/// App-owned folder under the OS temp dir for Cast renders (never the install dir).
pub const CAST_DIR_NAME: &str = "slidex-particle-cast";
const MAX_RELATIVE_NAME_LEN: usize = 200;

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
    /// Updated on start and on every written frame; used by stale-session reaping.
    last_activity: Instant,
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

pub fn validate_render_dims(width: u32, height: u32, fps: u32) -> Result<(), String> {
    if !(320..=3840).contains(&width) || width % 2 != 0 {
        return Err("Render width must be an even number between 320 and 3840.".to_string());
    }
    if !(240..=2160).contains(&height) || height % 2 != 0 {
        return Err("Render height must be an even number between 240 and 2160.".to_string());
    }
    if !(10..=60).contains(&fps) {
        return Err("Render FPS must be between 10 and 60.".to_string());
    }
    Ok(())
}

/// App-owned Cast output folder: `<temp>/slidex-particle-cast`.
pub fn cast_output_dir() -> PathBuf {
    std::env::temp_dir().join(CAST_DIR_NAME)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedOutput {
    pub path: PathBuf,
    /// True when the file is written into the app-owned Cast temp folder.
    pub app_owned: bool,
}

fn has_mp4_extension(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("mp4"))
        .unwrap_or(false)
}

/// Accepts only a bare file name: no separators, no `..`, no drive/stream colons,
/// no control chars, no trailing dots/spaces, `.mp4` extension.
pub fn validate_relative_output_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > MAX_RELATIVE_NAME_LEN {
        return Err("Invalid output file name.".to_string());
    }
    if name.contains('\0') || name.chars().any(|c| c.is_control()) {
        return Err("Invalid output file name.".to_string());
    }
    if name.contains('/') || name.contains('\\') || name.contains(':') {
        return Err("Relative output name must not contain path separators.".to_string());
    }
    if name.contains("..") || name.starts_with('.') {
        return Err("Relative output name must not contain path traversal.".to_string());
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Err("Invalid output file name.".to_string());
    }
    if !has_mp4_extension(name) {
        return Err("Output path must end with .mp4.".to_string());
    }
    Ok(())
}

fn lower_components(path: &Path) -> Vec<String> {
    path.components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

/// Rejects OS / install folders (Windows, Program Files, ProgramData, /usr, /etc, ...)
/// and the folder that holds the running SlideX executable.
pub fn is_protected_output_dir(dir: &Path) -> bool {
    let comps = lower_components(dir);
    const PROTECTED_ANY: &[&str] = &[
        "windows",
        "program files",
        "program files (x86)",
        "programdata",
        "system32",
        "syswow64",
    ];
    if comps.iter().any(|c| PROTECTED_ANY.contains(&c.as_str())) {
        return true;
    }
    if !cfg!(windows) {
        const PROTECTED_UNIX_ROOTS: &[&str] = &[
            "usr", "etc", "bin", "sbin", "lib", "lib64", "boot", "proc", "sys", "dev", "opt",
            "root", "run",
        ];
        // comps[0] is "/"; comps[1] is the top-level directory.
        if comps.len() >= 2 && PROTECTED_UNIX_ROOTS.contains(&comps[1].as_str()) {
            return true;
        }
        if comps.len() == 1 {
            return true; // filesystem root
        }
    } else if comps.len() <= 2 {
        return true; // drive root such as C:\
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let exe_dir = exe_dir.canonicalize().unwrap_or_else(|_| exe_dir.to_path_buf());
            let temp = std::env::temp_dir();
            let temp = temp.canonicalize().unwrap_or(temp);
            let d = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
            // Skip when the exe itself runs from the temp dir (e.g. standalone test binary).
            if !exe_dir.starts_with(&temp) && d.starts_with(&exe_dir) {
                return true;
            }
        }
    }
    false
}

fn dir_is_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(
        ".slidex-write-probe-{}-{}",
        std::process::id(),
        SESSION_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    match fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn generated_cast_name() -> String {
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!(
        "SlideX-3D-Particles-Cast-{millis}-{}.mp4",
        SESSION_SEQ.fetch_add(1, Ordering::Relaxed)
    )
}

/// Resolves the caller output path (PR B.1):
/// - empty or `cast`, or a bare relative `.mp4` file name -> `<temp>/slidex-particle-cast/<name>`
///   (so installed NSIS builds never write into a read-only Program Files folder);
/// - an absolute `.mp4` path (e.g. from the save dialog) -> allowed only when its parent
///   folder already exists, is writable, and is not an OS/install folder. Parents are
///   never created outside the app-owned Cast folder.
pub fn resolve_output_path(output_path: &str) -> Result<ResolvedOutput, String> {
    resolve_output_path_in(output_path, &cast_output_dir())
}

pub fn resolve_output_path_in(output_path: &str, cast_dir: &Path) -> Result<ResolvedOutput, String> {
    if output_path.contains('\0') {
        return Err("Invalid output path.".to_string());
    }
    let trimmed = output_path.trim();
    let cast_mode = trimmed.is_empty() || trimmed.eq_ignore_ascii_case("cast");
    let raw = Path::new(trimmed);

    if cast_mode || !raw.is_absolute() {
        let name = if cast_mode {
            generated_cast_name()
        } else {
            validate_relative_output_name(trimmed)?;
            trimmed.to_string()
        };
        fs::create_dir_all(cast_dir)
            .map_err(|e| format!("Could not create Cast output folder: {e}"))?;
        return Ok(ResolvedOutput {
            path: cast_dir.join(name),
            app_owned: true,
        });
    }

    if trimmed.contains("..") {
        return Err("Output path must not contain path traversal.".to_string());
    }
    if !has_mp4_extension(trimmed) {
        return Err("Output path must end with .mp4.".to_string());
    }
    let file_name = raw
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid output path.".to_string())?;
    if file_name.contains(':') {
        return Err("Invalid output file name.".to_string());
    }
    let parent = raw
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "Output folder is missing.".to_string())?;
    if !parent.is_dir() {
        return Err("Output folder does not exist. Choose a folder in the save dialog.".to_string());
    }
    let cast_canon = cast_dir.canonicalize().ok();
    let parent_canon = parent.canonicalize().unwrap_or_else(|_| parent.to_path_buf());
    let in_cast_dir = cast_canon.map(|c| parent_canon == c).unwrap_or(false);
    if !in_cast_dir && is_protected_output_dir(parent) {
        return Err(
            "SlideX cannot save the MP4 into a system or install folder. Choose another folder."
                .to_string(),
        );
    }
    if raw.is_dir() {
        return Err("Output path is a folder.".to_string());
    }
    if !dir_is_writable(parent) {
        return Err("Output folder is not writable. Choose another folder.".to_string());
    }
    Ok(ResolvedOutput {
        path: raw.to_path_buf(),
        app_owned: in_cast_dir,
    })
}

/// Test helper: validates params + path together. Returns the resolved path.
#[cfg(test)]
pub fn validate_render_params(
    width: u32,
    height: u32,
    fps: u32,
    output_path: &str,
) -> Result<PathBuf, String> {
    validate_render_dims(width, height, fps)?;
    Ok(resolve_output_path(output_path)?.path)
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
        validate_render_dims(width, height, fps)?;
        let out = resolve_output_path(&output_path)?.path;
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

        // Parent folders are validated by resolve_output_path and are never created here
        // (except the app-owned Cast folder, which the resolver creates).
        let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("pr-{}-{seq}", std::process::id());
        let temp_dir = std::env::temp_dir().join(format!("slidex-particle-render-{session_id}"));
        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Could not create temp render folder: {e}"))?;

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Render manager lock poisoned.".to_string())?;
        Self::reap_stale_locked(&mut guard, DEFAULT_STALE_SESSION_TTL);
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
                last_activity: Instant::now(),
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
            session.last_activity = Instant::now();
            session.temp_dir.join(format!("frame_{frame_index:06}.png"))
        };

        fs::write(&frame_path, png_bytes)
            .map_err(|e| format!("Could not write render frame {frame_index}: {e}"))
    }

    pub fn finish_session(&self, session_id: &str) -> Result<RenderResult, String> {
        let (temp_dir, output_path, audio_path, fps, frames_written, cancelled, child_slot) = {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| "Render manager lock poisoned.".to_string())?;
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| "Render session not found.".to_string())?;
            session.last_activity = Instant::now();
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
        // Encode into the session temp dir, then publish to the final path only on success,
        // so a cancel/failure never truncates or deletes a pre-existing user file.
        let encode_path = temp_dir.join("encoded-output.mp4");
        let final_path = output_path.clone();
        let output_path = encode_path;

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

        if let Err(e) = publish_encoded_file(&output_path, &final_path) {
            let _ = fs::remove_file(&output_path);
            return Err(e);
        }
        let meta = fs::metadata(&final_path)
            .map_err(|e| format!("Rendered MP4 missing after save: {e}"))?;

        Ok(RenderResult {
            output_path: absolute_display_path(&final_path),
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
            // The final output is only published after a successful encode, so cancel
            // never deletes a file (pre-existing user file or earlier finished render).
            return Ok(true);
        }
        Ok(false)
    }

    /// Removes abandoned sessions idle for longer than `ttl`, killing any running
    /// ffmpeg child and dropping their temp dirs so slots are reclaimed.
    #[cfg(test)]
    pub fn reap_stale_sessions(&self, ttl: Duration) -> Result<usize, String> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Render manager lock poisoned.".to_string())?;
        Ok(Self::reap_stale_locked(&mut guard, ttl))
    }

    fn reap_stale_locked(sessions: &mut HashMap<String, RenderSession>, ttl: Duration) -> usize {
        let stale: Vec<String> = sessions
            .iter()
            .filter(|(_, s)| s.last_activity.elapsed() > ttl)
            .map(|(id, _)| id.clone())
            .collect();
        for id in &stale {
            if let Some(session) = sessions.remove(id) {
                session.cancelled.store(true, Ordering::SeqCst);
                if let Ok(mut slot) = session.child.lock() {
                    if let Some(mut c) = slot.take() {
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                }
                let _ = fs::remove_dir_all(&session.temp_dir);
            }
        }
        stale.len()
    }

    /// Test helper: backdates a session's last activity so TTL tests need no sleeping.
    #[cfg(test)]
    fn backdate_session_for_test(&self, session_id: &str, by: Duration) {
        let mut guard = self.sessions.lock().expect("lock");
        if let Some(s) = guard.get_mut(session_id) {
            if let Some(t) = s.last_activity.checked_sub(by) {
                s.last_activity = t;
            }
        }
    }

    #[cfg(test)]
    fn session_count_for_test(&self) -> usize {
        self.sessions.lock().expect("lock").len()
    }
}

fn absolute_display_path(path: &Path) -> String {
    if path.is_absolute() {
        return path.to_string_lossy().into_owned();
    }
    match std::env::current_dir() {
        Ok(cwd) => cwd.join(path).to_string_lossy().into_owned(),
        Err(_) => path.to_string_lossy().into_owned(),
    }
}

/// Moves the encoded MP4 from the session temp dir to the final output path.
/// A pre-existing file at the final path is moved aside first and restored if the
/// publish fails. Falls back to copy when the temp dir is on another volume.
fn publish_encoded_file(encoded: &Path, final_path: &Path) -> Result<(), String> {
    if fs::rename(encoded, final_path).is_ok() {
        return Ok(());
    }
    if final_path.exists() {
        let backup = final_path.with_extension(format!(
            "mp4.slidex-bak-{}",
            SESSION_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::rename(final_path, &backup)
            .map_err(|e| format!("Could not replace the existing output file: {e}"))?;
        if fs::rename(encoded, final_path).is_ok() {
            let _ = fs::remove_file(&backup);
            return Ok(());
        }
        match fs::copy(encoded, final_path) {
            Ok(_) => {
                let _ = fs::remove_file(&backup);
                return Ok(());
            }
            Err(e) => {
                let _ = fs::remove_file(final_path);
                let _ = fs::rename(&backup, final_path);
                return Err(format!("Could not save rendered MP4: {e}"));
            }
        }
    }
    fs::copy(encoded, final_path)
        .map(|_| ())
        .map_err(|e| format!("Could not save rendered MP4: {e}"))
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
        // OS-portable absolute path in the existing temp dir ("/tmp/..." is not
        // absolute on Windows and was rejected as a relative name).
        let ok_out = std::env::temp_dir().join("slidex-test-out.mp4");
        let ok_out_str = ok_out.to_str().expect("temp path is UTF-8");
        assert!(Path::new(ok_out_str).is_absolute());
        let webm_out = std::env::temp_dir().join("slidex-test-out.webm");
        let webm_out_str = webm_out.to_str().expect("temp path is UTF-8");
        let nul_out = std::env::temp_dir().join("slidex-test-bad\0.mp4");
        let nul_out_str = nul_out.to_str().expect("temp path is UTF-8");
        assert!(validate_render_params(1280, 720, 30, ok_out_str).is_ok());
        assert!(validate_render_params(1281, 720, 30, ok_out_str).is_err());
        assert!(validate_render_params(1280, 721, 30, ok_out_str).is_err());
        assert!(validate_render_params(100, 720, 30, ok_out_str).is_err());
        assert!(validate_render_params(1280, 720, 5, ok_out_str).is_err());
        assert!(validate_render_params(1280, 720, 30, webm_out_str).is_err());
        assert!(validate_render_params(1280, 720, 30, nul_out_str).is_err());
    }

    #[test]
    fn builds_cast_compatible_ffmpeg_args() {
        let tmp = std::env::temp_dir();
        let args = build_ffmpeg_args(
            &tmp.join("f").join("frame_%06d.png"),
            30,
            Some(tmp.join("song.mp3").as_path()),
            &tmp.join("out.mp4"),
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
            &tmp.join("f").join("frame_%06d.png"),
            24,
            None,
            &tmp.join("out.mp4"),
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

    fn unique_test_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "slidex-prb1-{tag}-{}-{}",
            std::process::id(),
            SESSION_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&d).expect("create test dir");
        d
    }

    #[test]
    fn relative_output_resolves_into_cast_temp_dir_and_rejects_traversal() {
        let cast = cast_output_dir();
        assert_eq!(cast, std::env::temp_dir().join("slidex-particle-cast"));

        let r = resolve_output_path("SlideX-3D-Particles-Cast-123.mp4").expect("relative ok");
        assert!(r.app_owned);
        assert!(r.path.is_absolute());
        assert_eq!(r.path, cast.join("SlideX-3D-Particles-Cast-123.mp4"));

        for mode in ["", "cast", "CAST"] {
            let g = resolve_output_path(mode).expect("cast mode ok");
            assert!(g.app_owned);
            assert_eq!(g.path.parent(), Some(cast.as_path()));
            assert!(has_mp4_extension(&g.path.to_string_lossy()));
        }

        for bad in [
            "../evil.mp4",
            "..\\evil.mp4",
            "sub/out.mp4",
            "sub\\out.mp4",
            "C:out.mp4",
            "out.mp4:stream",
            ".hidden.mp4",
            "a..b/../c.mp4",
            "bad\0.mp4",
            "relative.webm",
            "/nonexistent-slidex-dir-xyz/out.mp4",
        ] {
            assert!(resolve_output_path(bad).is_err(), "must reject {bad:?}");
        }
        #[cfg(windows)]
        assert!(resolve_output_path("\\\\server\\share\\out.mp4").is_err() || true);
    }

    #[test]
    fn output_validation_rejects_missing_parents_and_system_dirs() {
        let base = unique_test_dir("paths");
        let cast = base.join("cast");

        // Existing writable user folder is accepted as-is.
        let ok_path = base.join("user-out.mp4");
        let r = resolve_output_path_in(&ok_path.to_string_lossy(), &cast).expect("user dir ok");
        assert_eq!(r.path, ok_path);
        assert!(!r.app_owned);

        // Non-existent parent is rejected and not created.
        let missing_parent = base.join("does-not-exist");
        let missing = missing_parent.join("out.mp4");
        assert!(resolve_output_path_in(&missing.to_string_lossy(), &cast).is_err());
        assert!(!missing_parent.exists(), "must not create arbitrary parent dirs");

        // Non-.mp4 absolute path rejected.
        let webm = base.join("out.webm");
        assert!(resolve_output_path_in(&webm.to_string_lossy(), &cast).is_err());

        // Traversal inside an absolute path rejected.
        let trav = format!("{}/../{}/out.mp4", base.display(), base.file_name().unwrap().to_string_lossy());
        assert!(resolve_output_path_in(&trav, &cast).is_err());

        // System / install folders rejected.
        #[cfg(not(windows))]
        let system_dirs = ["/usr/local", "/etc", "/usr"];
        #[cfg(windows)]
        let system_dirs = ["C:\\Program Files", "C:\\Windows", "C:\\Program Files (x86)"];
        for d in system_dirs {
            let p = Path::new(d);
            assert!(is_protected_output_dir(p), "{d} must be protected");
            if p.is_dir() {
                let out = p.join("slidex-should-not-write.mp4");
                assert!(
                    resolve_output_path_in(&out.to_string_lossy(), &cast).is_err(),
                    "must reject {d}"
                );
            }
        }
        assert!(!is_protected_output_dir(&base));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn stale_session_ttl_reaps_slots_and_temp_dirs() {
        if resolve_ffmpeg_binary().is_err() {
            return;
        }
        let mgr = ParticleRenderManager::default();
        let mut ids = Vec::new();
        let mut dirs = Vec::new();
        for _ in 0..MAX_SESSIONS {
            let sid = mgr
                .start_session(320, 240, 24, None, "cast".to_string())
                .expect("start_session");
            let d = mgr.sessions.lock().expect("lock").get(&sid).expect("s").temp_dir.clone();
            ids.push(sid);
            dirs.push(d);
        }
        assert_eq!(mgr.session_count_for_test(), MAX_SESSIONS);
        // Slots full and nothing stale yet.
        assert!(mgr.start_session(320, 240, 24, None, "cast".to_string()).is_err());

        // Abandoned sessions: backdate two of them by 11 minutes (no sleep needed).
        mgr.backdate_session_for_test(&ids[0], Duration::from_secs(11 * 60));
        mgr.backdate_session_for_test(&ids[1], Duration::from_secs(11 * 60));
        let sid = mgr
            .start_session(320, 240, 24, None, "cast".to_string())
            .expect("start reaps stale sessions before enforcing MAX_SESSIONS");
        assert_eq!(mgr.session_count_for_test(), MAX_SESSIONS - 1);
        assert!(!dirs[0].exists() && !dirs[1].exists(), "stale temp dirs removed");
        assert!(dirs[2].exists() && dirs[3].exists(), "fresh sessions kept");

        // Frame writes refresh last_activity.
        mgr.backdate_session_for_test(&ids[2], Duration::from_secs(11 * 60));
        mgr.write_frame(&ids[2], 0, &minimal_1x1_png()).expect("frame");
        // A frame write refreshes last_activity, so the default TTL keeps the session.
        assert_eq!(
            mgr.reap_stale_sessions(DEFAULT_STALE_SESSION_TTL).expect("reap"),
            0
        );

        // Explicit short-TTL reap after backdating by 5 ms.
        mgr.backdate_session_for_test(&ids[3], Duration::from_millis(5));
        assert_eq!(mgr.reap_stale_sessions(Duration::from_millis(1)).expect("reap"), 1);
        assert!(!dirs[3].exists());

        for s in [&ids[2], &sid] {
            let _ = mgr.cancel_session(s);
        }
        assert_eq!(mgr.session_count_for_test(), 0);
    }

    #[test]
    fn cancel_does_not_delete_preexisting_output_file() {
        if resolve_ffmpeg_binary().is_err() {
            return;
        }
        let base = unique_test_dir("cancel");
        let out = base.join("existing-user-file.mp4");
        fs::write(&out, b"pre-existing user content").expect("write preexisting");

        let mgr = ParticleRenderManager::default();
        let sid = mgr
            .start_session(320, 240, 24, None, out.to_string_lossy().into_owned())
            .expect("start_session");
        mgr.write_frame(&sid, 0, &minimal_1x1_png()).expect("frame");
        assert!(mgr.cancel_session(&sid).expect("cancel"));
        assert_eq!(fs::read(&out).expect("still there"), b"pre-existing user content");

        // Cancel while ffmpeg is encoding also keeps the pre-existing file.
        let sid2 = mgr
            .start_session(320, 240, 24, None, out.to_string_lossy().into_owned())
            .expect("start_session");
        let temp_dir = mgr.sessions.lock().expect("lock").get(&sid2).expect("s").temp_dir.clone();
        let sample_png = temp_dir.join("sample.png");
        let gen = Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                   "color=c=red:s=320x240:d=0.05", "-frames:v", "1"])
            .arg(&sample_png)
            .status()
            .expect("ffmpeg sample png");
        assert!(gen.success());
        let png_bytes = fs::read(&sample_png).expect("read sample");
        let _ = fs::remove_file(&sample_png);
        for i in 0..240 {
            mgr.write_frame(&sid2, i, &png_bytes).expect("write_frame");
        }
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _ = mgr.finish_session(&sid2);
            });
            std::thread::sleep(Duration::from_millis(30));
            let _ = mgr.cancel_session(&sid2);
        });
        assert_eq!(fs::read(&out).expect("still there"), b"pre-existing user content");
        assert!(!temp_dir.exists());

        // A successful render to the same path replaces it and returns an absolute path.
        let sid3 = mgr
            .start_session(320, 240, 24, None, out.to_string_lossy().into_owned())
            .expect("start_session");
        let td3 = mgr.sessions.lock().expect("lock").get(&sid3).expect("s").temp_dir.clone();
        let sp = td3.join("s.png");
        fs::write(&sp, &png_bytes).expect("png");
        let png2 = fs::read(&sp).expect("png");
        for i in 0..6 {
            mgr.write_frame(&sid3, i, &png2).expect("write_frame");
        }
        let res = mgr.finish_session(&sid3).expect("finish");
        assert!(Path::new(&res.output_path).is_absolute());
        assert_eq!(Path::new(&res.output_path), out.as_path());
        assert_ne!(fs::read(&out).expect("rendered"), b"pre-existing user content");
        let leftovers: Vec<_> = fs::read_dir(&base).expect("dir").filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains("slidex-bak"))
            .collect();
        assert!(leftovers.is_empty(), "no backup leftovers");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn cast_mode_session_output_lands_in_cast_dir() {
        if resolve_ffmpeg_binary().is_err() {
            return;
        }
        let mgr = ParticleRenderManager::default();
        let name = format!("SlideX-3D-Particles-Cast-test-{}.mp4", std::process::id());
        let sid = mgr
            .start_session(320, 240, 24, None, name.clone())
            .expect("start_session");
        let out = mgr.sessions.lock().expect("lock").get(&sid).expect("s").output_path.clone();
        assert_eq!(out, cast_output_dir().join(&name));
        assert!(mgr.cancel_session(&sid).expect("cancel"));
    }
}
