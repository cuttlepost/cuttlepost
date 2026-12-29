# kotlinx.serialization — keep generated serializers for our API models.
-keepclassmembers class com.cuttlepost.app.net.** {
    *** Companion;
}
-keepclasseswithmembers class com.cuttlepost.app.net.** {
    kotlinx.serialization.KSerializer serializer(...);
}
