# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Keep line numbers for crash stack traces
-keepattributes SourceFile,LineNumberTable
-keepattributes *Annotation*,Signature,EnclosingMethod,InnerClasses

# Capacitor Bridge & Plugins
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
    @com.getcapacitor.PluginMethod <methods>;
}

# App entry point (MainActivity & notification intent bridge)
-keep class com.mantech.pro.** { *; }

# Firebase & Google Play Services (avoid stripping reflection-loaded classes)
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.android.gms.**

# Cordova compatibility layer
-keep class org.apache.cordova.** { *; }
-dontwarn org.apache.cordova.**

# Keep JSON / Org classes used by bridge & FCM payload parsing
-keep class org.json.** { *; }
