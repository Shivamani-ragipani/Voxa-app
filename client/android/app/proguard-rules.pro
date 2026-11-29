# Voxa ProGuard/R8 rules.
# Release currently ships with minifyEnabled false, so these rules
# are inert today — they exist so that enabling shrinking later
# cannot silently strip the classes the app depends on reflectively
# (the exact class of bug that hides until a release build).

# Capacitor bridge: plugins are discovered and invoked reflectively.
-keep class com.getcapacitor.** { *; }
-keep class app.voxa.** { *; }
-keepclassmembers class app.voxa.** { *; }

# Firebase Messaging: our service is instantiated by the framework
# from the manifest, and FCM reflectively constructs RemoteMessage
# parcelables.
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# Keep service/activity entry points declared in the manifest.
-keep class * extends android.app.Service { *; }
-keep class * extends android.app.Activity { *; }

# Line numbers make crash reports readable; keep them.
-keepattributes SourceFile,LineNumberTable
