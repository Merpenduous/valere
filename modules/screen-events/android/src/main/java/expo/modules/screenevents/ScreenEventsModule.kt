package expo.modules.screenevents

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads when the screen turned on and off and when the phone was unlocked, from
 * Android's usage events. Only those four system events are returned; app usage
 * (which apps were opened) is skipped and never leaves this function.
 */
class ScreenEventsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  override fun definition() = ModuleDefinition {
    Name("ScreenEvents")

    Function("isSupported") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
    }

    Function("hasAccess") {
      hasAccess()
    }

    Function("openAccessSettings") {
      val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
        // Some phones open straight to Valere's switch with the package; others ignore it.
        data = Uri.fromParts("package", context.packageName, null)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        context.startActivity(intent)
      } catch (e: Exception) {
        context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }

    AsyncFunction("getEvents") { startMs: Double, endMs: Double ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P || !hasAccess()) {
        return@AsyncFunction emptyList<Map<String, Any>>()
      }
      val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      val events = usm.queryEvents(startMs.toLong(), endMs.toLong())
      val out = ArrayList<Map<String, Any>>()
      val e = UsageEvents.Event()
      while (events.hasNextEvent()) {
        events.getNextEvent(e)
        val kind = when (e.eventType) {
          UsageEvents.Event.SCREEN_INTERACTIVE -> "screenOn"
          UsageEvents.Event.SCREEN_NON_INTERACTIVE -> "screenOff"
          UsageEvents.Event.KEYGUARD_HIDDEN -> "unlock"
          UsageEvents.Event.KEYGUARD_SHOWN -> "lock"
          else -> null
        } ?: continue
        out.add(mapOf("kind" to kind, "time" to e.timeStamp.toDouble()))
      }
      out
    }
  }

  private fun hasAccess(): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }
}
