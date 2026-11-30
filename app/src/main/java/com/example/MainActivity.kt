package com.example

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.core.content.ContextCompat
import com.example.ui.theme.MyApplicationTheme

class MainActivity : ComponentActivity() {
  private val startupPermissionsLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ -> }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    registerNotificationChannels()
    requestStartupPermissions()
    enableEdgeToEdge()
    setContent {
      MyApplicationTheme {
        Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
          Greeting(name = "Android", modifier = Modifier.padding(innerPadding))
        }
      }
    }
  }

  private fun registerNotificationChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return

    val importantChannel =
      NotificationChannel(
        "disciplinex_important_v2",
        "Important",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "High-priority discipline task alerts with heads-up banner, sound, and vibration"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        enableVibration(true)
        enableLights(true)
      }

    val tasksChannel =
      NotificationChannel(
        "disciplinex_reminders_alert_v2",
        "Tasks",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Scheduled task start and completion alerts with sound and vibration"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        enableVibration(true)
        enableLights(true)
      }

    val silentChannel =
      NotificationChannel(
        "disciplinex_reminders_silent_v2",
        "Tasks (Silent)",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Low-priority silent notification shade reminders"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        enableVibration(false)
        enableLights(true)
      }

    manager.createNotificationChannels(listOf(importantChannel, tasksChannel, silentChannel))
  }

  private fun requestStartupPermissions() {
    val needed = mutableListOf<String>()
    if (
      ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
        PackageManager.PERMISSION_GRANTED
    ) {
      needed.add(Manifest.permission.RECORD_AUDIO)
    }
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
          PackageManager.PERMISSION_GRANTED
    ) {
      needed.add(Manifest.permission.POST_NOTIFICATIONS)
    }
    if (needed.isNotEmpty()) {
      startupPermissionsLauncher.launch(needed.toTypedArray())
    }
  }
}

@Composable
fun Greeting(name: String, modifier: Modifier = Modifier) {
  Text(text = "Hello $name!", modifier = modifier)
}

@Preview(showBackground = true)
@Composable
fun GreetingPreview() {
  MyApplicationTheme { Greeting("Android") }
}
