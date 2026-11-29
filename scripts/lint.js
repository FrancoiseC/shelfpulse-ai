'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TARGET_FILES = [
  'server.js',
  'src/aiCampaignService.js',
  'src/inventoryEngine.js',
  'src/securityMiddleware.js',
  'public/app.js',
  'public/inventoryParser.js',
  'public/qrCode.js',
  'public/themeInit.js',
  'tests/engine.test.js',
];

const FORBIDDEN_PATTERNS = [
  { regex: /\beval\s*\(/, message: 'Avoid eval()' },
  { regex: /\bnew\s+Function\s*\(/, message: 'Avoid dynamic Function constructor' },
  { regex: /child_process.*exec\(/, message: 'Avoid shell exec(); use execFileSync if needed' },
  { regex: /AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_-]{30,}/, message: 'Hardcoded API key detected' },
];

let issues = 0;
for (const relPath of TARGET_FILES) {
  const fullPath = path.join(__dirname, '..', relPath);
  execFileSync(process.execPath, ['--check', fullPath], { stdio: 'pipe' });
  const source = fs.readFileSync(fullPath, 'utf8');
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(source)) {
      console.error(`[LINT ERROR] ${relPath}: ${rule.message}`);
      issues += 1;
    }
  }
}

if (issues > 0) {
  process.exit(1);
}
console.log(`Lint & static security scan passed across ${TARGET_FILES.length} files (0 errors, 0 warnings).`);
