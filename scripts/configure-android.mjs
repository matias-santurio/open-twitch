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

// 1b. FileProvider paths strictly for in-app APK updates downloaded into cacheDir/updates/.
const updaterPathsFile = path.join(xmlDir, 'updater_file_paths.xml');
const updaterPathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="updates" path="updates/" />
</paths>
`;
fs.writeFileSync(updaterPathsFile, updaterPathsXml, 'utf8');
console.log(`[configure-android] Wrote ${updaterPathsFile}`);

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

if (!manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
  manifest = manifest.replace(
    /<manifest([^>]*)>/,
    '<manifest$1>\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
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

if (!manifest.includes('.UpdaterFileProvider')) {
  manifest = manifest.replace(
    /<\/application>/,
    `        <provider
            android:name=".UpdaterFileProvider"
            android:authorities="\${applicationId}.updater.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/updater_file_paths" />
        </provider>
    </application>`,
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');
console.log(`[configure-android] Patched ${manifestPath}`);

// 3. Apply dark status/navigation bar colors if values/themes.xml exists.
const valuesDir = path.join(androidMainDir, 'res', 'values');
fs.mkdirSync(valuesDir, { recursive: true });
const themesPath = path.join(valuesDir, 'themes.xml');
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

// 3b. Sync custom Android launcher icons from src-tauri/icons/android and set dark adaptive background.
const androidIconsSrc = path.join(repoRoot, 'src-tauri', 'icons', 'android');
if (fs.existsSync(androidIconsSrc)) {
  const resDir = path.join(androidMainDir, 'res');
  for (const entry of fs.readdirSync(androidIconsSrc, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('mipmap-')) continue;
    const srcSub = path.join(androidIconsSrc, entry.name);
    const dstSub = path.join(resDir, entry.name);
    fs.mkdirSync(dstSub, { recursive: true });
    for (const file of fs.readdirSync(srcSub)) {
      fs.copyFileSync(path.join(srcSub, file), path.join(dstSub, file));
    }
  }
  const bgColorXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0E0E11</color>
</resources>
`;
  fs.writeFileSync(path.join(valuesDir, 'ic_launcher_background.xml'), bgColorXml, 'utf8');
  console.log(`[configure-android] Synced launcher icons & dark adaptive background into ${resDir}`);
}

// 4. Patch MainActivity.kt to expose OpenTwitchAndroid.setFullscreen(boolean) for true Android
//    immersive fullscreen (hides bottom navigation buttons + status bar, keeps screen on,
//    and rotates to sensor landscape).
function findFileRecursive(dir, filename) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filename);
      if (found) return found;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findFileRecursive(
  path.join(androidMainDir, 'java'),
  'MainActivity.kt',
);

if (!mainActivityPath) {
  console.error('[configure-android] Could not locate MainActivity.kt under java/');
  process.exit(1);
}

const existingActivity = fs.readFileSync(mainActivityPath, 'utf8');
const pkgMatch = existingActivity.match(/^package\s+[^\r\n]+/m);
const packageDecl = pkgMatch ? pkgMatch[0] : 'package org.opentwitch.client';

const updaterProviderPath = path.join(path.dirname(mainActivityPath), 'UpdaterFileProvider.kt');
const updaterProviderKt = `${packageDecl}

import androidx.core.content.FileProvider

class UpdaterFileProvider : FileProvider()
`;
fs.writeFileSync(updaterProviderPath, updaterProviderKt, 'utf8');
console.log(`[configure-android] Wrote ${updaterProviderPath}`);

const mainActivityKt = `${packageDecl}

import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

class MainActivity : TauriActivity() {
  private var isImmersive = false
  private var appWebView: WebView? = null

  private inner class AndroidFullscreenBridge {
    @JavascriptInterface
    fun setFullscreen(enabled: Boolean) {
      runOnUiThread {
        applyImmersiveFullscreen(enabled)
      }
    }

    @JavascriptInterface
    fun openUrl(url: String) {
      if (!url.startsWith("https://")) return
      runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
          intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          startActivity(intent)
        } catch (_: Exception) {
        }
      }
    }

    @JavascriptInterface
    fun installApk(filePath: String): String {
      return try {
        val src = File(filePath)
        if (!src.exists() || !src.isFile) {
          return "ERROR:Downloaded APK file not found"
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
          runOnUiThread {
            try {
              val settingsIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:$packageName")
              )
              settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
              startActivity(settingsIntent)
            } catch (_: Exception) {
            }
          }
          return "PERMISSION_REQUIRED"
        }

        val updatesDir = File(cacheDir, "updates")
        if (!updatesDir.exists()) updatesDir.mkdirs()
        val targetFile = if (src.canonicalPath.startsWith(updatesDir.canonicalPath)) {
          src
        } else {
          val copied = File(updatesDir, src.name.ifEmpty { "OpenTwitch-update.apk" })
          src.copyTo(copied, overwrite = true)
          copied
        }

        val apkUri = FileProvider.getUriForFile(
          this@MainActivity,
          "$packageName.updater.fileprovider",
          targetFile
        )

        runOnUiThread {
          try {
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
              setDataAndType(apkUri, "application/vnd.android.package-archive")
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(installIntent)
          } catch (_: Exception) {
          }
        }
        "LAUNCHED"
      } catch (e: Exception) {
        val msg = e.message ?: "Failed to launch APK installer"
        "ERROR:$msg"
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes.layoutInDisplayCutoutMode =
        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = appWebView
        if (wv == null) {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
          return
        }
        wv.evaluateJavascript(
          "(function(){ try { return typeof window.__openTwitchHandleBack === 'function' ? Boolean(window.__openTwitchHandleBack()) : false; } catch (e) { return false; } })()"
        ) { result ->
          val handled = result?.trim() == "true"
          if (!handled) {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      }
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    webView.addJavascriptInterface(AndroidFullscreenBridge(), "OpenTwitchAndroid")
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus && isImmersive) {
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.systemBarsBehavior =
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    }
  }

  private fun applyImmersiveFullscreen(enabled: Boolean) {
    isImmersive = enabled
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.systemBarsBehavior =
      WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE

    if (enabled) {
      WindowCompat.setDecorFitsSystemWindows(window, false)
      controller.hide(WindowInsetsCompat.Type.systemBars())
      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else {
      controller.show(WindowInsetsCompat.Type.systemBars())
      WindowCompat.setDecorFitsSystemWindows(window, true)
      window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
  }
}
`;

fs.writeFileSync(mainActivityPath, mainActivityKt, 'utf8');
console.log(`[configure-android] Wrote immersive fullscreen MainActivity.kt at ${mainActivityPath}`);
