#!/usr/bin/env bash
# Voxa release builder: web build -> Capacitor sync -> signed release APK (+ AAB).
# One-time setup lives in DEPLOY.md. Safe to re-run; the keystore is never touched.
set -euo pipefail
cd "$(dirname "$0")"
# Use whatever JDK/Android SDK the machine already has; fall back to local tools if present.
if [ -z "${JAVA_HOME:-}" ] && [ -d "$HOME/tools/jdk17" ]; then export JAVA_HOME="$HOME/tools/jdk17"; fi
if [ -z "${ANDROID_HOME:-}" ] && [ -d "$HOME/tools/android-sdk" ]; then export ANDROID_HOME="$HOME/tools/android-sdk"; fi
[ -n "${JAVA_HOME:-}" ] && export PATH="$JAVA_HOME/bin:$PATH"
# Prefer the project Gradle wrapper (self-downloading); GRADLE_BIN can override.
GRADLE_BIN="${GRADLE_BIN:-./gradlew}"

if ! grep -q "VITE_SUPABASE_URL=https://" client/.env.production; then
  echo "ERROR: client/.env.production is missing the live Supabase URL."; exit 1
fi
if grep -q "VITE_BACKEND_URL=$" client/.env.production; then
  echo "NOTE: VITE_BACKEND_URL is empty — the APK will ask for the backend URL in Settings -> Backend URL on first use. That is fine."
fi
[ -f client/android/keystore.properties ] || { echo "ERROR: client/android/keystore.properties missing — see DEPLOY.md (signing)."; exit 1; }

echo "== Building web app (production) =="
(cd client && npm run build)
echo "== Syncing Capacitor =="
(cd client && npx cap sync android)
echo "== Gradle release APK + AAB =="
(
  cd client/android
  if [ -x "$GRADLE_BIN" ]; then
    "$GRADLE_BIN" assembleRelease bundleRelease --console=plain -q
  elif [ -f "${GRADLE_BIN}.bat" ]; then
    cmd.exe //c "\"$(cygpath -w "${GRADLE_BIN}.bat")\" assembleRelease bundleRelease --console=plain -q"
  else
    echo "ERROR: Gradle wrapper not found at $GRADLE_BIN or ${GRADLE_BIN}.bat."
    exit 1
  fi
)
APK=client/android/app/build/outputs/apk/release/app-release.apk
AAB=client/android/app/build/outputs/bundle/release/app-release.aab
mkdir -p release
cp "$APK" release/Voxa.apk
cp "$AAB" release/Voxa.aab
echo "== Done =="
ls -lh release/Voxa.apk release/Voxa.aab
shasum -a 256 release/Voxa.apk || sha256sum release/Voxa.apk
