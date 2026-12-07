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
# ABSOLUTE path: the launcher is invoked from inside client/android, so a
# relative default would resolve to client/android/client/android/gradlew
# and fail — a latent bug that surfaced once the web build was fixed.
GRADLE_BIN="${GRADLE_BIN:-$PWD/client/android/gradlew}"

if ! grep -q "VITE_SUPABASE_URL=https://" client/.env.production; then
  echo "ERROR: client/.env.production is missing the live Supabase URL."; exit 1
fi
if grep -q "VITE_BACKEND_URL=$" client/.env.production; then
  echo "NOTE: VITE_BACKEND_URL is empty — the APK will ask for the backend URL in Settings -> Backend URL on first use. That is fine."
fi
[ -f client/android/keystore.properties ] || { echo "ERROR: client/android/keystore.properties missing — see DEPLOY.md (signing)."; exit 1; }

# Dependencies first (1.8.1 build fix): a fresh unzip / fresh clone has
# NO node_modules, and the client build then fails with
# "Cannot find module 'qrcode'" (the 1.8.0 Offline Mode dependency)
# plus a follow-on "implicitly has an 'any' type" on its callback.
# The script used to assume node_modules already existed — that
# assumption cost Kabir a failed build. Install now, and verify the
# new package actually resolves before spending minutes on builds.
echo "== Installing dependencies (npm install) =="
npm install
if ! (cd client && node -e "require.resolve('qrcode')" 2>/dev/null); then
  echo "ERROR: 'qrcode' is still not resolvable after npm install."
  echo "       Check the network / npm registry, then re-run ./build-apk.sh."
  exit 1
fi

echo "== Building workspaces in order: shared -> server -> client =="
# The client and server consume @voxa/shared through its BUILT output
# (shared/dist, per shared/package.json main/types) — not its sources.
# Building the client against a stale or missing shared/dist fails
# with errors like:
#   TS2305: Module '"@voxa/shared"' has no exported member 'TalkSessions'
# (exactly the 1.4.0 release failure: this script used to jump straight
# to the client while an old shared/dist from a previous version sat
# in the tree). Always rebuild shared first, and verify the current
# exports really landed in dist before continuing.
npm run build -w shared
if ! grep -q "TalkSessions" shared/dist/talkSession.d.ts || ! grep -q "talkSession" shared/dist/index.d.ts; then
  echo "ERROR: the shared build did not produce the TalkSessions export in shared/dist."
  echo "       Aborting before the client build — check shared/src/talkSession.ts and shared/src/index.ts."
  exit 1
fi
if ! grep -q "LocalSignalingHub" shared/dist/offline.d.ts; then
  echo "ERROR: the shared build did not produce the Offline Mode exports (LocalSignalingHub) in shared/dist."
  echo "       Aborting before the client build — check shared/src/offline.ts and shared/src/index.ts."
  exit 1
fi
npm run build -w server
echo "== Building web app (production) =="
(cd client && npm run build)
echo "== Syncing Capacitor =="
(cd client && npx cap sync android)
echo "== Gradle release APK + AAB =="
(cd client/android && "$GRADLE_BIN" assembleRelease bundleRelease --console=plain -q)
APK=client/android/app/build/outputs/apk/release/app-release.apk
AAB=client/android/app/build/outputs/bundle/release/app-release.aab
mkdir -p release
cp "$APK" release/Voxa.apk
cp "$AAB" release/Voxa.aab
echo "== Done =="
ls -lh release/Voxa.apk release/Voxa.aab
shasum -a 256 release/Voxa.apk || sha256sum release/Voxa.apk
