import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const androidMainDir = path.join(
  repoRoot,
  'src-tauri',
  'gen',
  'android',
  'app',
  'src',
  'main',
);

if (!fs.existsSync(androidMainDir)) {
  console.error(
    `[configure-android] Android project directory not found at ${androidMainDir}. Run "npx tauri android init --ci" first.`,
  );
  process.exit(1);
}

// 1. Allow cleartext HTTP strictly for the local loopback Rust HLS proxy (127.0.0.1 / localhost).
//    All external domains remain HTTPS-only.
const xmlDir = path.join(androidMainDir, 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const networkSecurityConfigPath = path.join(xmlDir, 'network_security_config.xml');
const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">127.0.0.1</domain>
        <domain includeSubdomains="true">localhost</domain>
    </domain-config>
</network-security-config>
`;
fs.writeFileSync(networkSecurityConfigPath, networkSecurityXml, 'utf8');
console.log(`[configure-android] Wrote ${networkSecurityConfigPath}`);

// 2. Patch AndroidManifest.xml to enable networkSecurityConfig, hardwareAccelerated video, and INTERNET permission.
const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  console.error(`[configure-android] Missing ${manifestPath}`);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android.permission.INTERNET')) {
  manifest = manifest.replace(
    /<manifest([^>]*)>/,
    '<manifest$1>\n    <uses-permission android:name="android.permission.INTERNET" />',
  );
}

manifest = manifest.replace(/<application\b([^>]*)>/, (match, attrs) => {
  let updated = attrs;
  if (!updated.includes('android:networkSecurityConfig=')) {
    updated += '\n        android:networkSecurityConfig="@xml/network_security_config"';
  }
  if (!updated.includes('android:hardwareAccelerated=')) {
    updated += '\n        android:hardwareAccelerated="true"';
  }
  return `<application${updated}>`;
});

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log(`[configure-android] Patched ${manifestPath}`);

// 3. Apply dark status/navigation bar colors if values/themes.xml exists.
const themesPath = path.join(androidMainDir, 'res', 'values', 'themes.xml');
if (fs.existsSync(themesPath)) {
  let themes = fs.readFileSync(themesPath, 'utf8');
  if (!themes.includes('android:statusBarColor')) {
    themes = themes.replace(
      /<\/style>/,
      `        <item name="android:statusBarColor">#0e0e11</item>
        <item name="android:navigationBarColor">#0e0e11</item>
    </style>`,
    );
    fs.writeFileSync(themesPath, themes, 'utf8');
    console.log(`[configure-android] Updated dark system bars in ${themesPath}`);
  }
}
