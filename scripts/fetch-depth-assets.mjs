#!/usr/bin/env node
/**
 * Deterministic build-time fetcher & SHA-256 verifier for offline 3D Particle AI depth assets:
 *  - Depth Anything V2 Small (quantized ONNX, Apache-2.0)
 *  - onnxruntime-web WASM runtime (MIT)
 *
 * Output directory: vendor/depth/ (gitignored; copied to ui/vendor/depth/ by scripts/sync-ui.mjs).
 * Never runs at app runtime; refuses any SHA-256 mismatch.
 *
 * Usage:
 *   node scripts/fetch-depth-assets.mjs            # fetch missing/mismatched assets and verify
 *   node scripts/fetch-depth-assets.mjs --verify-only  # offline verify only
 */
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pinPath = join(root, 'scripts', 'depth-model.pin.json');
const destDir = join(root, 'vendor', 'depth');
const verifyOnly = process.argv.includes('--verify-only');

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function fileMatchesPin(filePath, expectedSha256, expectedBytes) {
  if (!existsSync(filePath)) return false;
  const st = statSync(filePath);
  if (!st.isFile()) return false;
  if (typeof expectedBytes === 'number' && st.size !== expectedBytes) return false;
  const actual = await sha256File(filePath);
  return actual.toLowerCase() === expectedSha256.toLowerCase();
}

async function downloadToFile(url, destPath) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const tmpPath = destPath + '.part';
  await pipeline(res.body, createWriteStream(tmpPath));
  renameSync(tmpPath, destPath);
}

function writeAttribution(pin) {
  const text = [
    'SlideX Offline AI Depth Assets — Third-Party Licenses & Attribution',
    '====================================================================',
    '',
    `1. ${pin.model.name}`,
    `   Source: ${pin.model.repo} (base: ${pin.model.base_model})`,
    `   URL: ${pin.model.url}`,
    `   License: ${pin.model.license} (${pin.model.license_url})`,
    `   SHA-256: ${pin.model.sha256}`,
    '',
    `2. ${pin.runtime.name} v${pin.runtime.version}`,
    `   URL: ${pin.runtime.tarball_url}`,
    `   License: ${pin.runtime.license} (${pin.runtime.license_url})`,
    `   Tarball SHA-256: ${pin.runtime.tarball_sha256}`,
    ''
  ].join('\n');
  writeFileSync(join(destDir, 'ATTRIBUTION.txt'), text, 'utf8');
}

async function main() {
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  mkdirSync(destDir, { recursive: true });

  // 1. Model ONNX
  const modelDest = join(destDir, pin.model.filename);
  const modelOk = await fileMatchesPin(modelDest, pin.model.sha256, pin.model.bytes);
  if (modelOk) {
    console.log(`[depth-assets] Verified cached ${pin.model.filename} (${pin.model.bytes} bytes)`);
  } else {
    if (verifyOnly) {
      throw new Error(`Missing or mismatched ${pin.model.filename} (expected SHA-256 ${pin.model.sha256})`);
    }
    console.log(`[depth-assets] Downloading ${pin.model.name}...`);
    await downloadToFile(pin.model.url, modelDest);
    const actual = await sha256File(modelDest);
    const st = statSync(modelDest);
    if (actual.toLowerCase() !== pin.model.sha256.toLowerCase() || st.size !== pin.model.bytes) {
      rmSync(modelDest, { force: true });
      throw new Error(`SHA-256/size mismatch for ${pin.model.filename}: got ${actual} (${st.size} bytes), expected ${pin.model.sha256} (${pin.model.bytes} bytes)`);
    }
    console.log(`[depth-assets] Downloaded & verified ${pin.model.filename} (${st.size} bytes)`);
  }

  // 2. ONNX Runtime Web files
  let allRuntimeOk = true;
  for (const f of pin.runtime.files) {
    const p = join(destDir, f.filename);
    if (!(await fileMatchesPin(p, f.sha256))) {
      allRuntimeOk = false;
      break;
    }
  }
  if (allRuntimeOk) {
    console.log(`[depth-assets] Verified cached ${pin.runtime.name}@${pin.runtime.version} (${pin.runtime.files.length} files)`);
  } else {
    if (verifyOnly) {
      throw new Error(`Missing or mismatched ${pin.runtime.name} runtime files in ${destDir}`);
    }
    const work = mkdtempSync(join(tmpdir(), 'slidex-ort-'));
    try {
      const tgzPath = join(work, 'ort.tgz');
      console.log(`[depth-assets] Downloading ${pin.runtime.name}@${pin.runtime.version}...`);
      await downloadToFile(pin.runtime.tarball_url, tgzPath);
      const tgzSha = await sha256File(tgzPath);
      if (tgzSha.toLowerCase() !== pin.runtime.tarball_sha256.toLowerCase()) {
        throw new Error(`Tarball SHA-256 mismatch: got ${tgzSha}, expected ${pin.runtime.tarball_sha256}`);
      }
      const archivePaths = pin.runtime.files.map((f) => f.archive_path);
      const tarRes = spawnSync('tar', ['-xzf', tgzPath, '-C', work, ...archivePaths], { encoding: 'utf8' });
      if (tarRes.status !== 0) {
        throw new Error(`tar extract failed: ${tarRes.stderr || tarRes.stdout}`);
      }
      for (const f of pin.runtime.files) {
        const extracted = join(work, f.archive_path);
        const sha = await sha256File(extracted);
        if (sha.toLowerCase() !== f.sha256.toLowerCase()) {
          throw new Error(`Extracted SHA-256 mismatch for ${f.filename}: got ${sha}, expected ${f.sha256}`);
        }
        const target = join(destDir, f.filename);
        copyFileSync(extracted, target);
      }
      console.log(`[depth-assets] Extracted & verified ${pin.runtime.name}@${pin.runtime.version} (${pin.runtime.files.length} files)`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  writeAttribution(pin);
  console.log('[depth-assets] Ready in vendor/depth/');
}

main().catch((err) => {
  console.error('[depth-assets] FAILED:', err && err.message ? err.message : err);
  process.exit(1);
});
